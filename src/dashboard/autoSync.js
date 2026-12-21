/**
 * Auto Sync Controller for JSI FieldOps.
 *
 * Keeps projects automatically synchronized across:
 * 1. Microsoft OneDrive Cloud (/JSI-FieldOps/Backups) when signed in via OAuth 2.0 + PKCE
 * 2. Local OneDrive Sync Folder (File System Access API) on Desktop Chrome/Edge/Electron
 * 3. Multi-tab live sync awareness when running offline
 *
 * Behavior:
 * - Debounced auto-push after local edits (projects, points, linework, notes, field book, sketches)
 * - Periodic bidirectional sync (push newer local projects, pull newer remote backups)
 * - Automatic retry when coming back online (`online` event) or returning to app focus
 * - Single-flight locking & echo suppression so sync pulls never trigger redundant pushes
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
  saveFileToLocalFolder
} from './onedrive.js';

const DEFAULT_PUSH_DEBOUNCE_MS = 4000;

function makeBackupSlug(project) {
  return String(`${project?.jobNumber || ''}-${project?.name || 'project'}`)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'project';
}

function getBackupFileName(project) {
  return `${makeBackupSlug(project)}-fieldops-backup.json`;
}

export function createAutoSyncController({
  store,
  onStatus = () => {},
  pushDebounceMs = DEFAULT_PUSH_DEBOUNCE_MS,
  tokenStorage = null,
  fetchImpl = globalThis.fetch ? globalThis.fetch.bind(globalThis) : null,
  isOnlineFn = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
  getTokenFn = null,
  isConnectedFn = null
} = {}) {
  let localDirHandle = null;
  let intervalId = null;
  let pushTimer = null;
  let syncing = false;
  let applyingRemote = false;
  let pendingPush = false;
  let lastSeenVersions = new Map();
  let lastPushedVersions = new Map();
  let destroyed = false;

  const checkConnected = () =>
    typeof isConnectedFn === 'function' ? isConnectedFn() : isOneDriveConnected(tokenStorage);

  const resolveToken = () =>
    typeof getTokenFn === 'function'
      ? getTokenFn()
      : getValidOneDriveToken({ tokenStorage, fetchImpl: fetchImpl || undefined });

  function snapshotVersions() {
    const map = new Map();
    for (const p of store.getState().projects || []) {
      map.set(p.id, Number(p.updatedAt) || 0);
    }
    return map;
  }

  function emitStatus(state, message = '') {
    onStatus({
      state, // 'off' | 'idle' | 'pending' | 'syncing' | 'synced' | 'offline' | 'error'
      message,
      hasCloud: checkConnected(),
      hasLocalFolder: Boolean(localDirHandle),
      lastSyncAt: store.getOneDriveConfig().lastSyncAt || null
    });
  }

  function getActiveTargets() {
    return {
      cloud: checkConnected(),
      local: Boolean(localDirHandle)
    };
  }

  function resetIntervalTimer() {
    if (intervalId) {
      clearInterval(intervalId);
      intervalId = null;
    }
    if (destroyed) return;
    const cfg = store.getOneDriveConfig();
    if (!cfg.autoSyncEnabled) return;
    const targets = getActiveTargets();
    if (!targets.cloud && !targets.local) return;

    const sec = Math.max(15, Number(cfg.autoSyncIntervalSec) || 60);
    intervalId = setInterval(() => {
      syncNow({ reason: 'interval' });
    }, sec * 1000);
  }

  async function syncWithLocalFolder() {
    if (!localDirHandle) return { pushed: 0, pulled: 0 };
    let pushed = 0;
    let pulled = 0;

    // 1. Pull newer backups from Backups/ subfolder
    const files = await listLocalFolderFiles({ dirHandle: localDirHandle, subfolder: 'Backups' });
    for (const item of files) {
      if (item.isFolder || !item.name.endsWith('-fieldops-backup.json') || !item.handle) continue;
      try {
        const f = await item.handle.getFile();
        const bundle = JSON.parse(await f.text());
        if (bundle?.format === 'fieldops-project-bundle' && bundle.project?.id) {
          applyingRemote = true;
          const res = store.upsertSyncedProject(bundle.project);
          applyingRemote = false;
          if (res.action === 'added' || res.action === 'updated') {
            pulled += 1;
            lastPushedVersions.set(bundle.project.id, Number(bundle.project.updatedAt) || 0);
          }
        }
      } catch {
        applyingRemote = false;
      }
    }

    // 2. Push locally changed projects
    const projects = store.getState().projects || [];
    for (const project of projects) {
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

  async function syncWithCloud(accessToken) {
    const cfg = store.getOneDriveConfig();
    const backupsPath = `${normalizeOneDriveFolderPath(cfg.folderPath || DEFAULT_ONEDRIVE_FOLDER)}/Backups`;
    let pushed = 0;
    let pulled = 0;

    // 1. Pull newer backups from OneDrive /Backups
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
        const bundle = JSON.parse(dl.content);
        if (bundle?.format === 'fieldops-project-bundle' && bundle.project?.id) {
          applyingRemote = true;
          const res = store.upsertSyncedProject(bundle.project);
          applyingRemote = false;
          if (res.action === 'added' || res.action === 'updated') {
            pulled += 1;
            lastPushedVersions.set(bundle.project.id, Number(bundle.project.updatedAt) || 0);
          }
        }
      } catch {
        applyingRemote = false;
      }
    }

    // 2. Push locally changed projects (or missing remotely)
    const projects = store.getState().projects || [];
    for (const project of projects) {
      const ver = Number(project.updatedAt) || 0;
      const expectedName = getBackupFileName(project);
      const existsRemotely = remoteByName.has(expectedName);
      if (existsRemotely && lastPushedVersions.get(project.id) === ver) continue;

      const bundle = store.exportProjectBundle(project.id);
      if (!bundle) continue;
      await backupProjectToOneDrive({
        bundle,
        projectSlug: makeBackupSlug(project),
        folderPath: cfg.folderPath || DEFAULT_ONEDRIVE_FOLDER,
        mode: cfg.mode,
        accessToken,
        fetchImpl: fetchImpl || undefined
      });
      lastPushedVersions.set(project.id, ver);
      pushed += 1;
    }

    return { pushed, pulled };
  }

  async function syncNow({ reason = 'manual', force = false } = {}) {
    if (destroyed || syncing) return { ok: false, skipped: true };

    const cfg = store.getOneDriveConfig();
    if (!force && !cfg.autoSyncEnabled) {
      emitStatus('off', 'Auto sync paused');
      return { ok: false, skipped: true };
    }

    const targets = getActiveTargets();
    if (!targets.cloud && !targets.local) {
      emitStatus('idle', 'Connect OneDrive or Local Folder to sync');
      return { ok: false, skipped: true };
    }

    if (targets.cloud && !targets.local && !isOnlineFn()) {
      pendingPush = true;
      emitStatus('offline', 'Offline — changes queued for auto sync');
      return { ok: false, offline: true };
    }

    syncing = true;
    emitStatus('syncing', reason === 'push' ? 'Auto-syncing changes…' : 'Syncing projects…');

    let totalPushed = 0;
    let totalPulled = 0;
    const errors = [];

    try {
      if (targets.local) {
        try {
          const localRes = await syncWithLocalFolder();
          totalPushed += localRes.pushed;
          totalPulled += localRes.pulled;
        } catch (err) {
          errors.push(`Local folder: ${err?.message || 'sync error'}`);
        }
      }

      if (targets.cloud) {
        if (!isOnlineFn()) {
          pendingPush = true;
        } else {
          try {
            const token = await resolveToken();
            if (token) {
              const cloudRes = await syncWithCloud(token);
              totalPushed += cloudRes.pushed;
              totalPulled += cloudRes.pulled;
            }
          } catch (err) {
            errors.push(`OneDrive: ${err?.message || 'sync error'}`);
          }
        }
      }

      if (errors.length > 0) {
        const msg = errors.join(' | ');
        store.updateOneDriveConfig({ lastSyncStatus: `Error: ${msg}` });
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

      lastSeenVersions = snapshotVersions();
      store.updateOneDriveConfig({
        lastSyncAt: now,
        lastSyncStatus: summary,
        lastSyncDirection: direction
      });
      emitStatus('synced', summary);
      return { ok: true, pushed: totalPushed, pulled: totalPulled, summary };
    } finally {
      syncing = false;
    }
  }

  function schedulePush() {
    if (destroyed) return;
    const cfg = store.getOneDriveConfig();
    const targets = getActiveTargets();
    if (!cfg.autoSyncEnabled || (!targets.cloud && !targets.local)) return;

    if (!isOnlineFn() && !targets.local) {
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
    const current = snapshotVersions();
    let changed = false;
    for (const [id, ver] of current.entries()) {
      if (lastSeenVersions.get(id) !== ver) {
        changed = true;
        break;
      }
    }
    if (!changed && current.size === lastSeenVersions.size) {
      return;
    }
    lastSeenVersions = current;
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
    const targets = getActiveTargets();
    resetIntervalTimer();
    if (!cfg.autoSyncEnabled) {
      emitStatus('off', 'Auto sync paused');
    } else if (!targets.cloud && !targets.local) {
      emitStatus('idle', 'Not connected');
    } else if (!isOnlineFn() && !targets.local) {
      emitStatus('offline', 'Offline — queued');
    } else if (pendingPush) {
      emitStatus('pending', 'Changes queued');
    } else {
      emitStatus('synced', cfg.lastSyncStatus || 'Auto sync active');
    }
  }

  const onOnline = () => {
    refreshStatus();
    if (pendingPush || store.getOneDriveConfig().autoSyncEnabled) {
      syncNow({ reason: 'online' });
    }
  };
  const onOffline = () => {
    refreshStatus();
  };
  const onVisibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      const targets = getActiveTargets();
      if (store.getOneDriveConfig().autoSyncEnabled && (targets.cloud || targets.local)) {
        syncNow({ reason: 'focus' });
      }
    }
  };

  lastSeenVersions = snapshotVersions();
  const unsubscribe = store.subscribe(handleStoreChange);

  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }

  // Initial status & timer setup
  refreshStatus();

  return {
    syncNow,
    setLocalDirHandle,
    getLocalDirHandle,
    refreshStatus,
    destroy() {
      destroyed = true;
      if (intervalId) clearInterval(intervalId);
      if (pushTimer) clearTimeout(pushTimer);
      unsubscribe();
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
