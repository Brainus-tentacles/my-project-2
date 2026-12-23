/**
 * Cross-Platform Auto Sync Controller for JSI FieldOps.
 *
 * Keeps independent Desktop, Android, iOS, and Web PWA apps synchronized together:
 * 1. Firebase Cloud Firestore (real-time onSnapshot + automatic delta sync)
 * 2. Microsoft OneDrive Cloud (/JSI-FieldOps/Sync & /JSI-FieldOps/Backups)
 * 3. Local OneDrive Sync Folder (File System Access API on Desktop)
 * 4. Optional Custom HTTPS Sync Relay endpoint (syncEndpointUrl)
 *
 * Synchronizes:
 * - All projects (points, linework, CAD entities/layers, field notes, field book, sketches)
 * - All Messenger channels & messages (union merge by ID, sorted by timestamp)
 * - Connected device fleet heartbeats (Desktop / Android / iOS / Web)
 */

import {
  DEFAULT_ONEDRIVE_FOLDER,
  backupProjectToOneDrive,
  downloadOneDriveFile,
  getValidOneDriveToken,
  isOneDriveConnected,
  listLocalFolderFiles,
  listOneDriveFiles,
  normalizeOneDriveFolderPath,
  saveFileToLocalFolder,
  uploadOneDriveFile
} from './onedrive.js';
import { isFirebaseConfigValid } from './firebase.js';
import { getPlatformInfo } from './platform.js';

const DEFAULT_PUSH_DEBOUNCE_MS = 4000;
const UNIFIED_SYNC_FILENAME = 'jsi-fieldops-sync-envelope.json';

function makeBackupSlug(project) {
  return String(`${project?.jobNumber || ''}-${project?.name || 'project'}`)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'project';
}

function getBackupFileName(project) {
  return `${makeBackupSlug(project)}-fieldops-backup.json`;
}

function isValidRelayUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export function createAutoSyncController({
  store,
  firebaseClient = null,
  onStatus = () => {},
  onNotification = null,
  pushDebounceMs = DEFAULT_PUSH_DEBOUNCE_MS,
  tokenStorage = null,
  fetchImpl = globalThis.fetch ? globalThis.fetch.bind(globalThis) : null,
  isOnlineFn = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
  getTokenFn = null,
  isConnectedFn = null,
  getDeviceInfoFn = () => getPlatformInfo()
} = {}) {
  let localDirHandle = null;
  let intervalId = null;
  let intervalKey = '';
  let pushTimer = null;
  let syncing = false;
  let activeSyncPromise = null;
  let applyingRemote = false;
  let pendingPush = false;
  let lastSeenSignature = '';
  let lastPushedSignature = '';
  let lastSyncFinishedAt = 0;
  let startupSyncTimer = null;
  let lastPushedVersions = new Map();
  let firebasePushedVersions = new Map();
  let firebasePushedMessageIds = new Set();
  let firebaseInitialSnapshotDone = false;
  let firebaseStatusUnsub = null;
  let destroyed = false;

  const checkConnected = () =>
    typeof isConnectedFn === 'function' ? isConnectedFn() : isOneDriveConnected(tokenStorage);

  const checkRelay = () => isValidRelayUrl(store.getOneDriveConfig().syncEndpointUrl);

  const checkFirebase = () => {
    if (!firebaseClient || typeof store.getFirebaseConfig !== 'function') return false;
    const fbCfg = store.getFirebaseConfig();
    if (!fbCfg || fbCfg.enabled === false || !isFirebaseConfigValid(fbCfg)) return false;
    if (fbCfg.requireAuth && !firebaseClient.getCurrentUser?.()) return false;
    return true;
  };

  const resolveToken = () =>
    typeof getTokenFn === 'function'
      ? getTokenFn()
      : getValidOneDriveToken({ tokenStorage, fetchImpl: fetchImpl || undefined });

  function computeStateSignature() {
    const st = store.getState();
    const projects = st.projects || [];
    let projPart = '';
    for (let i = 0; i < projects.length; i++) {
      const p = projects[i];
      if (i > 0) projPart += '|';
      projPart += `${p.id}:${Number(p.updatedAt) || 0}`;
    }
    const msgs = st.messages || [];
    const lastMsgId = msgs.length > 0 ? msgs[msgs.length - 1]?.id || '' : '';
    const msgPart = `ch${(st.channels || []).length}:m${msgs.length}:${lastMsgId}`;
    return `${projPart}#${msgPart}`;
  }

  function registerSelfDevice() {
    const info = getDeviceInfoFn();
    if (!info?.deviceId) return info;
    applyingRemote = true;
    store.upsertSyncedDevice({
      deviceId: info.deviceId,
      deviceLabel: info.deviceLabel,
      platform: info.platform,
      appId: info.appId,
      version: info.version,
      lastSeenAt: Date.now()
    });
    applyingRemote = false;
    return info;
  }

  function getActiveTargets() {
    return {
      cloud: checkConnected(),
      local: Boolean(localDirHandle),
      relay: checkRelay(),
      firebase: checkFirebase()
    };
  }

  function hasAnyTarget(t = getActiveTargets()) {
    return Boolean(t.cloud || t.local || t.relay || t.firebase);
  }

  function emitStatus(state, message = '') {
    const t = getActiveTargets();
    const fbStatus = firebaseClient?.getStatus?.() || null;
    const odLast = store.getOneDriveConfig().lastSyncAt || null;
    const fbLast = typeof store.getFirebaseConfig === 'function' ? store.getFirebaseConfig().lastSyncAt || null : null;
    const lastSyncAt = Math.max(Number(odLast) || 0, Number(fbLast) || 0) || null;
    onStatus({
      state, // 'off' | 'idle' | 'pending' | 'syncing' | 'synced' | 'offline' | 'error'
      message,
      hasCloud: t.cloud,
      hasLocalFolder: t.local,
      hasRelay: t.relay,
      hasFirebase: t.firebase,
      firebaseLive: Boolean(t.firebase && fbStatus?.live),
      lastSyncAt
    });
  }

  function resetIntervalTimer() {
    if (destroyed) {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
        intervalKey = '';
      }
      return;
    }
    const cfg = store.getOneDriveConfig();
    const t = getActiveTargets();
    const active = Boolean(cfg.autoSyncEnabled && hasAnyTarget(t));
    const sec = Math.max(15, Number(cfg.autoSyncIntervalSec) || 60);
    const nextKey = active ? `${sec}|${t.cloud ? 1 : 0}${t.local ? 1 : 0}${t.relay ? 1 : 0}${t.firebase ? 1 : 0}` : 'off';
    if (nextKey === intervalKey && (active ? Boolean(intervalId) : !intervalId)) {
      return;
    }
    if (intervalId) {
      clearInterval(intervalId);
      intervalId = null;
    }
    intervalKey = nextKey;
    if (!active) return;

    intervalId = setInterval(() => {
      syncNow({ reason: 'interval' });
    }, sec * 1000);
  }

  async function applyIncomingJson(parsed, { fromFirebase = false } = {}) {
    if (!parsed || typeof parsed !== 'object') return { projectsChanged: 0, addedMessages: 0 };
    applyingRemote = true;
    try {
      const incomingProjects =
        parsed.format === 'fieldops-project-bundle' && parsed.project
          ? [parsed.project]
          : Array.isArray(parsed.projects)
            ? parsed.projects
            : [];
      const incomingMessages = Array.isArray(parsed.messages) ? parsed.messages : [];
      const res = store.applySyncEnvelope(parsed);
      if (res.projectsChanged > 0 || fromFirebase) {
        for (const p of incomingProjects) {
          if (p?.id) {
            const local = (store.getState().projects || []).find((lp) => lp.id === p.id);
            if (local) {
              const ver = Number(local.updatedAt) || 0;
              lastPushedVersions.set(local.id, ver);
              if (fromFirebase) firebasePushedVersions.set(local.id, ver);
            }
          }
        }
      }
      if (fromFirebase) {
        for (const m of incomingMessages) {
          if (m?.id) firebasePushedMessageIds.add(m.id);
        }
      }
      return res;
    } finally {
      applyingRemote = false;
    }
  }

  async function syncWithLocalFolder(deviceInfo) {
    if (!localDirHandle) return { pushed: 0, pulled: 0 };
    let pushed = 0;
    let pulled = 0;

    // 1. Pull unified sync envelope from Sync/
    const syncFiles = await listLocalFolderFiles({ dirHandle: localDirHandle, subfolder: 'Sync' });
    for (const item of syncFiles) {
      if (item.isFolder || !item.name.endsWith('.json') || !item.handle) continue;
      try {
        const f = await item.handle.getFile();
        const res = await applyIncomingJson(JSON.parse(await f.text()));
        pulled += res.projectsChanged + res.addedMessages;
      } catch {
        // Ignore malformed files
      }
    }

    // 2. Pull individual legacy project backups from Backups/
    const backupFiles = await listLocalFolderFiles({ dirHandle: localDirHandle, subfolder: 'Backups' });
    for (const item of backupFiles) {
      if (item.isFolder || !item.name.endsWith('-fieldops-backup.json') || !item.handle) continue;
      try {
        const f = await item.handle.getFile();
        const res = await applyIncomingJson(JSON.parse(await f.text()));
        pulled += res.projectsChanged;
      } catch {
        // Ignore malformed files
      }
    }

    // 3. Push unified cross-platform sync envelope into Sync/
    const envelope = store.exportSyncEnvelope(deviceInfo);
    await saveFileToLocalFolder({
      dirHandle: localDirHandle,
      subfolder: 'Sync',
      fileName: UNIFIED_SYNC_FILENAME,
      content: JSON.stringify(envelope, null, 2)
    });

    // 4. Push individual per-project backups that changed locally
    for (const project of store.getState().projects || []) {
      const ver = Number(project.updatedAt) || 0;
      if (lastPushedVersions.get(project.id) === ver) continue;
      const bundle = store.exportProjectBundle(project.id);
      if (!bundle) continue;
      await saveFileToLocalFolder({
        dirHandle: localDirHandle,
        subfolder: 'Backups',
        fileName: getBackupFileName(project),
        content: JSON.stringify(bundle, null, 2)
      });
      lastPushedVersions.set(project.id, ver);
      pushed += 1;
    }

    return { pushed, pulled };
  }

  async function syncWithCloud(accessToken, deviceInfo) {
    const cfg = store.getOneDriveConfig();
    const baseFolder = normalizeOneDriveFolderPath(cfg.folderPath || DEFAULT_ONEDRIVE_FOLDER);
    const syncPath = `${baseFolder}/Sync`;
    const backupsPath = `${baseFolder}/Backups`;
    let pushed = 0;
    let pulled = 0;

    // 1. Pull unified envelope from /Sync
    const syncListing = await listOneDriveFiles({
      folderPath: syncPath,
      mode: cfg.mode,
      createIfMissing: true,
      accessToken,
      fetchImpl: fetchImpl || undefined
    });
    for (const item of syncListing.items) {
      if (item.isFolder || !item.name.endsWith('.json')) continue;
      try {
        const dl = await downloadOneDriveFile({
          itemId: item.id,
          downloadUrl: item.downloadUrl,
          asArrayBuffer: false,
          accessToken,
          fetchImpl: fetchImpl || undefined
        });
        const res = await applyIncomingJson(JSON.parse(dl.content));
        pulled += res.projectsChanged + res.addedMessages;
      } catch {
        // Ignore malformed files
      }
    }

    // 2. Pull legacy backups from /Backups
    const listing = await listOneDriveFiles({
      folderPath: backupsPath,
      mode: cfg.mode,
      createIfMissing: true,
      accessToken,
      fetchImpl: fetchImpl || undefined
    });
    const remoteByName = new Map();
    for (const item of listing.items) {
      if (item.isFolder || !item.name.endsWith('-fieldops-backup.json')) continue;
      remoteByName.set(item.name, item);
      try {
        const dl = await downloadOneDriveFile({
          itemId: item.id,
          downloadUrl: item.downloadUrl,
          asArrayBuffer: false,
          accessToken,
          fetchImpl: fetchImpl || undefined
        });
        const res = await applyIncomingJson(JSON.parse(dl.content));
        pulled += res.projectsChanged;
      } catch {
        // Ignore malformed files
      }
    }

    // 3. Push unified cross-platform sync envelope to /Sync
    const envelope = store.exportSyncEnvelope(deviceInfo);
    await uploadOneDriveFile({
      folderPath: syncPath,
      mode: cfg.mode,
      fileName: UNIFIED_SYNC_FILENAME,
      content: JSON.stringify(envelope, null, 2),
      contentType: 'application/json',
      accessToken,
      fetchImpl: fetchImpl || undefined
    });

    // 4. Push individual changed project backups
    for (const project of store.getState().projects || []) {
      const ver = Number(project.updatedAt) || 0;
      const expectedName = getBackupFileName(project);
      if (remoteByName.has(expectedName) && lastPushedVersions.get(project.id) === ver) continue;

      const bundle = store.exportProjectBundle(project.id);
      if (!bundle) continue;
      await backupProjectToOneDrive({
        bundle,
        projectSlug: makeBackupSlug(project),
        folderPath: baseFolder,
        mode: cfg.mode,
        accessToken,
        fetchImpl: fetchImpl || undefined
      });
      lastPushedVersions.set(project.id, ver);
      pushed += 1;
    }

    return { pushed, pulled };
  }

  async function syncWithRelay(deviceInfo) {
    const relayUrl = String(store.getOneDriveConfig().syncEndpointUrl || '').trim();
    if (!relayUrl || !fetchImpl) return { pushed: 0, pulled: 0 };
    let pulled = 0;

    // 1. Pull remote envelope
    try {
      const getResp = await fetchImpl(relayUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' }
      });
      if (getResp.ok) {
        const remote = await getResp.json();
        const res = await applyIncomingJson(remote);
        pulled += res.projectsChanged + res.addedMessages;
      }
    } catch {
      // Allow push attempt below
    }

    // 2. Push unified envelope
    const envelope = store.exportSyncEnvelope(deviceInfo);
    const putResp = await fetchImpl(relayUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(envelope)
    });
    if (!putResp.ok) {
      throw new Error(`Sync relay returned HTTP ${putResp.status}`);
    }
    return { pushed: 1, pulled };
  }

  async function ensureFirebaseRealtime() {
    if (!firebaseClient || !checkFirebase() || !isOnlineFn()) return false;
    const fbCfg = store.getFirebaseConfig();
    await firebaseClient.connect(fbCfg);
    if (fbCfg.realtimeEnabled === false) {
      firebaseClient.stopRealtimeSync();
      return false;
    }
    if (firebaseClient.getStatus().live) return true;

    firebaseClient.startRealtimeSync({
      onRemoteEnvelope: async (envelope) => {
        if (destroyed) return;
        const knownMsgIds = new Set((store.getState().messages || []).map((m) => m.id));
        const res = await applyIncomingJson(envelope, { fromFirebase: true });
        const sig = computeStateSignature();
        lastSeenSignature = sig;
        lastPushedSignature = sig;
        const changes = (res.projectsChanged || 0) + (res.addedMessages || 0) + (res.addedChannels || 0);
        if (changes > 0 && typeof store.updateFirebaseConfig === 'function') {
          applyingRemote = true;
          try {
            store.updateFirebaseConfig({
              lastSyncAt: Date.now(),
              lastSyncStatus: `Live sync (↓${changes})`
            });
          } finally {
            applyingRemote = false;
          }
          emitStatus('synced', `Firebase live sync (↓${changes})`);

          if (firebaseInitialSnapshotDone && typeof onNotification === 'function') {
            const curCfg = store.getFirebaseConfig();
            const myDeviceId = getDeviceInfoFn()?.deviceId || '';
            if (res.addedMessages > 0 && curCfg.notifyMessages !== false) {
              const newMsgs = (envelope.messages || []).filter(
                (m) => m?.id && !knownMsgIds.has(m.id) && m.senderDeviceId !== myDeviceId
              );
              if (newMsgs.length > 0) {
                const latest = newMsgs[newMsgs.length - 1];
                const ch = (store.getState().channels || []).find((c) => c.id === latest.channelId);
                try {
                  onNotification({
                    kind: 'message',
                    title: ch ? `#${ch.name} — ${latest.sender || 'Crew'}` : latest.sender || 'New Message',
                    body:
                      newMsgs.length > 1
                        ? `${newMsgs.length} new messages — ${String(latest.text || '').slice(0, 100)}`
                        : String(latest.text || 'New field message'),
                    channelId: latest.channelId || '',
                    count: newMsgs.length
                  });
                } catch {
                  // Ignore notification handler errors
                }
              }
            } else if (res.projectsChanged > 0 && curCfg.notifySync !== false) {
              const firstProj = (envelope.projects || []).find((p) => p?.id);
              try {
                onNotification({
                  kind: 'sync',
                  title: 'JSI FieldOps — Project Synced',
                  body:
                    res.projectsChanged > 1
                      ? `${res.projectsChanged} projects updated via Cloud Sync.`
                      : firstProj
                        ? `Updated: ${firstProj.jobNumber ? `${firstProj.jobNumber} • ` : ''}${firstProj.name || 'Project'}`
                        : 'Remote project update synced.',
                  projectId: firstProj?.id || '',
                  count: res.projectsChanged
                });
              } catch {
                // Ignore notification handler errors
              }
            }
          }
        }
      },
      onError: (err) => {
        if (destroyed) return;
        emitStatus('error', `Firebase live: ${err?.message || 'listener error'}`);
      }
    });
    return true;
  }

  async function syncWithFirebase(deviceInfo, { reason = 'manual', force = false } = {}) {
    if (!firebaseClient || !checkFirebase()) return { pushed: 0, pulled: 0 };
    const fbCfg = store.getFirebaseConfig();
    await firebaseClient.connect(fbCfg);

    // 1. Pull remote Firestore workspace (skip full collection re-pull on local push/interval when real-time is already live)
    let pulled = 0;
    const isLive = Boolean(firebaseClient.getStatus?.().live);
    const shouldPull = force || !firebaseInitialSnapshotDone || !isLive || reason === 'manual' || reason === 'startup' || reason === 'online' || reason === 'focus';
    if (shouldPull) {
      const remote = await firebaseClient.pullWorkspaceEnvelope();
      const pullRes = await applyIncomingJson(remote, { fromFirebase: true });
      pulled += (pullRes.projectsChanged || 0) + (pullRes.addedMessages || 0);
      firebaseInitialSnapshotDone = true;
    }

    // 2. Push local changes to Firestore
    const envelope = store.exportSyncEnvelope(deviceInfo);
    const pushRes = await firebaseClient.pushWorkspaceEnvelope(envelope, {
      lastPushedProjectVersions: firebasePushedVersions,
      pushedMessageIds: firebasePushedMessageIds
    });
    const pushed = (pushRes.pushedProjects || 0) + (pushRes.pushedMessages || 0);

    // 3. Keep real-time listener active when enabled
    if (fbCfg.realtimeEnabled !== false) {
      await ensureFirebaseRealtime();
    } else {
      firebaseClient.stopRealtimeSync();
    }

    if (typeof store.updateFirebaseConfig === 'function' && (pushed > 0 || pulled > 0 || !fbCfg.lastSyncAt)) {
      const statusText =
        pushed > 0 || pulled > 0 ? `Synced (↑${pushed} ↓${pulled})` : 'Up to date';
      applyingRemote = true;
      try {
        store.updateFirebaseConfig({
          lastSyncAt: Date.now(),
          lastSyncStatus: statusText
        });
      } finally {
        applyingRemote = false;
      }
    }

    return { pushed, pulled };
  }

  async function syncNow({ reason = 'manual', force = false } = {}) {
    if (destroyed) return { ok: false, skipped: true };
    if (syncing && activeSyncPromise) {
      if (!force) return { ok: false, skipped: true };
      const prevRes = await activeSyncPromise;
      if (destroyed) return prevRes;
      if (!pendingPush && reason === 'manual' && prevRes?.ok) {
        return prevRes;
      }
    }

    const cfg = store.getOneDriveConfig();
    if (!force && !cfg.autoSyncEnabled) {
      emitStatus('off', 'Auto sync paused');
      return { ok: false, skipped: true };
    }

    const targets = getActiveTargets();
    if (!hasAnyTarget(targets)) {
      emitStatus('idle', 'Connect Firebase, OneDrive, Local Folder, or Sync Relay');
      return { ok: false, skipped: true };
    }

    if ((targets.cloud || targets.relay || targets.firebase) && !targets.local && !isOnlineFn()) {
      pendingPush = true;
      emitStatus('offline', 'Offline — changes queued for auto sync');
      return { ok: false, offline: true };
    }

    syncing = true;
    emitStatus('syncing', reason === 'push' ? 'Auto-syncing across devices…' : 'Syncing fleet…');

    const run = (async () => {
      let totalPushed = 0;
      let totalPulled = 0;
      const errors = [];
      const deviceInfo = registerSelfDevice();

      try {
        if (targets.firebase && isOnlineFn()) {
          try {
            const fbRes = await syncWithFirebase(deviceInfo, { reason, force });
            totalPushed += fbRes.pushed;
            totalPulled += fbRes.pulled;
          } catch (err) {
            errors.push(`Firebase: ${err?.message || 'sync error'}`);
          }
        }

        if (targets.local) {
          try {
            const localRes = await syncWithLocalFolder(deviceInfo);
            totalPushed += localRes.pushed;
            totalPulled += localRes.pulled;
          } catch (err) {
            errors.push(`Local folder: ${err?.message || 'sync error'}`);
          }
        }

        if (targets.cloud && isOnlineFn()) {
          try {
            const token = await resolveToken();
            if (token) {
              const cloudRes = await syncWithCloud(token, deviceInfo);
              totalPushed += cloudRes.pushed;
              totalPulled += cloudRes.pulled;
            }
          } catch (err) {
            errors.push(`OneDrive: ${err?.message || 'sync error'}`);
          }
        }

        if (targets.relay && isOnlineFn()) {
          try {
            const relayRes = await syncWithRelay(deviceInfo);
            totalPushed += relayRes.pushed;
            totalPulled += relayRes.pulled;
          } catch (err) {
            errors.push(`Relay: ${err?.message || 'sync error'}`);
          }
        }

        if (errors.length > 0) {
          const msg = errors.join(' | ');
          applyingRemote = true;
          try {
            store.updateOneDriveConfig({ lastSyncStatus: `Error: ${msg}` });
          } finally {
            applyingRemote = false;
          }
          emitStatus('error', msg);
          return { ok: false, error: msg, pushed: totalPushed, pulled: totalPulled };
        }

        pendingPush = false;
        const now = Date.now();
        const summary =
          totalPushed > 0 || totalPulled > 0
            ? `Synced (↑${totalPushed} ↓${totalPulled})`
            : 'Up to date';
        const direction =
          totalPushed > 0 && totalPulled > 0
            ? 'both'
            : totalPushed > 0
              ? 'push'
              : totalPulled > 0
                ? 'pull'
                : 'idle';

        const sig = computeStateSignature();
        lastSeenSignature = sig;
        lastPushedSignature = sig;

        applyingRemote = true;
        try {
          store.updateOneDriveConfig({
            lastSyncAt: now,
            lastSyncStatus: summary,
            lastSyncDirection: direction
          });
        } finally {
          applyingRemote = false;
        }
        lastSyncFinishedAt = now;
        emitStatus('synced', summary);
        return { ok: true, pushed: totalPushed, pulled: totalPulled, summary };
      } finally {
        syncing = false;
        if (activeSyncPromise === run) activeSyncPromise = null;
      }
    })();

    activeSyncPromise = run;
    return run;
  }

  function schedulePush() {
    if (destroyed) return;
    const cfg = store.getOneDriveConfig();
    const t = getActiveTargets();
    if (!cfg.autoSyncEnabled || !hasAnyTarget(t)) return;

    if (!isOnlineFn() && !t.local) {
      pendingPush = true;
      emitStatus('offline', 'Offline — changes queued');
      return;
    }

    pendingPush = true;
    emitStatus('pending', 'Changes queued — auto-syncing shortly…');
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => {
      pushTimer = null;
      syncNow({ reason: 'push' });
    }, pushDebounceMs);
  }

  function handleStoreChange() {
    if (destroyed || applyingRemote) return;
    const sig = computeStateSignature();
    if (sig === lastSeenSignature || sig === lastPushedSignature) return;
    lastSeenSignature = sig;
    schedulePush();
  }

  function setLocalDirHandle(handle) {
    localDirHandle = handle || null;
    resetIntervalTimer();
    if (localDirHandle) {
      if (store.getOneDriveConfig().autoSyncEnabled) {
        syncNow({ reason: 'connect' });
      } else {
        emitStatus('off', 'Local folder ready (auto sync paused)');
      }
    } else {
      refreshStatus();
    }
  }

  function getLocalDirHandle() {
    return localDirHandle;
  }

  function refreshStatus() {
    const cfg = store.getOneDriveConfig();
    const t = getActiveTargets();
    resetIntervalTimer();
    if (!cfg.autoSyncEnabled) {
      firebaseClient?.stopRealtimeSync?.();
      emitStatus('off', 'Auto sync paused');
    } else if (!hasAnyTarget(t)) {
      emitStatus('idle', 'Not connected');
    } else if (!isOnlineFn() && !t.local) {
      emitStatus('offline', 'Offline — queued');
    } else if (pendingPush) {
      emitStatus('pending', 'Changes queued');
    } else {
      const fbLive = Boolean(t.firebase && firebaseClient?.getStatus?.().live);
      const fbLastStatus =
        typeof store.getFirebaseConfig === 'function' ? store.getFirebaseConfig().lastSyncStatus : '';
      emitStatus(
        'synced',
        fbLive
          ? fbLastStatus || 'Firebase real-time sync active'
          : cfg.lastSyncStatus || fbLastStatus || 'Auto sync active'
      );
    }
  }

  const onOnline = () => {
    refreshStatus();
    if (pendingPush || store.getOneDriveConfig().autoSyncEnabled) {
      syncNow({ reason: 'online' });
    }
  };
  const onOffline = () => refreshStatus();
  const onVisibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      if (Date.now() - lastSyncFinishedAt < 30_000) return;
      const t = getActiveTargets();
      if (store.getOneDriveConfig().autoSyncEnabled && hasAnyTarget(t)) {
        syncNow({ reason: 'focus' });
      }
    }
  };

  registerSelfDevice();
  lastSeenSignature = computeStateSignature();
  const unsubscribe = store.subscribe(handleStoreChange);
  if (firebaseClient && typeof firebaseClient.subscribeStatus === 'function') {
    firebaseStatusUnsub = firebaseClient.subscribeStatus(() => {
      if (!destroyed) refreshStatus();
    });
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }

  refreshStatus();

  // Auto-connect Firebase shortly after first paint in browsers so startup stays snappy
  if (checkFirebase() && store.getOneDriveConfig().autoSyncEnabled && isOnlineFn()) {
    if (typeof requestAnimationFrame === 'function') {
      startupSyncTimer = setTimeout(() => {
        startupSyncTimer = null;
        if (!destroyed) syncNow({ reason: 'startup' }).catch(() => {});
      }, 900);
    } else {
      syncNow({ reason: 'startup' }).catch(() => {});
    }
  }

  return {
    syncNow,
    ensureFirebaseRealtime,
    setLocalDirHandle,
    getLocalDirHandle,
    refreshStatus,
    destroy() {
      destroyed = true;
      if (startupSyncTimer) clearTimeout(startupSyncTimer);
      if (intervalId) clearInterval(intervalId);
      if (pushTimer) clearTimeout(pushTimer);
      unsubscribe();
      if (firebaseStatusUnsub) firebaseStatusUnsub();
      firebaseClient?.stopRealtimeSync?.();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    }
  };
}
