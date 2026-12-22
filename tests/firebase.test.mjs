import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_FIREBASE_VAPID_KEY,
  buildFirebaseStoragePath,
  createFirebaseClient,
  isFcmConfigReady,
  isFirebaseConfigValid,
  normalizeFirebaseConfig,
  normalizeWorkspaceId,
  parseFirebaseConfigInput,
  sanitizeForFirestore
} from '../src/dashboard/firebase.js';
import { createStore } from '../src/dashboard/store.js';
import { createAutoSyncController } from '../src/dashboard/autoSync.js';

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    }
  };
}

/**
 * In-memory mock of the Firebase v11 Modular Web SDK (App, Auth, Firestore, Storage)
 * so all Firebase client & AutoSync behaviors can be tested deterministically offline.
 */
function createMockFirebaseSdk() {
  const docs = new Map(); // path -> object
  const docListeners = new Map(); // path -> Set<cb>
  const colListeners = new Map(); // colPath -> Set<cb>
  const storageObjects = new Map(); // fullPath -> { bytes: Uint8Array, contentType, updated }
  const authListeners = new Set();
  const messageListeners = new Set();
  let authUser = null;
  let setDocCalls = 0;
  let lastGetTokenOpts = null;
  let deleteTokenCalls = 0;

  function makeDocSnap(path) {
    const exists = docs.has(path);
    const data = exists ? structuredClone(docs.get(path)) : undefined;
    return {
      id: path.split('/').pop(),
      exists: () => exists,
      data: () => data
    };
  }

  function makeQuerySnap(colPath) {
    const prefix = `${colPath}/`;
    const items = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
        items.push({
          id: k.slice(prefix.length),
          data: () => structuredClone(v)
        });
      }
    }
    return {
      size: items.length,
      forEach: (fn) => items.forEach(fn)
    };
  }

  function notifyDocAndCollection(path) {
    const dListeners = docListeners.get(path);
    if (dListeners) {
      const snap = makeDocSnap(path);
      for (const cb of dListeners) cb(snap);
    }
    const parentCol = path.split('/').slice(0, -1).join('/');
    const cListeners = colListeners.get(parentCol);
    if (cListeners) {
      const qSnap = makeQuerySnap(parentCol);
      for (const cb of cListeners) cb(qSnap);
    }
  }

  function setAuthUser(u) {
    authUser = u;
    for (const cb of authListeners) cb(authUser);
  }

  const sdk = {
    app: {
      initializeApp: (cfg, name) => ({ name, options: cfg }),
      deleteApp: async () => {}
    },
    auth: {
      getAuth: () => ({
        get currentUser() {
          return authUser;
        }
      }),
      GoogleAuthProvider: class GoogleAuthProvider {},
      onAuthStateChanged: (_auth, cb) => {
        authListeners.add(cb);
        return () => authListeners.delete(cb);
      },
      signInWithEmailAndPassword: async (_auth, email) => {
        const u = { uid: 'uid_email_1', email, displayName: 'Field Crew', isAnonymous: false };
        setAuthUser(u);
        return { user: u };
      },
      createUserWithEmailAndPassword: async (_auth, email) => {
        const u = { uid: 'uid_new_2', email, displayName: '', isAnonymous: false };
        setAuthUser(u);
        return { user: u };
      },
      updateProfile: async (user, patch) => {
        user.displayName = patch.displayName || '';
        if (authUser && authUser.uid === user.uid) authUser.displayName = user.displayName;
      },
      signInWithPopup: async () => {
        const u = {
          uid: 'uid_google_3',
          email: 'chief@johnstonssurveying.com',
          displayName: 'Party Chief',
          isAnonymous: false
        };
        setAuthUser(u);
        return { user: u };
      },
      signInAnonymously: async () => {
        const u = { uid: 'uid_anon_4', email: '', displayName: '', isAnonymous: true };
        setAuthUser(u);
        return { user: u };
      },
      signOut: async () => {
        setAuthUser(null);
      }
    },
    firestore: {
      getFirestore: (app) => ({ app }),
      doc: (_db, ...segs) => ({ _type: 'doc', path: segs.join('/') }),
      collection: (_db, ...segs) => ({ _type: 'col', path: segs.join('/') }),
      getDoc: async (ref) => makeDocSnap(ref.path),
      getDocs: async (ref) => makeQuerySnap(ref.path),
      setDoc: async (ref, data, opts = {}) => {
        setDocCalls += 1;
        const prev = docs.get(ref.path) || {};
        const next = opts.merge ? { ...prev, ...structuredClone(data) } : structuredClone(data);
        docs.set(ref.path, next);
        notifyDocAndCollection(ref.path);
      },
      deleteDoc: async (ref) => {
        docs.delete(ref.path);
        notifyDocAndCollection(ref.path);
      },
      onSnapshot: (ref, cb) => {
        if (ref._type === 'doc') {
          if (!docListeners.has(ref.path)) docListeners.set(ref.path, new Set());
          docListeners.get(ref.path).add(cb);
          if (docs.has(ref.path)) cb(makeDocSnap(ref.path));
          return () => docListeners.get(ref.path)?.delete(cb);
        }
        if (!colListeners.has(ref.path)) colListeners.set(ref.path, new Set());
        colListeners.get(ref.path).add(cb);
        cb(makeQuerySnap(ref.path));
        return () => colListeners.get(ref.path)?.delete(cb);
      }
    },
    storage: {
      getStorage: (app) => ({ app }),
      ref: (_st, fullPath) => ({
        fullPath,
        name: fullPath.split('/').pop()
      }),
      uploadBytes: async (ref, bytes, metadata = {}) => {
        const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        storageObjects.set(ref.fullPath, {
          bytes: arr,
          contentType: metadata.contentType || 'application/octet-stream',
          updated: new Date().toISOString()
        });
        return { ref, metadata: { size: arr.byteLength } };
      },
      listAll: async (folderRef) => {
        const prefix = `${folderRef.fullPath}/`;
        const items = [];
        const prefixSet = new Set();
        for (const fullPath of storageObjects.keys()) {
          if (!fullPath.startsWith(prefix)) continue;
          const rest = fullPath.slice(prefix.length);
          if (rest.includes('/')) {
            const sub = rest.split('/')[0];
            prefixSet.add(`${folderRef.fullPath}/${sub}`);
          } else {
            items.push({ fullPath, name: rest });
          }
        }
        const prefixes = Array.from(prefixSet).map((p) => ({
          fullPath: p,
          name: p.split('/').pop()
        }));
        return { items, prefixes };
      },
      getMetadata: async (itemRef) => {
        const entry = storageObjects.get(itemRef.fullPath);
        return {
          size: entry?.bytes.byteLength || 0,
          contentType: entry?.contentType || '',
          updated: entry?.updated || ''
        };
      },
      getDownloadURL: async (itemRef) => `https://firebasestorage.test/${encodeURIComponent(itemRef.fullPath)}`,
      getBytes: async (itemRef) => {
        const entry = storageObjects.get(itemRef.fullPath);
        if (!entry) throw new Error('Object not found');
        return entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength);
      },
      deleteObject: async (itemRef) => {
        storageObjects.delete(itemRef.fullPath);
      }
    },
    messaging: {
      isSupported: async () => true,
      getMessaging: (app) => ({ app }),
      getToken: async (_msg, opts) => {
        lastGetTokenOpts = opts;
        return 'fcm_tok_test_abc123';
      },
      deleteToken: async () => {
        deleteTokenCalls += 1;
        return true;
      },
      onMessage: (_msg, cb) => {
        messageListeners.add(cb);
        return () => messageListeners.delete(cb);
      }
    }
  };

  return {
    sdk,
    docs,
    storageObjects,
    getSetDocCalls: () => setDocCalls,
    resetSetDocCalls: () => {
      setDocCalls = 0;
    },
    getLastGetTokenOpts: () => lastGetTokenOpts,
    getDeleteTokenCalls: () => deleteTokenCalls,
    emitForegroundMessage(payload) {
      for (const cb of messageListeners) cb(payload);
    },
    injectRemoteDoc(path, data) {
      docs.set(path, structuredClone(data));
      notifyDocAndCollection(path);
    }
  };
}

const SAMPLE_CONFIG = {
  apiKey: 'AIzaSyTestKey123456',
  authDomain: 'jsi-fieldops-test.firebaseapp.com',
  projectId: 'jsi-fieldops-test',
  storageBucket: 'jsi-fieldops-test.firebasestorage.app',
  messagingSenderId: '1234567890',
  appId: '1:1234567890:web:abcdef123456',
  workspaceId: 'jsi-test-fleet'
};

test('firebase: config parser handles Console JS snippet, JSON, path builders & Firestore sanitizer', () => {
  const snippet = `
    // Your web app's Firebase configuration
    const firebaseConfig = {
      apiKey: "AIzaSyExampleKey999",
      authDomain: "my-survey-app.firebaseapp.com",
      projectId: "my-survey-app",
      storageBucket: "my-survey-app.firebasestorage.app",
      messagingSenderId: "987654321",
      appId: "1:987654321:web:abc123def456"
    };
  `;
  const parsedSnippet = parseFirebaseConfigInput(snippet);
  assert.equal(parsedSnippet.ok, true);
  assert.equal(parsedSnippet.config.projectId, 'my-survey-app');
  assert.equal(parsedSnippet.config.apiKey, 'AIzaSyExampleKey999');
  assert.equal(parsedSnippet.config.storageBucket, 'my-survey-app.firebasestorage.app');

  const parsedJson = parseFirebaseConfigInput(
    JSON.stringify({ apiKey: 'AIzaJson', projectId: 'json-proj', appId: '1:1:web:1' })
  );
  assert.equal(parsedJson.ok, true);
  assert.equal(parsedJson.config.projectId, 'json-proj');

  const bad = parseFirebaseConfigInput('not a firebase config');
  assert.equal(bad.ok, false);

  assert.equal(normalizeWorkspaceId(' JSI Fleet / 2026! '), 'jsi-fleet-2026');
  assert.equal(
    buildFirebaseStoragePath('JSI Fleet', '/Backups/../Jobs/', 'site.dxf'),
    'fieldops/jsi-fleet/Backups/Jobs/site.dxf'
  );

  const norm = normalizeFirebaseConfig({ apiKey: 'k1', projectId: 'proj1' });
  assert.equal(norm.authDomain, 'proj1.firebaseapp.com');
  assert.equal(isFirebaseConfigValid(norm), true);
  assert.equal(isFirebaseConfigValid({ apiKey: 'k1' }), false);

  const cleaned = sanitizeForFirestore({
    a: 1,
    b: undefined,
    c: Number.NaN,
    d: Number.POSITIVE_INFINITY,
    nested: { ok: 'yes', skip: undefined, fn: () => {} },
    arr: [1, undefined, Number.NaN]
  });
  assert.deepEqual(cleaned, {
    a: 1,
    c: null,
    d: null,
    nested: { ok: 'yes' },
    arr: [1, null, null]
  });
});

test('store: Firebase config persists locally and never leaks into project exports or sync envelopes', () => {
  const storage = makeMemoryStorage();
  const store1 = createStore(storage);
  const proj = store1.addProject({ name: 'Parcel 42 Survey', jobNumber: '#2026-42', setActive: true });

  store1.updateFirebaseConfig({
    ...SAMPLE_CONFIG,
    requireAuth: true
  });

  // Reload from storage
  const store2 = createStore(storage);
  const cfg = store2.getFirebaseConfig();
  assert.equal(cfg.projectId, SAMPLE_CONFIG.projectId);
  assert.equal(cfg.apiKey, SAMPLE_CONFIG.apiKey);
  assert.equal(cfg.workspaceId, 'jsi-test-fleet');
  assert.equal(cfg.requireAuth, true);

  const bundleStr = JSON.stringify(store2.exportProjectBundle(proj.id));
  const envelopeStr = JSON.stringify(store2.exportSyncEnvelope());
  assert.equal(bundleStr.includes(SAMPLE_CONFIG.apiKey), false);
  assert.equal(envelopeStr.includes(SAMPLE_CONFIG.apiKey), false);
});

test('firebase: Auth (Email/Password, Google, Guest, Sign Out) and Storage (Upload, List, Download, Delete)', async () => {
  const mock = createMockFirebaseSdk();
  const client = createFirebaseClient({ sdkLoader: async () => mock.sdk });

  const status = await client.connect(SAMPLE_CONFIG);
  assert.equal(status.connected, true);
  assert.equal(status.storageReady, true);

  // Auth flows
  const created = await client.signUpWithEmail('alex@jsi.com', 'secret123', 'Alex Chief');
  assert.equal(created.email, 'alex@jsi.com');
  assert.equal(created.displayName, 'Alex Chief');

  await client.signOut();
  assert.equal(client.getCurrentUser(), null);

  const signedIn = await client.signInWithEmail('alex@jsi.com', 'secret123');
  assert.equal(signedIn.uid, 'uid_email_1');

  const googleUser = await client.signInWithGoogle();
  assert.equal(googleUser.displayName, 'Party Chief');

  const anonUser = await client.signInAnonymously();
  assert.equal(anonUser.isAnonymous, true);

  // Storage flows
  const uploaded = await client.uploadStorageFile({
    subfolder: 'Backups',
    fileName: 'site-101.csv',
    content: '100,5000,5000,412.5,BM\n',
    contentType: 'text/csv'
  });
  assert.equal(uploaded.fullPath, 'fieldops/jsi-test-fleet/Backups/site-101.csv');
  assert.ok(uploaded.downloadUrl.includes('site-101.csv'));

  const rootList = await client.listStorageFiles('');
  assert.equal(rootList.items.length, 1);
  assert.equal(rootList.items[0].isFolder, true);
  assert.equal(rootList.items[0].name, 'Backups');

  const subList = await client.listStorageFiles('Backups');
  assert.equal(subList.items.length, 1);
  assert.equal(subList.items[0].name, 'site-101.csv');

  const downloaded = await client.downloadStorageFile({ fullPath: uploaded.fullPath });
  assert.equal(downloaded.content, '100,5000,5000,412.5,BM\n');

  const storageCheck = await client.testStorageConnection();
  assert.equal(storageCheck.ok, true);
  assert.equal(storageCheck.bucket, SAMPLE_CONFIG.storageBucket);
  assert.equal(storageCheck.fullPath, 'fieldops/jsi-test-fleet');
  assert.equal(storageCheck.itemCount, 1);

  await client.deleteStorageFile(uploaded.fullPath);
  const afterDel = await client.listStorageFiles('Backups');
  assert.equal(afterDel.items.length, 0);

  // Actionable error on storage/unauthorized
  const deniedSdk = {
    ...mock.sdk,
    storage: {
      ...mock.sdk.storage,
      listAll: async () => {
        const e = new Error('User does not have permission');
        e.code = 'storage/unauthorized';
        throw e;
      }
    }
  };
  const deniedClient = createFirebaseClient({ sdkLoader: async () => deniedSdk });
  await deniedClient.connect(SAMPLE_CONFIG);
  const deniedCheck = await deniedClient.testStorageConnection();
  assert.equal(deniedCheck.ok, false);
  assert.match(deniedCheck.error, /storage\.rules/i);

  // Unwraps customData.serverResponse on storage/unknown
  const unknownSdk = {
    ...mock.sdk,
    storage: {
      ...mock.sdk.storage,
      listAll: async () => {
        const e = new Error('An unknown error occurred, please check the error payload for server response.');
        e.code = 'storage/unknown';
        e.customData = {
          serverResponse: JSON.stringify({ error: { code: 404, message: 'Not Found.' } })
        };
        throw e;
      }
    }
  };
  const unknownClient = createFirebaseClient({ sdkLoader: async () => unknownSdk });
  await unknownClient.connect(SAMPLE_CONFIG);
  const unknownCheck = await unknownClient.testStorageConnection();
  assert.equal(unknownCheck.ok, false);
  assert.match(unknownCheck.error, /HTTP 404: Not Found/i);

  await client.disconnect();
  assert.equal(client.getStatus().connected, false);
});

test('autoSync + firebase: bidirectional Firestore sync, real-time live updates & auth gating across devices', async () => {
  const mock = createMockFirebaseSdk();
  const clientA = createFirebaseClient({ sdkLoader: async () => mock.sdk });
  const clientB = createFirebaseClient({ sdkLoader: async () => mock.sdk });

  const storeA = createStore(makeMemoryStorage());
  const storeB = createStore(makeMemoryStorage());

  storeA.updateFirebaseConfig(SAMPLE_CONFIG);
  storeB.updateFirebaseConfig(SAMPLE_CONFIG);

  const projA = storeA.addProject({ name: 'Oakridge Phase 2', jobNumber: '#2026-202', setActive: true });
  storeA.addPoint({ number: 100, northing: 5000, easting: 5000, elevation: 410.5, code: 'CP1', layer: 'Control' });
  const ch = storeA.addChannel({ name: 'field-dispatch', topic: 'Live Firebase sync' });
  storeA.setSenderIdentity('Crew A');
  storeA.sendMessage({ channelId: ch.id, text: 'Set hub & tack at CP1' });

  let syncA = null;
  let syncB = null;
  let syncC = null;
  try {
    syncA = createAutoSyncController({
      store: storeA,
      firebaseClient: clientA,
      pushDebounceMs: 25,
      getDeviceInfoFn: () => ({
        deviceId: 'dev_desktop_a',
        deviceLabel: 'Office Desktop',
        platform: 'desktop',
        appId: 'com.johnstonssurveying.fieldops.desktop',
        version: '1.0.0'
      })
    });

    const resA = await syncA.syncNow({ reason: 'manual', force: true });
    assert.equal(resA.ok, true);
    assert.ok(resA.pushed >= 2); // project + message

    // Test connection helper
    const testRes = await clientA.testConnection();
    assert.equal(testRes.ok, true);
    assert.equal(testRes.projectCount, 1);
    assert.equal(testRes.messageCount, 1);

    // Device B syncs from the same Firestore workspace
    syncB = createAutoSyncController({
      store: storeB,
      firebaseClient: clientB,
      pushDebounceMs: 25,
      getDeviceInfoFn: () => ({
        deviceId: 'dev_android_b',
        deviceLabel: 'Field Tablet (Android)',
        platform: 'android',
        appId: 'com.johnstonssurveying.fieldops.android',
        version: '1.0.0'
      })
    });

    const resB = await syncB.syncNow({ reason: 'manual', force: true });
    assert.equal(resB.ok, true);
    assert.ok(resB.pulled >= 2);
    assert.equal(storeB.getState().projects.length, 1);
    assert.equal(storeB.getState().projects[0].name, 'Oakridge Phase 2');
    assert.equal(storeB.getState().projects[0].points.length, 1);
    assert.equal(storeB.getState().messages.length, 1);
    assert.equal(clientB.getStatus().live, true);

    // Real-time live update: remote Firestore change arrives immediately on Device B without echo loop
    mock.resetSetDocCalls();
    mock.injectRemoteDoc(`workspaces/jsi-test-fleet/projects/${projA.id}`, {
      ...storeA.getState().projects[0],
      name: 'Oakridge Phase 2 (Staked)',
      updatedAt: Date.now() + 50_000
    });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(storeB.getState().projects[0].name, 'Oakridge Phase 2 (Staked)');
    assert.equal(mock.getSetDocCalls(), 0, 'Remote live update must not echo-push back to Firestore');

    // RequireAuth gating test
    const storeC = createStore(makeMemoryStorage());
    const clientC = createFirebaseClient({ sdkLoader: async () => mock.sdk });
    storeC.updateFirebaseConfig({ ...SAMPLE_CONFIG, requireAuth: true });
    syncC = createAutoSyncController({
      store: storeC,
      firebaseClient: clientC,
      pushDebounceMs: 25
    });
    const blocked = await syncC.syncNow({ reason: 'manual', force: true });
    assert.equal(blocked.skipped, true);

    await clientC.connect(storeC.getFirebaseConfig());
    await clientC.signInWithEmail('crew@jsi.com', 'pw1234');
    const allowed = await syncC.syncNow({ reason: 'manual', force: true });
    assert.equal(allowed.ok, true);
    assert.equal(storeC.getState().projects.length, 1);
  } finally {
    syncA?.destroy();
    syncB?.destroy();
    syncC?.destroy();
  }
});

test('firebase FCM: default VAPID key, token registration, foreground push, device list & disable flow', async () => {
  const keyBytes = Buffer.from(DEFAULT_FIREBASE_VAPID_KEY, 'base64url');
  assert.equal(keyBytes.length, 65);
  assert.equal(keyBytes[0], 0x04);

  const normDefault = normalizeFirebaseConfig(SAMPLE_CONFIG);
  assert.equal(normDefault.vapidKey, DEFAULT_FIREBASE_VAPID_KEY);
  assert.equal(isFcmConfigReady(normDefault), true);
  assert.equal(isFcmConfigReady({ apiKey: 'k', projectId: 'p' }), false);

  // Parsed vapidKey is preserved & never leaks in exports
  const parsed = parseFirebaseConfigInput(
    JSON.stringify({ ...SAMPLE_CONFIG, vapidKey: 'BTEST_VAPID' })
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.config.vapidKey, 'BTEST_VAPID');

  const store = createStore(makeMemoryStorage());
  const proj = store.addProject({ name: 'Push Test Job', jobNumber: '#2026-99', setActive: true });
  store.updateFirebaseConfig({ ...SAMPLE_CONFIG, fcmToken: 'secret_fcm_device_token' });
  assert.equal(JSON.stringify(store.exportProjectBundle(proj.id)).includes('secret_fcm_device_token'), false);
  assert.equal(JSON.stringify(store.exportSyncEnvelope()).includes('secret_fcm_device_token'), false);

  const mock = createMockFirebaseSdk();
  let permissionState = 'default';
  const mockNotif = {
    get permission() {
      return permissionState;
    },
    requestPermission: async () => {
      permissionState = 'granted';
      return permissionState;
    }
  };
  const mockSwReg = { scope: '/' };
  const mockSw = {
    getRegistration: async () => mockSwReg,
    register: async () => mockSwReg,
    ready: Promise.resolve(mockSwReg)
  };

  const client = createFirebaseClient({
    sdkLoader: async () => mock.sdk,
    notificationApi: mockNotif,
    serviceWorkerContainer: mockSw
  });

  await client.connect(SAMPLE_CONFIG);
  assert.equal(client.getStatus().fcmSupported, true);
  assert.equal(client.getStatus().vapidConfigured, true);

  const received = [];
  const unsubFg = client.onForegroundMessage((payload) => received.push(payload));

  const regRes = await client.enablePushNotifications({
    deviceInfo: { deviceId: 'dev_iphone_1', deviceLabel: 'Field iPhone', platform: 'ios' },
    userName: 'Alex'
  });
  assert.equal(regRes.token, 'fcm_tok_test_abc123');
  assert.equal(regRes.permission, 'granted');
  assert.equal(regRes.fullPath, 'workspaces/jsi-test-fleet/fcmTokens/dev_iphone_1');
  assert.equal(mock.getLastGetTokenOpts().vapidKey, DEFAULT_FIREBASE_VAPID_KEY);
  assert.equal(mock.getLastGetTokenOpts().serviceWorkerRegistration, mockSwReg);
  assert.equal(client.getStatus().fcmActive, true);

  const devices = await client.listFcmTokens();
  assert.equal(devices.length, 1);
  assert.equal(devices[0].deviceLabel, 'Field iPhone');
  assert.equal(devices[0].notifyMessages, true);

  mock.emitForegroundMessage({ notification: { title: 'Dispatch', body: 'Stake lot 4' } });
  assert.equal(received.length, 1);
  assert.equal(received[0].notification.title, 'Dispatch');

  await client.disablePushNotifications({ deviceInfo: { deviceId: 'dev_iphone_1' } });
  assert.equal(mock.getDeleteTokenCalls(), 1);
  assert.equal(client.getStatus().fcmActive, false);
  assert.equal((await client.listFcmTokens()).length, 0);
  unsubFg();

  // Denied permission surfaces clear error
  const deniedNotif = { permission: 'denied', requestPermission: async () => 'denied' };
  const clientDenied = createFirebaseClient({
    sdkLoader: async () => mock.sdk,
    notificationApi: deniedNotif,
    serviceWorkerContainer: mockSw
  });
  await clientDenied.connect(SAMPLE_CONFIG);
  await assert.rejects(
    () => clientDenied.enablePushNotifications(),
    /blocked in browser settings/i
  );

  // Missing messagingSenderId surfaces clear error
  const clientNoSender = createFirebaseClient({
    sdkLoader: async () => mock.sdk,
    notificationApi: mockNotif,
    serviceWorkerContainer: mockSw
  });
  await clientNoSender.connect({ apiKey: 'AIzaTest', projectId: 'no-sender-proj' });
  await assert.rejects(
    () => clientNoSender.enablePushNotifications(),
    /Messaging Sender ID/i
  );
});

test('autoSync + firebase: emits onNotification for remote messages & project updates after initial pull', async () => {
  const mock = createMockFirebaseSdk();
  const client = createFirebaseClient({ sdkLoader: async () => mock.sdk });
  const store = createStore(makeMemoryStorage());
  store.updateFirebaseConfig(SAMPLE_CONFIG);

  const ch = store.addChannel({ name: 'survey-alerts', topic: 'Field updates' });
  const proj = store.addProject({ name: 'Riverbend', jobNumber: '#2026-50', setActive: true });
  const notifications = [];

  const sync = createAutoSyncController({
    store,
    firebaseClient: client,
    pushDebounceMs: 25,
    onNotification: (n) => notifications.push(n),
    getDeviceInfoFn: () => ({
      deviceId: 'dev_office_1',
      deviceLabel: 'Office PC',
      platform: 'desktop',
      appId: 'com.johnstonssurveying.fieldops.desktop',
      version: '1.0.0'
    })
  });

  try {
    await sync.syncNow({ reason: 'manual', force: true });
    assert.equal(notifications.length, 0, 'Initial sync must not spam notifications');

    // Remote message from another device triggers alert
    mock.injectRemoteDoc('workspaces/jsi-test-fleet/messages/msg_remote_99', {
      id: 'msg_remote_99',
      channelId: ch.id,
      sender: 'Field Crew B',
      senderDeviceId: 'dev_field_2',
      text: 'Found concrete monument at NW corner',
      createdAt: Date.now()
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].kind, 'message');
    assert.match(notifications[0].body, /concrete monument/i);

    // Remote project update triggers sync alert
    mock.injectRemoteDoc(`workspaces/jsi-test-fleet/projects/${proj.id}`, {
      ...store.getState().projects[0],
      name: 'Riverbend (Topo Complete)',
      updatedAt: Date.now() + 20_000
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(notifications.length, 2);
    assert.equal(notifications[1].kind, 'sync');
    assert.match(notifications[1].body, /Riverbend \(Topo Complete\)/);

    // Respects notifyMessages: false
    store.updateFirebaseConfig({ notifyMessages: false });
    mock.injectRemoteDoc('workspaces/jsi-test-fleet/messages/msg_remote_100', {
      id: 'msg_remote_100',
      channelId: ch.id,
      sender: 'Field Crew B',
      senderDeviceId: 'dev_field_2',
      text: 'Muted message',
      createdAt: Date.now() + 100
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(notifications.length, 2);
  } finally {
    sync.destroy();
  }
});
