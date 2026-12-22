/**
 * Firebase integration for JSI FieldOps (Firestore + Auth + Storage).
 *
 * Architecture:
 *  - Pure ESM, zero build-step required. Loads official Firebase v11 modular Web SDK
 *    dynamically from Google's gstatic CDN when running in the browser, with an
 *    injectable `sdkLoader` for deterministic offline unit testing.
 *  - Firestore schema (scales cleanly per project & message within 1 MiB doc limits):
 *      workspaces/{workspaceId}                    -> crewMembers, learnedCodes, channels, devices
 *      workspaces/{workspaceId}/projects/{projId}  -> individual project document
 *      workspaces/{workspaceId}/messages/{msgId}   -> individual Messenger message document
 *  - Real-time `onSnapshot` listeners push remote changes straight into the FieldOps store
 *    via the same conflict-safe `applySyncEnvelope` pipeline used by cross-platform fleet sync.
 *  - Firebase Storage browser & deliverable uploader under `fieldops/{workspaceId}/...`.
 */

import {
  DEFAULT_FIREBASE_CONFIG,
  DEFAULT_FIREBASE_WORKSPACE_ID,
  FIREBASE_SDK_VERSION
} from './firebaseConfig.js';

export { DEFAULT_FIREBASE_CONFIG, DEFAULT_FIREBASE_WORKSPACE_ID, FIREBASE_SDK_VERSION };

const FIREBASE_CDN_BASE = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;
const CONFIG_KEYS = [
  'apiKey',
  'authDomain',
  'projectId',
  'storageBucket',
  'messagingSenderId',
  'appId',
  'measurementId'
];

let cachedSdkPromise = null;

export function normalizeWorkspaceId(raw = DEFAULT_FIREBASE_WORKSPACE_ID) {
  const cleaned = String(raw || DEFAULT_FIREBASE_WORKSPACE_ID)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || DEFAULT_FIREBASE_WORKSPACE_ID;
}

export function normalizeStorageSubfolder(raw = '') {
  return String(raw || '')
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..')
    .join('/');
}

export function buildFirebaseStoragePath(workspaceId, subfolder = '', fileName = '') {
  const ws = normalizeWorkspaceId(workspaceId);
  const parts = ['fieldops', ws];
  const sub = normalizeStorageSubfolder(subfolder);
  if (sub) parts.push(sub);
  const safeName = String(fileName || '')
    .trim()
    .replace(/[\\/]+/g, '_')
    .replace(/^\.+/, '');
  if (safeName) parts.push(safeName);
  return parts.join('/');
}

export function normalizeFirebaseConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const defaults = DEFAULT_FIREBASE_CONFIG || {};
  const projectId = String(src.projectId ?? defaults.projectId ?? '').trim();
  const apiKey = String(src.apiKey ?? defaults.apiKey ?? '').trim();
  const authDomain =
    String(src.authDomain ?? defaults.authDomain ?? '').trim() ||
    (projectId ? `${projectId}.firebaseapp.com` : '');
  const storageBucket = String(src.storageBucket ?? defaults.storageBucket ?? '').trim();
  const messagingSenderId = String(src.messagingSenderId ?? defaults.messagingSenderId ?? '').trim();
  const appId = String(src.appId ?? defaults.appId ?? '').trim();
  const measurementId = String(src.measurementId ?? defaults.measurementId ?? '').trim();

  return {
    enabled: src.enabled !== false,
    apiKey,
    authDomain,
    projectId,
    storageBucket,
    messagingSenderId,
    appId,
    measurementId,
    workspaceId: normalizeWorkspaceId(src.workspaceId || DEFAULT_FIREBASE_WORKSPACE_ID),
    realtimeEnabled: src.realtimeEnabled !== false,
    requireAuth: Boolean(src.requireAuth),
    accountEmail: typeof src.accountEmail === 'string' ? src.accountEmail : '',
    accountName: typeof src.accountName === 'string' ? src.accountName : '',
    lastSyncAt: Number.isFinite(Number(src.lastSyncAt)) ? Number(src.lastSyncAt) : null,
    lastSyncStatus: typeof src.lastSyncStatus === 'string' ? src.lastSyncStatus : ''
  };
}

export function isFirebaseConfigValid(cfg = {}) {
  const norm = normalizeFirebaseConfig(cfg);
  return Boolean(norm.apiKey && norm.projectId);
}

/**
 * Parse a pasted Firebase Console snippet (`const firebaseConfig = { ... };`) or JSON object.
 */
export function parseFirebaseConfigInput(rawText = '') {
  const text = String(rawText || '').trim();
  if (!text) {
    return { ok: false, error: 'Paste your firebaseConfig object or JSON first.' };
  }

  // Try direct JSON first
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const picked = {};
      for (const k of CONFIG_KEYS) {
        if (typeof parsed[k] === 'string' && parsed[k].trim()) {
          picked[k] = parsed[k].trim();
        }
      }
      if (picked.apiKey && picked.projectId) {
        return { ok: true, config: picked };
      }
    }
  } catch {
    // Fall through to JS snippet extraction
  }

  // Extract key/value pairs from Firebase Console JS snippet (supports unquoted keys & single/double quotes)
  const picked = {};
  for (const key of CONFIG_KEYS) {
    const rx = new RegExp(`(?:["']?${key}["']?)\\s*:\\s*["']([^"']+)["']`, 'i');
    const match = text.match(rx);
    if (match && match[1]) {
      picked[key] = match[1].trim();
    }
  }

  if (!picked.apiKey || !picked.projectId) {
    return {
      ok: false,
      error: 'Could not find apiKey and projectId. Paste the firebaseConfig block from Firebase Console.'
    };
  }

  return { ok: true, config: picked };
}

/**
 * Recursively strip undefined / NaN / Infinity / functions so Firestore never rejects a document.
 */
export function sanitizeForFirestore(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForFirestore(item));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
      out[k] = sanitizeForFirestore(v);
    }
    return out;
  }
  return null;
}

export function extractSdkWebConfig(cfg = {}) {
  const norm = normalizeFirebaseConfig(cfg);
  const webCfg = {
    apiKey: norm.apiKey,
    authDomain: norm.authDomain || `${norm.projectId}.firebaseapp.com`,
    projectId: norm.projectId
  };
  if (norm.storageBucket) webCfg.storageBucket = norm.storageBucket;
  if (norm.messagingSenderId) webCfg.messagingSenderId = norm.messagingSenderId;
  if (norm.appId) webCfg.appId = norm.appId;
  if (norm.measurementId) webCfg.measurementId = norm.measurementId;
  return webCfg;
}

function normalizeFirebaseUser(user) {
  if (!user) return null;
  return {
    uid: String(user.uid || ''),
    email: String(user.email || ''),
    displayName: String(user.displayName || ''),
    isAnonymous: Boolean(user.isAnonymous),
    photoURL: String(user.photoURL || '')
  };
}

function configFingerprint(cfg) {
  const n = normalizeFirebaseConfig(cfg);
  return [
    n.apiKey,
    n.authDomain,
    n.projectId,
    n.storageBucket,
    n.messagingSenderId,
    n.appId,
    n.workspaceId
  ].join('|');
}

/**
 * Dynamically load Firebase v11 modular Web SDK from Google's CDN.
 */
export async function loadFirebaseSdk() {
  if (!cachedSdkPromise) {
    cachedSdkPromise = Promise.all([
      import(`${FIREBASE_CDN_BASE}/firebase-app.js`),
      import(`${FIREBASE_CDN_BASE}/firebase-auth.js`),
      import(`${FIREBASE_CDN_BASE}/firebase-firestore.js`),
      import(`${FIREBASE_CDN_BASE}/firebase-storage.js`)
    ])
      .then(([app, auth, firestore, storage]) => ({ app, auth, firestore, storage }))
      .catch((err) => {
        cachedSdkPromise = null;
        throw new Error(`Could not load Firebase Web SDK: ${err?.message || 'network error'}`);
      });
  }
  return cachedSdkPromise;
}

/**
 * Create a managed Firebase client supporting Auth, Firestore Sync (manual + live onSnapshot),
 * and Firebase Storage file operations.
 */
export function createFirebaseClient({
  sdkLoader = loadFirebaseSdk,
  fetchImpl = globalThis.fetch ? globalThis.fetch.bind(globalThis) : null
} = {}) {
  let sdk = null;
  let app = null;
  let auth = null;
  let db = null;
  let storage = null;
  let activeConfig = null;
  let activeFingerprint = '';
  let currentUser = null;
  let authUnsub = null;
  let liveUnsubs = [];
  let liveActive = false;
  let lastError = '';
  let appCounter = 0;

  const statusListeners = new Set();

  function getStatus() {
    const configured = Boolean(activeConfig && isFirebaseConfigValid(activeConfig));
    return {
      configured,
      connected: Boolean(app && db),
      live: liveActive,
      projectId: activeConfig?.projectId || '',
      workspaceId: activeConfig?.workspaceId || DEFAULT_FIREBASE_WORKSPACE_ID,
      storageReady: Boolean(storage && activeConfig?.storageBucket),
      user: currentUser ? { ...currentUser } : null,
      lastError
    };
  }

  function emitStatus() {
    const snap = getStatus();
    for (const fn of statusListeners) {
      try {
        fn(snap);
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  function subscribeStatus(fn) {
    if (typeof fn !== 'function') return () => {};
    statusListeners.add(fn);
    return () => statusListeners.delete(fn);
  }

  function stopRealtimeSync() {
    for (const unsub of liveUnsubs) {
      try {
        if (typeof unsub === 'function') unsub();
      } catch {
        // Ignore unsubscribe errors
      }
    }
    liveUnsubs = [];
    if (liveActive) {
      liveActive = false;
      emitStatus();
    }
  }

  async function disconnect() {
    stopRealtimeSync();
    if (authUnsub) {
      try {
        authUnsub();
      } catch {
        // Ignore
      }
      authUnsub = null;
    }
    const prevApp = app;
    app = null;
    auth = null;
    db = null;
    storage = null;
    currentUser = null;
    activeFingerprint = '';
    lastError = '';
    if (prevApp && sdk?.app?.deleteApp) {
      try {
        await sdk.app.deleteApp(prevApp);
      } catch {
        // Ignore teardown errors
      }
    }
    emitStatus();
  }

  async function connect(rawConfig) {
    const norm = normalizeFirebaseConfig(rawConfig);
    if (!isFirebaseConfigValid(norm)) {
      throw new Error('Firebase apiKey and projectId are required.');
    }

    const fp = configFingerprint(norm);
    if (app && db && fp === activeFingerprint) {
      activeConfig = norm;
      return getStatus();
    }

    await disconnect();
    sdk = await sdkLoader();
    activeConfig = norm;
    activeFingerprint = fp;

    const webCfg = extractSdkWebConfig(norm);
    appCounter += 1;
    const appName = `jsi-fieldops-${appCounter}`;
    app = sdk.app.initializeApp(webCfg, appName);
    db = sdk.firestore.getFirestore(app);
    auth = sdk.auth?.getAuth ? sdk.auth.getAuth(app) : null;
    storage = norm.storageBucket && sdk.storage?.getStorage ? sdk.storage.getStorage(app) : null;
    lastError = '';

    if (auth && sdk.auth.onAuthStateChanged) {
      currentUser = normalizeFirebaseUser(auth.currentUser);
      authUnsub = sdk.auth.onAuthStateChanged(auth, (user) => {
        currentUser = normalizeFirebaseUser(user);
        emitStatus();
      });
    }

    emitStatus();
    return getStatus();
  }

  function ensureConnected() {
    if (!app || !db || !sdk || !activeConfig) {
      throw new Error('Firebase is not connected. Save your Firebase config and connect first.');
    }
  }

  function ensureAuth() {
    ensureConnected();
    if (!auth || !sdk.auth) {
      throw new Error('Firebase Auth is unavailable.');
    }
  }

  function ensureStorage() {
    ensureConnected();
    if (!storage || !sdk.storage) {
      throw new Error('Firebase Storage requires a storageBucket in your Firebase config.');
    }
  }

  // --- Authentication ---
  async function signInWithEmail(email, password) {
    ensureAuth();
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail || !password) throw new Error('Email and password are required.');
    const cred = await sdk.auth.signInWithEmailAndPassword(auth, cleanEmail, String(password));
    currentUser = normalizeFirebaseUser(cred?.user || auth.currentUser);
    lastError = '';
    emitStatus();
    return currentUser;
  }

  async function signUpWithEmail(email, password, displayName = '') {
    ensureAuth();
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail || !password) throw new Error('Email and password are required.');
    const cred = await sdk.auth.createUserWithEmailAndPassword(auth, cleanEmail, String(password));
    const userObj = cred?.user || auth.currentUser;
    if (displayName && userObj && sdk.auth.updateProfile) {
      await sdk.auth.updateProfile(userObj, { displayName: String(displayName).trim() });
    }
    currentUser = normalizeFirebaseUser({
      ...userObj,
      displayName: String(displayName || userObj?.displayName || '').trim()
    });
    lastError = '';
    emitStatus();
    return currentUser;
  }

  async function signInWithGoogle() {
    ensureAuth();
    const provider = new sdk.auth.GoogleAuthProvider();
    try {
      const cred = await sdk.auth.signInWithPopup(auth, provider);
      currentUser = normalizeFirebaseUser(cred?.user || auth.currentUser);
      lastError = '';
      emitStatus();
      return currentUser;
    } catch (err) {
      const code = String(err?.code || '');
      if (
        (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') &&
        sdk.auth.signInWithRedirect
      ) {
        await sdk.auth.signInWithRedirect(auth, provider);
        return null;
      }
      throw err;
    }
  }

  async function signInAnonymously() {
    ensureAuth();
    const cred = await sdk.auth.signInAnonymously(auth);
    currentUser = normalizeFirebaseUser(cred?.user || auth.currentUser);
    lastError = '';
    emitStatus();
    return currentUser;
  }

  async function signOut() {
    if (!auth || !sdk?.auth?.signOut) return;
    stopRealtimeSync();
    await sdk.auth.signOut(auth);
    currentUser = null;
    emitStatus();
  }

  // --- Firestore Workspace Sync ---
  function getWorkspaceRefs() {
    ensureConnected();
    const wsId = normalizeWorkspaceId(activeConfig.workspaceId);
    const fs = sdk.firestore;
    const rootDoc = fs.doc(db, 'workspaces', wsId);
    const projectsCol = fs.collection(db, 'workspaces', wsId, 'projects');
    const messagesCol = fs.collection(db, 'workspaces', wsId, 'messages');
    return { wsId, rootDoc, projectsCol, messagesCol };
  }

  function stripInternalFields(data) {
    if (!data || typeof data !== 'object') return data;
    const copy = { ...data };
    delete copy._syncedAt;
    delete copy._syncedBy;
    return copy;
  }

  async function pullWorkspaceEnvelope() {
    const { wsId, rootDoc, projectsCol, messagesCol } = getWorkspaceRefs();
    const fs = sdk.firestore;

    const [metaSnap, projSnap, msgSnap] = await Promise.all([
      fs.getDoc(rootDoc),
      fs.getDocs(projectsCol),
      fs.getDocs(messagesCol)
    ]);

    const meta = metaSnap && metaSnap.exists && metaSnap.exists() ? metaSnap.data() || {} : {};
    const projects = [];
    if (projSnap && typeof projSnap.forEach === 'function') {
      projSnap.forEach((docSnap) => {
        const data = stripInternalFields(docSnap.data());
        if (data && data.id) projects.push(data);
      });
    }
    const messages = [];
    if (msgSnap && typeof msgSnap.forEach === 'function') {
      msgSnap.forEach((docSnap) => {
        const data = stripInternalFields(docSnap.data());
        if (data && data.id) messages.push(data);
      });
    }

    return {
      format: 'fieldops-sync-envelope',
      protocolVersion: 2,
      syncGroupId: wsId,
      exportedAt: meta.exportedAt || new Date().toISOString(),
      devices: Array.isArray(meta.devices) ? meta.devices : [],
      crewMembers: Array.isArray(meta.crewMembers) ? meta.crewMembers : [],
      learnedCodes: meta.learnedCodes || [],
      channels: Array.isArray(meta.channels) ? meta.channels : [],
      projects,
      messages
    };
  }

  async function pushWorkspaceEnvelope(
    envelope,
    { lastPushedProjectVersions = null, pushedMessageIds = null } = {}
  ) {
    if (!envelope || typeof envelope !== 'object') {
      return { pushedProjects: 0, pushedMessages: 0, updatedMeta: false };
    }
    const { wsId, rootDoc } = getWorkspaceRefs();
    const fs = sdk.firestore;
    const now = Date.now();
    const syncedBy = currentUser?.uid || envelope.sourceDevice?.deviceId || 'anonymous';

    let pushedProjects = 0;
    let pushedMessages = 0;

    // 1. Write workspace metadata document
    const metaPayload = sanitizeForFirestore({
      format: 'fieldops-sync-envelope',
      protocolVersion: 2,
      syncGroupId: wsId,
      exportedAt: envelope.exportedAt || new Date(now).toISOString(),
      updatedAt: now,
      updatedBy: syncedBy,
      devices: Array.isArray(envelope.devices) ? envelope.devices : [],
      crewMembers: Array.isArray(envelope.crewMembers) ? envelope.crewMembers : [],
      learnedCodes: envelope.learnedCodes || [],
      channels: Array.isArray(envelope.channels) ? envelope.channels : []
    });
    await fs.setDoc(rootDoc, metaPayload, { merge: true });

    // 2. Write changed projects individually
    const projects = Array.isArray(envelope.projects) ? envelope.projects : [];
    for (const proj of projects) {
      if (!proj?.id) continue;
      const ver = Number(proj.updatedAt) || 0;
      if (lastPushedProjectVersions && lastPushedProjectVersions.get(proj.id) === ver) {
        continue;
      }
      const projRef = fs.doc(db, 'workspaces', wsId, 'projects', String(proj.id));
      const payload = sanitizeForFirestore({
        ...proj,
        _syncedAt: now,
        _syncedBy: syncedBy
      });
      await fs.setDoc(projRef, payload, { merge: true });
      if (lastPushedProjectVersions) lastPushedProjectVersions.set(proj.id, ver);
      pushedProjects += 1;
    }

    // 3. Write new Messenger messages individually
    const messages = Array.isArray(envelope.messages) ? envelope.messages : [];
    for (const msg of messages) {
      if (!msg?.id) continue;
      if (pushedMessageIds && pushedMessageIds.has(msg.id)) continue;
      const msgRef = fs.doc(db, 'workspaces', wsId, 'messages', String(msg.id));
      const payload = sanitizeForFirestore({
        ...msg,
        _syncedAt: now,
        _syncedBy: syncedBy
      });
      await fs.setDoc(msgRef, payload, { merge: true });
      if (pushedMessageIds) pushedMessageIds.add(msg.id);
      pushedMessages += 1;
    }

    lastError = '';
    return { pushedProjects, pushedMessages, updatedMeta: true };
  }

  function startRealtimeSync({ onRemoteEnvelope = () => {}, onError = () => {} } = {}) {
    ensureConnected();
    stopRealtimeSync();

    const { wsId, rootDoc, projectsCol, messagesCol } = getWorkspaceRefs();
    const fs = sdk.firestore;
    if (typeof fs.onSnapshot !== 'function') {
      return () => {};
    }

    const handleErr = (err) => {
      lastError = err?.message || 'Firestore real-time listener error';
      emitStatus();
      onError(err);
    };

    const unsubMeta = fs.onSnapshot(
      rootDoc,
      (docSnap) => {
        if (!docSnap || !docSnap.exists || !docSnap.exists()) return;
        const meta = docSnap.data() || {};
        onRemoteEnvelope({
          format: 'fieldops-sync-envelope',
          protocolVersion: 2,
          syncGroupId: wsId,
          devices: Array.isArray(meta.devices) ? meta.devices : [],
          crewMembers: Array.isArray(meta.crewMembers) ? meta.crewMembers : [],
          learnedCodes: meta.learnedCodes || [],
          channels: Array.isArray(meta.channels) ? meta.channels : [],
          projects: [],
          messages: []
        });
      },
      handleErr
    );

    const unsubProjects = fs.onSnapshot(
      projectsCol,
      (querySnap) => {
        const projects = [];
        if (querySnap && typeof querySnap.forEach === 'function') {
          querySnap.forEach((docSnap) => {
            const data = stripInternalFields(docSnap.data());
            if (data && data.id) projects.push(data);
          });
        }
        if (projects.length > 0) {
          onRemoteEnvelope({
            format: 'fieldops-sync-envelope',
            protocolVersion: 2,
            syncGroupId: wsId,
            projects,
            messages: []
          });
        }
      },
      handleErr
    );

    const unsubMessages = fs.onSnapshot(
      messagesCol,
      (querySnap) => {
        const messages = [];
        if (querySnap && typeof querySnap.forEach === 'function') {
          querySnap.forEach((docSnap) => {
            const data = stripInternalFields(docSnap.data());
            if (data && data.id) messages.push(data);
          });
        }
        if (messages.length > 0) {
          onRemoteEnvelope({
            format: 'fieldops-sync-envelope',
            protocolVersion: 2,
            syncGroupId: wsId,
            projects: [],
            messages
          });
        }
      },
      handleErr
    );

    liveUnsubs = [unsubMeta, unsubProjects, unsubMessages];
    liveActive = true;
    lastError = '';
    emitStatus();

    return () => stopRealtimeSync();
  }

  async function testConnection() {
    ensureConnected();
    const start = Date.now();
    try {
      const env = await pullWorkspaceEnvelope();
      lastError = '';
      emitStatus();
      return {
        ok: true,
        latencyMs: Date.now() - start,
        projectCount: env.projects.length,
        messageCount: env.messages.length,
        deviceCount: env.devices.length
      };
    } catch (err) {
      lastError = err?.message || 'Firestore connection failed';
      emitStatus();
      return { ok: false, error: lastError };
    }
  }

  // --- Firebase Storage ---
  async function listStorageFiles(subfolder = '') {
    ensureStorage();
    const st = sdk.storage;
    const basePath = buildFirebaseStoragePath(activeConfig.workspaceId, subfolder);
    const folderRef = st.ref(storage, basePath);
    const res = await st.listAll(folderRef);

    const items = [];
    for (const prefix of res.prefixes || []) {
      items.push({
        name: prefix.name,
        fullPath: prefix.fullPath,
        isFolder: true,
        size: 0,
        updated: '',
        contentType: '',
        downloadUrl: ''
      });
    }

    for (const itemRef of res.items || []) {
      let meta = {};
      let downloadUrl = '';
      try {
        if (st.getMetadata) meta = await st.getMetadata(itemRef);
      } catch {
        // Non-fatal metadata error
      }
      try {
        if (st.getDownloadURL) downloadUrl = await st.getDownloadURL(itemRef);
      } catch {
        // Non-fatal URL error
      }
      items.push({
        name: itemRef.name,
        fullPath: itemRef.fullPath,
        isFolder: false,
        size: Number(meta.size) || 0,
        updated: meta.updated || '',
        contentType: meta.contentType || '',
        downloadUrl
      });
    }

    items.sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return { path: normalizeStorageSubfolder(subfolder), fullPath: basePath, items };
  }

  async function uploadStorageFile({
    subfolder = '',
    fileName,
    content,
    contentType = 'application/octet-stream'
  }) {
    ensureStorage();
    if (!fileName) throw new Error('File name is required.');
    const st = sdk.storage;
    const fullPath = buildFirebaseStoragePath(activeConfig.workspaceId, subfolder, fileName);
    const fileRef = st.ref(storage, fullPath);
    const metadata = { contentType };

    let uploadRes = null;
    if (typeof content === 'string') {
      const bytes = new TextEncoder().encode(content);
      uploadRes = await st.uploadBytes(fileRef, bytes, metadata);
    } else if (content instanceof ArrayBuffer) {
      uploadRes = await st.uploadBytes(fileRef, new Uint8Array(content), metadata);
    } else {
      uploadRes = await st.uploadBytes(fileRef, content, metadata);
    }

    const downloadUrl = st.getDownloadURL ? await st.getDownloadURL(uploadRes?.ref || fileRef) : '';
    return {
      name: fileName,
      fullPath,
      size: Number(uploadRes?.metadata?.size) || 0,
      downloadUrl
    };
  }

  async function downloadStorageFile({ fullPath, downloadUrl = '', asArrayBuffer = false }) {
    ensureStorage();
    const st = sdk.storage;
    if (fullPath && st.getBytes && !downloadUrl) {
      const buf = await st.getBytes(st.ref(storage, fullPath));
      return {
        content: asArrayBuffer ? buf : new TextDecoder('utf-8').decode(buf)
      };
    }

    let url = downloadUrl;
    if (!url && fullPath && st.getDownloadURL) {
      url = await st.getDownloadURL(st.ref(storage, fullPath));
    }
    if (!url || !fetchImpl) {
      throw new Error('Could not resolve Firebase Storage download URL.');
    }
    const resp = await fetchImpl(url);
    if (!resp.ok) {
      throw new Error(`Firebase Storage download failed (HTTP ${resp.status})`);
    }
    return {
      content: asArrayBuffer ? await resp.arrayBuffer() : await resp.text()
    };
  }

  async function deleteStorageFile(fullPath) {
    ensureStorage();
    if (!fullPath) throw new Error('File path is required.');
    await sdk.storage.deleteObject(sdk.storage.ref(storage, fullPath));
    return { deleted: true, fullPath };
  }

  return {
    connect,
    disconnect,
    getStatus,
    subscribeStatus,
    getCurrentUser: () => (currentUser ? { ...currentUser } : null),
    signInWithEmail,
    signUpWithEmail,
    signInWithGoogle,
    signInAnonymously,
    signOut,
    pullWorkspaceEnvelope,
    pushWorkspaceEnvelope,
    startRealtimeSync,
    stopRealtimeSync,
    testConnection,
    listStorageFiles,
    uploadStorageFile,
    downloadStorageFile,
    deleteStorageFile
  };
}
