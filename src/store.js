import {
  generateCircleKeyMaterial,
  generateRandomId,
  scrubPresenceFields
} from './crypto.js';

export const STORAGE_KEY = 'closed_aim_state_v1';
export const TAB_IDENTITY_KEY = 'closed_aim_tab_identity_v1';

export function normalizeScreenName(name) {
  return String(name || '').trim().replace(/\s+/g, ' ');
}

export function screenNameKey(name) {
  return normalizeScreenName(name).toLowerCase();
}

export function makeDmThreadId(userA, userB) {
  const pair = [screenNameKey(userA), screenNameKey(userB)].sort();
  return `dm:${pair[0]}::${pair[1]}`;
}

export function makeRoomThreadId(roomName) {
  const slug = screenNameKey(roomName).replace(/^#/, '').replace(/[^a-z0-9_-]+/g, '-');
  return `room:${slug || 'lounge'}`;
}

export function createDefaultState() {
  const keyMat = generateCircleKeyMaterial();
  // Fixed well-known deterministic demo salt/secret ONLY for the local preview circle
  // so multiple tabs or fresh visits share the demo circle cleanly until the user creates their own.
  const demoCircleId = 'circle_nightowls_demo';
  const demoSaltB64 = 'TmlnaHRPwl9zRGVtb1NhbHQ';
  const demoSecretB64 = 'nightowls-closed-network-demo-passphrase-2026';

  const now = Date.now();
  const me = 'RetroAlex';

  const members = [
    { screenName: 'RetroAlex', group: 'Circle Members', note: 'You (This Station)' },
    { screenName: 'CipherKay', group: 'Circle Members', note: 'Security & Keys' },
    { screenName: 'MidnightSam', group: 'Circle Members', note: 'Late Shift' },
    { screenName: 'DesignMina', group: 'Work Bench', note: 'UI & Icons' },
    { screenName: 'QuietLeo', group: 'Work Bench', note: 'Archive Sync' }
  ];

  const rooms = [
    { id: makeRoomThreadId('NightOwls-Lounge'), name: '#NightOwls-Lounge', group: 'Closed Rooms', topic: 'Async closed-network chatroom' },
    { id: makeRoomThreadId('OneDrive-Drop'), name: '#OneDrive-Drop', group: 'Closed Rooms', topic: 'Sync notes & file drops' }
  ];

  const dmKay = makeDmThreadId(me, 'CipherKay');
  const dmSam = makeDmThreadId(me, 'MidnightSam');
  const loungeId = rooms[0].id;

  const messages = [
    {
      id: 'msg_seed_1',
      circleId: demoCircleId,
      threadId: dmKay,
      sender: 'CipherKay',
      recipient: me,
      text: 'Welcome to ClosedAIM! :-) Notice there are zero green dots, no "Online/Offline" folders, and no typing indicators anywhere.',
      style: { font: 'Tahoma', size: '12px', color: '#000080', bgColor: '#ffffff', bold: false, italic: false, underline: false },
      createdAt: now - 1000 * 60 * 18,
      lamport: 1
    },
    {
      id: 'msg_seed_2',
      circleId: demoCircleId,
      threadId: dmKay,
      sender: me,
      recipient: 'CipherKay',
      text: 'Love it! Every IM is AES-256-GCM encrypted for our closed circle and waits cleanly until synced — even across Microsoft OneDrive.',
      style: { font: 'Tahoma', size: '12px', color: '#000000', bgColor: '#ffffff', bold: false, italic: false, underline: false },
      createdAt: now - 1000 * 60 * 14,
      lamport: 2
    },
    {
      id: 'msg_seed_3',
      circleId: demoCircleId,
      threadId: dmKay,
      sender: 'CipherKay',
      recipient: me,
      text: 'Tip: Open a second browser tab, click "My AIM -> Switch Identity", pick CipherKay, and IM yourself with zero presence leaks! ;-) Or click OneDrive Sync to connect your Microsoft OneDrive.',
      style: { font: 'Tahoma', size: '12px', color: '#800000', bgColor: '#ffffff', bold: false, italic: false, underline: false },
      createdAt: now - 1000 * 60 * 9,
      lamport: 3
    },
    {
      id: 'msg_seed_4',
      circleId: demoCircleId,
      threadId: dmSam,
      sender: 'MidnightSam',
      recipient: me,
      text: 'Left the weekly notes in the circle packet. Catch you whenever you sync next! <3',
      style: { font: 'Comic Sans MS', size: '12px', color: '#006400', bgColor: '#ffffff', bold: false, italic: false, underline: false },
      createdAt: now - 1000 * 60 * 42,
      lamport: 1
    },
    {
      id: 'msg_seed_5',
      circleId: demoCircleId,
      threadId: loungeId,
      sender: 'DesignMina',
      recipient: '#NightOwls-Lounge',
      text: 'Anyone else miss classic 1999 Buddy Lists without being watched "Online" 24/7? B-)',
      style: { font: 'Tahoma', size: '12px', color: '#4b0082', bgColor: '#ffffff', bold: false, italic: false, underline: false },
      createdAt: now - 1000 * 60 * 30,
      lamport: 1
    }
  ];

  return {
    version: 1,
    activeCircleId: demoCircleId,
    preferences: {
      soundEnabled: true,
      theme: 'teal',
      showTimestamps: true,
      autoSyncSeconds: 0
    },
    onedrive: {
      clientId: '',
      tenant: 'common',
      mode: 'approot', // 'approot' | 'shared'
      sharedFolderPath: '/ClosedAIM-Shared',
      appFileName: 'closed-aim-vault.json',
      accountName: '',
      accountEmail: '',
      lastSyncAt: null,
      lastSyncStatus: 'Not connected',
      processedPackets: []
    },
    circles: {
      [demoCircleId]: {
        circleId: demoCircleId,
        name: 'NightOwls Closed Circle',
        saltB64: demoSaltB64,
        secretB64: demoSecretB64,
        myScreenName: me,
        groups: ['Circle Members', 'Work Bench', 'Closed Rooms'],
        members,
        rooms,
        messages,
        unreadByThread: {
          [dmSam]: 1
        },
        lamport: 5,
        relayUrl: '',
        updatedAt: now
      }
    },
    // Keep a spare generated material reference helper unused cleanly
    _generatedSeedRef: keyMat.circleId
  };
}

export function mergeMembers(localMembers = [], incomingMembers = []) {
  const byKey = new Map();
  for (const m of localMembers) {
    const clean = scrubPresenceFields(m);
    const key = screenNameKey(clean.screenName);
    if (!key) continue;
    byKey.set(key, {
      screenName: normalizeScreenName(clean.screenName),
      group: clean.group || 'Circle Members',
      note: clean.note || ''
    });
  }
  for (const m of incomingMembers) {
    const clean = scrubPresenceFields(m);
    const key = screenNameKey(clean.screenName);
    if (!key) continue;
    if (!byKey.has(key)) {
      byKey.set(key, {
        screenName: normalizeScreenName(clean.screenName),
        group: clean.group || 'Circle Members',
        note: clean.note || ''
      });
    } else {
      const existing = byKey.get(key);
      if (!existing.note && clean.note) {
        existing.note = clean.note;
      }
    }
  }
  return Array.from(byKey.values());
}

export function mergeRooms(localRooms = [], incomingRooms = []) {
  const byId = new Map();
  for (const r of [...localRooms, ...incomingRooms]) {
    if (!r || !r.id) continue;
    if (!byId.has(r.id)) {
      byId.set(r.id, {
        id: r.id,
        name: r.name || r.id,
        group: r.group || 'Closed Rooms',
        topic: r.topic || ''
      });
    }
  }
  return Array.from(byId.values());
}

export function mergeMessages(localMessages = [], incomingMessages = []) {
  const byId = new Map();
  for (const msg of localMessages) {
    if (!msg || !msg.id) continue;
    byId.set(msg.id, scrubPresenceFields(msg));
  }
  const newlyAdded = [];
  for (const msg of incomingMessages) {
    if (!msg || !msg.id) continue;
    if (!byId.has(msg.id)) {
      const clean = scrubPresenceFields(msg);
      byId.set(clean.id, clean);
      newlyAdded.push(clean);
    }
  }
  const merged = Array.from(byId.values()).sort((a, b) => {
    if ((a.createdAt || 0) !== (b.createdAt || 0)) {
      return (a.createdAt || 0) - (b.createdAt || 0);
    }
    if ((a.lamport || 0) !== (b.lamport || 0)) {
      return (a.lamport || 0) - (b.lamport || 0);
    }
    return String(a.id).localeCompare(String(b.id));
  });
  return { merged, newlyAdded };
}

export function mergeCircleSnapshot(localCircle, incomingSnapshot, currentScreenName) {
  const safeIncoming = scrubPresenceFields(incomingSnapshot || {});
  const groupsSet = new Set([
    ...(localCircle.groups || ['Circle Members', 'Closed Rooms']),
    ...(safeIncoming.groups || [])
  ]);

  const members = mergeMembers(localCircle.members, safeIncoming.members || []);
  const rooms = mergeRooms(localCircle.rooms, safeIncoming.rooms || []);
  const { merged: messages, newlyAdded } = mergeMessages(
    localCircle.messages,
    safeIncoming.messages || []
  );

  let maxLamport = localCircle.lamport || 0;
  for (const m of messages) {
    if ((m.lamport || 0) > maxLamport) {
      maxLamport = m.lamport;
    }
  }

  const unreadByThread = { ...(localCircle.unreadByThread || {}) };
  const myKey = screenNameKey(currentScreenName || localCircle.myScreenName);
  for (const msg of newlyAdded) {
    if (screenNameKey(msg.sender) !== myKey) {
      unreadByThread[msg.threadId] = (unreadByThread[msg.threadId] || 0) + 1;
    }
  }

  return {
    circle: {
      ...localCircle,
      name: localCircle.name || safeIncoming.name || 'Closed Circle',
      groups: Array.from(groupsSet),
      members,
      rooms,
      messages,
      unreadByThread,
      lamport: maxLamport,
      updatedAt: Date.now()
    },
    newlyAdded
  };
}

export function createStore(storageAdapter = null, sessionAdapter = null) {
  const storage =
    storageAdapter ||
    (typeof globalThis.localStorage !== 'undefined'
      ? globalThis.localStorage
      : createMemoryStorage());

  const session =
    sessionAdapter ||
    (typeof globalThis.sessionStorage !== 'undefined'
      ? globalThis.sessionStorage
      : createMemoryStorage());

  let state = loadState();
  const listeners = new Set();

  function loadState() {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.circles && parsed.activeCircleId) {
          return scrubPresenceFields(parsed);
        }
      }
    } catch {
      // Fallback to fresh default state if storage is malformed
    }
    const fresh = createDefaultState();
    saveRaw(fresh);
    return fresh;
  }

  function saveRaw(nextState) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(scrubPresenceFields(nextState)));
    } catch {
      // Ignore quota errors cleanly
    }
  }

  function notify() {
    for (const fn of listeners) {
      fn(state);
    }
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function getState() {
    return state;
  }

  function getActiveCircle() {
    return state.circles[state.activeCircleId] || Object.values(state.circles)[0];
  }

  function getMyScreenName(circleId = state.activeCircleId) {
    try {
      const tabOverride = session.getItem(`${TAB_IDENTITY_KEY}:${circleId}`);
      if (tabOverride && tabOverride.trim()) {
        return normalizeScreenName(tabOverride);
      }
    } catch {
      // Ignore sessionStorage failures
    }
    const circle = state.circles[circleId];
    return circle ? circle.myScreenName : 'RetroUser';
  }

  function setTabScreenName(screenName, circleId = state.activeCircleId, persistDefault = false) {
    const clean = normalizeScreenName(screenName);
    if (!clean) return;
    try {
      session.setItem(`${TAB_IDENTITY_KEY}:${circleId}`, clean);
    } catch {
      // ignore
    }
    const circle = state.circles[circleId];
    if (circle) {
      const hasMember = circle.members.some((m) => screenNameKey(m.screenName) === screenNameKey(clean));
      if (!hasMember) {
        circle.members = [...circle.members, { screenName: clean, group: 'Circle Members', note: 'Member' }];
      }
      if (persistDefault) {
        circle.myScreenName = clean;
      }
      circle.updatedAt = Date.now();
      saveRaw(state);
      notify();
    }
  }

  function updatePreferences(patch) {
    state.preferences = { ...state.preferences, ...patch };
    saveRaw(state);
    notify();
  }

  function updateOneDriveConfig(patch) {
    state.onedrive = { ...state.onedrive, ...patch };
    saveRaw(state);
    notify();
  }

  function addMessage(circleId, msgInput) {
    const circle = state.circles[circleId];
    if (!circle) throw new Error('Unknown closed circle');
    const nextLamport = (circle.lamport || 0) + 1;
    const msg = scrubPresenceFields({
      id: msgInput.id || generateRandomId('msg'),
      circleId,
      threadId: msgInput.threadId,
      sender: normalizeScreenName(msgInput.sender || getMyScreenName(circleId)),
      recipient: normalizeScreenName(msgInput.recipient),
      text: String(msgInput.text || ''),
      style: {
        font: msgInput.style?.font || 'Tahoma',
        size: msgInput.style?.size || '12px',
        color: msgInput.style?.color || '#000000',
        bgColor: msgInput.style?.bgColor || '#ffffff',
        bold: Boolean(msgInput.style?.bold),
        italic: Boolean(msgInput.style?.italic),
        underline: Boolean(msgInput.style?.underline)
      },
      createdAt: msgInput.createdAt || Date.now(),
      lamport: nextLamport
    });
    const { merged } = mergeMessages(circle.messages, [msg]);
    circle.messages = merged;
    circle.lamport = nextLamport;
    circle.updatedAt = Date.now();
    saveRaw(state);
    notify();
    return msg;
  }

  function markThreadRead(circleId, threadId) {
    const circle = state.circles[circleId];
    if (!circle || !circle.unreadByThread) return;
    if (circle.unreadByThread[threadId]) {
      delete circle.unreadByThread[threadId];
      saveRaw(state);
      notify();
    }
  }

  function addBuddy(circleId, { screenName, group = 'Circle Members', note = '' }) {
    const circle = state.circles[circleId];
    if (!circle) return;
    const cleanName = normalizeScreenName(screenName);
    if (!cleanName) throw new Error('Screen name is required');
    if (!circle.groups.includes(group)) {
      circle.groups = [...circle.groups, group];
    }
    const existingIdx = circle.members.findIndex(
      (m) => screenNameKey(m.screenName) === screenNameKey(cleanName)
    );
    if (existingIdx >= 0) {
      circle.members[existingIdx] = { ...circle.members[existingIdx], group, note };
    } else {
      circle.members = [...circle.members, { screenName: cleanName, group, note }];
    }
    circle.updatedAt = Date.now();
    saveRaw(state);
    notify();
  }

  function removeBuddy(circleId, screenName) {
    const circle = state.circles[circleId];
    if (!circle) return;
    const key = screenNameKey(screenName);
    circle.members = circle.members.filter((m) => screenNameKey(m.screenName) !== key);
    circle.updatedAt = Date.now();
    saveRaw(state);
    notify();
  }

  function addRoom(circleId, { name, topic = '' }) {
    const circle = state.circles[circleId];
    if (!circle) return null;
    const cleanName = name.startsWith('#') ? normalizeScreenName(name) : `#${normalizeScreenName(name)}`;
    const room = {
      id: makeRoomThreadId(cleanName),
      name: cleanName,
      group: 'Closed Rooms',
      topic: topic.trim()
    };
    if (!circle.groups.includes('Closed Rooms')) {
      circle.groups = [...circle.groups, 'Closed Rooms'];
    }
    if (!circle.rooms.some((r) => r.id === room.id)) {
      circle.rooms = [...circle.rooms, room];
    }
    circle.updatedAt = Date.now();
    saveRaw(state);
    notify();
    return room;
  }

  function createCircle({ name, myScreenName, passphrase = '', relayUrl = '' }) {
    const keyMat = generateCircleKeyMaterial();
    const circleId = keyMat.circleId;
    const cleanUser = normalizeScreenName(myScreenName) || 'RetroUser';
    const circle = {
      circleId,
      name: normalizeScreenName(name) || 'Private Closed Circle',
      saltB64: keyMat.saltB64,
      secretB64: passphrase.trim() ? passphrase.trim() : keyMat.secretB64,
      myScreenName: cleanUser,
      groups: ['Circle Members', 'Closed Rooms'],
      members: [{ screenName: cleanUser, group: 'Circle Members', note: 'Founder' }],
      rooms: [
        {
          id: makeRoomThreadId('General'),
          name: '#General',
          group: 'Closed Rooms',
          topic: 'Closed circle room (presence hidden)'
        }
      ],
      messages: [],
      unreadByThread: {},
      lamport: 0,
      relayUrl: relayUrl.trim(),
      updatedAt: Date.now()
    };
    state.circles[circleId] = circle;
    state.activeCircleId = circleId;
    saveRaw(state);
    notify();
    return circle;
  }

  function joinOrImportCircle(bundle, myScreenName) {
    const cleanUser = normalizeScreenName(myScreenName) || 'NewMember';
    const existing = state.circles[bundle.circleId];
    const baseCircle = existing || {
      circleId: bundle.circleId,
      name: bundle.name || 'Imported Closed Circle',
      saltB64: bundle.saltB64,
      secretB64: bundle.secretB64,
      myScreenName: cleanUser,
      groups: bundle.groups?.length ? bundle.groups : ['Circle Members', 'Closed Rooms'],
      members: bundle.members || [],
      rooms: bundle.rooms || [],
      messages: [],
      unreadByThread: {},
      lamport: 0,
      relayUrl: bundle.relayUrl || '',
      updatedAt: Date.now()
    };
    baseCircle.members = mergeMembers(baseCircle.members, [
      ...(bundle.members || []),
      { screenName: cleanUser, group: 'Circle Members', note: 'Joined' }
    ]);
    baseCircle.myScreenName = cleanUser;
    if (bundle.relayUrl && !baseCircle.relayUrl) {
      baseCircle.relayUrl = bundle.relayUrl;
    }
    state.circles[baseCircle.circleId] = baseCircle;
    state.activeCircleId = baseCircle.circleId;
    try {
      session.setItem(`${TAB_IDENTITY_KEY}:${baseCircle.circleId}`, cleanUser);
    } catch {
      // ignore
    }
    saveRaw(state);
    notify();
    return baseCircle;
  }

  function switchCircle(circleId) {
    if (state.circles[circleId]) {
      state.activeCircleId = circleId;
      saveRaw(state);
      notify();
    }
  }

  function updateCircleRelay(circleId, relayUrl) {
    const circle = state.circles[circleId];
    if (!circle) return;
    circle.relayUrl = String(relayUrl || '').trim();
    circle.updatedAt = Date.now();
    saveRaw(state);
    notify();
  }

  function mergeRemoteData(circleId, incomingSnapshot, activeOpenThreadIds = []) {
    const circle = state.circles[circleId];
    if (!circle) return { newlyAdded: [] };
    const me = getMyScreenName(circleId);
    const { circle: mergedCircle, newlyAdded } = mergeCircleSnapshot(circle, incomingSnapshot, me);
    // Do not increment unread for threads currently open & focused by the user
    for (const tid of activeOpenThreadIds) {
      if (mergedCircle.unreadByThread[tid]) {
        delete mergedCircle.unreadByThread[tid];
      }
    }
    state.circles[circleId] = mergedCircle;
    saveRaw(state);
    notify();
    return { newlyAdded };
  }

  function reloadFromStorage() {
    state = loadState();
    notify();
    return state;
  }

  function exportCircleSnapshot(circleId = state.activeCircleId) {
    const circle = state.circles[circleId];
    if (!circle) return null;
    return scrubPresenceFields({
      v: 1,
      circleId: circle.circleId,
      name: circle.name,
      groups: circle.groups,
      members: circle.members,
      rooms: circle.rooms,
      messages: circle.messages,
      lamport: circle.lamport,
      exportedAt: Date.now()
    });
  }

  return {
    subscribe,
    getState,
    getActiveCircle,
    getMyScreenName,
    setTabScreenName,
    updatePreferences,
    updateOneDriveConfig,
    addMessage,
    markThreadRead,
    addBuddy,
    removeBuddy,
    addRoom,
    createCircle,
    joinOrImportCircle,
    switchCircle,
    updateCircleRelay,
    mergeRemoteData,
    reloadFromStorage,
    exportCircleSnapshot
  };
}

export function createMemoryStorage() {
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
