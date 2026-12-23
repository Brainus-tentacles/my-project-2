/**
 * Persistent state store for FieldOps Surveying Dashboard.
 * Supports localStorage persistence, injectable storage for unit tests,
 * and live multi-tab Messenger sync via BroadcastChannel.
 */

import { normalizeFirebaseConfig } from './firebase.js';
import { normalizeSupabaseConfig } from './supabaseStorage.js';

export const STORAGE_KEY = 'fieldops_dashboard_v2';
const MESSENGER_CHANNEL = 'fieldops_messenger_v1';

export const NOTE_CATEGORIES = ['Control', 'Boundary', 'Topo', 'Utility', 'General'];
export const PROJECT_STATUSES = ['Active', 'Review', 'Completed', 'On Hold'];
export const POINT_LAYERS = ['Control', 'Boundary', 'Road', 'Utility', 'Topo'];
export const POINT_LAYER_COLORS = {
  Control: '#DC2626',
  Boundary: '#4E3BC9',
  Road: '#374151',
  Utility: '#0D9488',
  Topo: '#D97706'
};
export const POINT_LAYER_PALETTE = [
  '#4E3BC9',
  '#DC2626',
  '#0D9488',
  '#D97706',
  '#2563EB',
  '#16A34A',
  '#EA580C',
  '#7C3AED',
  '#DB2777',
  '#0891B2',
  '#65A30D',
  '#374151'
];

export function getPointLayerColor(layerName = 'Topo', projectPointLayers = []) {
  const clean = String(layerName || 'Topo').trim() || 'Topo';
  if (Array.isArray(projectPointLayers)) {
    const match = projectPointLayers.find((l) => l && l.name === clean && l.color);
    if (match) return match.color;
  }
  if (POINT_LAYER_COLORS[clean]) return POINT_LAYER_COLORS[clean];
  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = ((hash << 5) - hash + clean.charCodeAt(i)) | 0;
  }
  return POINT_LAYER_PALETTE[Math.abs(hash) % POINT_LAYER_PALETTE.length];
}

export function isPointLayerVisible(project, layerName = 'Topo') {
  const clean = String(layerName || 'Topo').trim() || 'Topo';
  const list = project?.pointLayers;
  if (!Array.isArray(list) || list.length === 0) return true;
  const found = list.find((l) => l && l.name === clean);
  return found ? found.visible !== false : true;
}

function normalizePointLayersList(rawLayers = [], points = []) {
  const map = new Map();
  if (Array.isArray(rawLayers)) {
    for (const raw of rawLayers) {
      const name = String(raw?.name || '').trim();
      if (!name || map.has(name)) continue;
      map.set(name, {
        name,
        color: String(raw.color || '').trim() || getPointLayerColor(name),
        visible: raw.visible !== false
      });
    }
  }
  if (Array.isArray(points)) {
    for (const p of points) {
      const name = String(p?.layer || 'Topo').trim() || 'Topo';
      if (!map.has(name)) {
        map.set(name, {
          name,
          color: getPointLayerColor(name),
          visible: true
        });
      }
    }
  }
  return Array.from(map.values());
}
export const LEARNED_CODE_CATEGORIES = [
  'road',
  'sidewalk',
  'building',
  'boundary',
  'fence',
  'utility',
  'drainage',
  'point-only',
  'generic'
];
export const CREW_IDENTITIES = [];

function normalizeLearnedCodeEntry(raw = {}, fallbackCode = '') {
  const code = String(raw.code || fallbackCode || '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!code) return null;
  const categoryId = LEARNED_CODE_CATEGORIES.includes(raw.categoryId) ? raw.categoryId : 'generic';
  const layer = String(raw.layer || '').trim();
  const label = String(raw.label || '').trim().slice(0, 120);
  const closed = raw.closed === true ? true : raw.closed === false ? false : null;
  const splitParallel = raw.splitParallel === true ? true : raw.splitParallel === false ? false : null;
  const examples = Array.isArray(raw.examples)
    ? Array.from(new Set(raw.examples.map((e) => String(e || '').trim()).filter(Boolean))).slice(0, 5)
    : [];
  const now = Date.now();
  const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : now;
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : createdAt;
  const source = raw.source === 'sync' || raw.source === 'manual' ? raw.source : 'review';
  return { code, categoryId, label, layer, closed, splitParallel, examples, source, createdAt, updatedAt };
}

function mergeLearnedCodesState(existing) {
  const out = {};
  if (!existing || typeof existing !== 'object') return out;
  const entries = Array.isArray(existing) ? existing : Object.entries(existing).map(([k, v]) => ({ ...(v || {}), code: v?.code || k }));
  for (const raw of entries) {
    const norm = normalizeLearnedCodeEntry(raw);
    if (norm) out[norm.code] = norm;
  }
  return out;
}

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultFieldBook(project = {}) {
  const today = new Date().toISOString().slice(0, 10);
  const jobClean = String(project.jobNumber || '').replace(/^#/, '');
  return {
    template: 'magnet',
    header: {
      jobFile: jobClean ? `${jobClean}.MJF` : '',
      date: today,
      site: project.location || '',
      ref: '',
      crewInst: '',
      crewRod: '',
      tabletDc: '',
      weather: '',
      instRover: '',
      coordSys: project.datum || 'NAD83 / State Plane',
      geoid: 'GEOID18',
      units: 'US SURVEY FT',
      codeLib: '',
      activeLayerPrefix: '',
      setupSummary: ''
    },
    setup: {
      mode: 'RTK FIXED',
      baseNetwork: '',
      occupyPt: '',
      hi: '',
      bsPts: '',
      hr: '',
      checkShotPt: '',
      deltaN: '',
      deltaE: '',
      deltaZ: '',
      status: 'OK',
      closureCheck: 'OK',
      levelRows: [
        { id: makeId('lvl'), pt: '', bs: '', hi: '', fs: '', elev: '', desc: '' },
        { id: makeId('lvl'), pt: '', bs: '', hi: '', fs: '', elev: '', desc: '' },
        { id: makeId('lvl'), pt: '', bs: '', hi: '', fs: '', elev: '', desc: '' }
      ],
      sketchNote: ''
    },
    boundary: {
      monuments: [
        {
          id: makeId('mon'),
          pt: '',
          action: 'FND',
          sizeType: '',
          cap: '',
          gradeAmt: '',
          gradeDir: 'ABOVE',
          tie1Dist: '',
          tie1To: '',
          tie2Dist: '',
          tie2To: '',
          bearingDiff: '',
          notFoundAction: '',
          note: ''
        }
      ],
      generalNote: ''
    },
    lineworkNotes: {
      quickCodes: 'EOP1, EOP2, FL1, BOC1, FNC1',
      controlFlags: { start: false, end: false, arc: false, close: false },
      rangeEntries: [
        { id: makeId('rng'), pts: '', code: '', strNum: '', every: '', pcPt: '' }
      ],
      manualEntries: [
        { id: makeId('man'), pt: '', hr: '', code: '', offset: '', rodHeldOn: '', desc: '' }
      ],
      overrides: [
        { id: makeId('ovr'), fromPt: '', toPt: '', reason: '' }
      ],
      photos: [
        { id: makeId('pho'), imgId: '', description: '' }
      ]
    },
    staking: {
      mode: 'LINE',
      designFile: '',
      task: '',
      staFrom: '',
      staTo: '',
      entries: [
        {
          id: makeId('stk'),
          sta: '',
          side: 'LT',
          setType: 'HUB + TACK',
          offsetFt: '',
          offsetFrom: '',
          cutFill: 'CUT',
          cutFillAmt: '',
          toRef: 'FG',
          exceptionNote: '',
          notifyWho: 'PM',
          notifyBefore: ''
        }
      ]
    },
    signOff: {
      exportedDwg: false,
      exportedDxf: false,
      exportedPnezd: false,
      linework3dVerified: 'N',
      backedUp: 'N',
      signedBy: '',
      date: today,
      time: ''
    },
    sketch: {
      unit: 'ft',
      gridSpacing: 20,
      unitsPerCell: 2,
      snapToGrid: true,
      orthoMode: false,
      showNorthArrow: true,
      showDimensions: true,
      showArea: true,
      showGrid: true,
      vertices: [],
      walls: [],
      markers: [],
      caption: ''
    }
  };
}

function mergeFieldBook(existing, project) {
  const def = createDefaultFieldBook(project);
  if (!existing || typeof existing !== 'object') return def;
  return {
    template: existing.template === 'standard' ? 'standard' : 'magnet',
    header: { ...def.header, ...(existing.header || {}) },
    setup: {
      ...def.setup,
      ...(existing.setup || {}),
      levelRows: Array.isArray(existing.setup?.levelRows) ? existing.setup.levelRows : def.setup.levelRows
    },
    boundary: {
      ...def.boundary,
      ...(existing.boundary || {}),
      monuments: Array.isArray(existing.boundary?.monuments) ? existing.boundary.monuments : def.boundary.monuments
    },
    lineworkNotes: {
      ...def.lineworkNotes,
      ...(existing.lineworkNotes || {}),
      controlFlags: { ...def.lineworkNotes.controlFlags, ...(existing.lineworkNotes?.controlFlags || {}) },
      rangeEntries: Array.isArray(existing.lineworkNotes?.rangeEntries) ? existing.lineworkNotes.rangeEntries : def.lineworkNotes.rangeEntries,
      manualEntries: Array.isArray(existing.lineworkNotes?.manualEntries) ? existing.lineworkNotes.manualEntries : def.lineworkNotes.manualEntries,
      overrides: Array.isArray(existing.lineworkNotes?.overrides) ? existing.lineworkNotes.overrides : def.lineworkNotes.overrides,
      photos: Array.isArray(existing.lineworkNotes?.photos) ? existing.lineworkNotes.photos : def.lineworkNotes.photos
    },
    staking: {
      ...def.staking,
      ...(existing.staking || {}),
      entries: Array.isArray(existing.staking?.entries) ? existing.staking.entries : def.staking.entries
    },
    signOff: { ...def.signOff, ...(existing.signOff || {}) },
    sketch: {
      ...def.sketch,
      ...(existing.sketch || {}),
      vertices: Array.isArray(existing.sketch?.vertices) ? existing.sketch.vertices : [],
      walls: Array.isArray(existing.sketch?.walls) ? existing.sketch.walls : [],
      markers: Array.isArray(existing.sketch?.markers) ? existing.sketch.markers : []
    }
  };
}

function createDefaultDitfaState() {
  return {
    mode: 'helper',
    workspaceUrl: '',
    gatewayUrl: '',
    apiKey: '',
    model: '',
    freeModelsOnly: false,
    includeAllModels: false,
    systemPromptMode: 'none',
    customSystemPrompt: '',
    temperature: '',
    maxTokens: '',
    maxHistoryMessages: 0,
    includeProjectContext: true,
    chatsByProject: {},
    helperChatsByProject: {}
  };
}

function mergeDitfaState(existing) {
  const def = createDefaultDitfaState();
  if (!existing || typeof existing !== 'object') return def;
  const promptMode =
    existing.systemPromptMode === 'survey' || existing.systemPromptMode === 'custom'
      ? existing.systemPromptMode
      : 'none';
  const mode =
    existing.mode === 'assistant' || existing.mode === 'workspace' || existing.mode === 'helper'
      ? existing.mode
      : 'helper';
  return {
    mode,
    workspaceUrl: typeof existing.workspaceUrl === 'string' && existing.workspaceUrl.trim()
      ? existing.workspaceUrl.trim()
      : def.workspaceUrl,
    gatewayUrl: typeof existing.gatewayUrl === 'string' && existing.gatewayUrl.trim()
      ? existing.gatewayUrl.trim()
      : def.gatewayUrl,
    apiKey: typeof existing.apiKey === 'string' ? existing.apiKey : '',
    model: typeof existing.model === 'string' ? existing.model : '',
    freeModelsOnly: Boolean(existing.freeModelsOnly),
    includeAllModels: Boolean(existing.includeAllModels),
    systemPromptMode: promptMode,
    customSystemPrompt: typeof existing.customSystemPrompt === 'string' ? existing.customSystemPrompt : '',
    temperature:
      existing.temperature === '' || existing.temperature === null || existing.temperature === undefined
        ? ''
        : String(existing.temperature),
    maxTokens:
      existing.maxTokens === '' || existing.maxTokens === null || existing.maxTokens === undefined
        ? ''
        : String(existing.maxTokens),
    maxHistoryMessages:
      Number.isFinite(Number(existing.maxHistoryMessages)) && Number(existing.maxHistoryMessages) >= 0
        ? Math.floor(Number(existing.maxHistoryMessages))
        : 0,
    includeProjectContext: existing.includeProjectContext !== false,
    chatsByProject:
      existing.chatsByProject && typeof existing.chatsByProject === 'object' && !Array.isArray(existing.chatsByProject)
        ? existing.chatsByProject
        : {},
    helperChatsByProject:
      existing.helperChatsByProject && typeof existing.helperChatsByProject === 'object' && !Array.isArray(existing.helperChatsByProject)
        ? existing.helperChatsByProject
        : {}
  };
}

function createDefaultOneDriveState() {
  return {
    clientId: '',
    tenant: 'common',
    mode: 'folder',
    folderPath: '/JSI-FieldOps',
    accountName: '',
    accountEmail: '',
    syncEndpointUrl: '',
    autoSyncEnabled: true,
    autoSyncIntervalSec: 60,
    lastSyncAt: null,
    lastSyncStatus: '',
    lastSyncDirection: ''
  };
}

function mergeOneDriveState(existing) {
  const def = createDefaultOneDriveState();
  if (!existing || typeof existing !== 'object') return def;
  const intervalRaw = Number(existing.autoSyncIntervalSec);
  const autoSyncIntervalSec = [30, 60, 180, 300].includes(intervalRaw) ? intervalRaw : def.autoSyncIntervalSec;
  return {
    clientId: typeof existing.clientId === 'string' ? existing.clientId.trim() : '',
    tenant: typeof existing.tenant === 'string' && existing.tenant.trim() ? existing.tenant.trim() : 'common',
    mode: existing.mode === 'approot' ? 'approot' : 'folder',
    folderPath: typeof existing.folderPath === 'string' && existing.folderPath.trim()
      ? existing.folderPath.trim()
      : def.folderPath,
    accountName: typeof existing.accountName === 'string' ? existing.accountName : '',
    accountEmail: typeof existing.accountEmail === 'string' ? existing.accountEmail : '',
    syncEndpointUrl: typeof existing.syncEndpointUrl === 'string' ? existing.syncEndpointUrl.trim() : '',
    autoSyncEnabled: existing.autoSyncEnabled !== false,
    autoSyncIntervalSec,
    lastSyncAt: Number.isFinite(Number(existing.lastSyncAt)) ? Number(existing.lastSyncAt) : null,
    lastSyncStatus: typeof existing.lastSyncStatus === 'string' ? existing.lastSyncStatus : '',
    lastSyncDirection: typeof existing.lastSyncDirection === 'string' ? existing.lastSyncDirection : ''
  };
}

function createDefaultFirebaseState() {
  return normalizeFirebaseConfig({});
}

function mergeFirebaseState(existing) {
  return normalizeFirebaseConfig(existing || {});
}

function createDefaultSupabaseState() {
  return normalizeSupabaseConfig({});
}

function mergeSupabaseState(existing) {
  return normalizeSupabaseConfig(existing || {});
}

function createMemoryStorage() {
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

export function createSeedState() {
  return {
    version: 2,
    activeProjectId: null,
    activeChannelId: null,
    senderIdentity: '',
    senderRole: '',
    senderAvatar: '',
    crewMembers: [],
    ditfa: createDefaultDitfaState(),
    onedrive: createDefaultOneDriveState(),
    firebase: createDefaultFirebaseState(),
    supabase: createDefaultSupabaseState(),
    learnedCodes: {},
    syncedDevices: [],
    projects: [],
    channels: [],
    messages: []
  };
}

export function createStore(storageAdapter = null) {
  const storage =
    storageAdapter ||
    (typeof globalThis.localStorage !== 'undefined'
      ? globalThis.localStorage
      : createMemoryStorage());

  let state = loadState();
  const listeners = new Set();
  let bc = null;

  if (!storageAdapter && typeof globalThis.BroadcastChannel !== 'undefined') {
    try {
      bc = new globalThis.BroadcastChannel(MESSENGER_CHANNEL);
      bc.onmessage = (ev) => {
        const msg = ev?.data;
        if (!msg || msg.type !== 'NEW_MESSAGE' || !msg.message) return;
        if (state.messages.some((m) => m.id === msg.message.id)) return;
        state.messages = [...state.messages, msg.message];
        if (msg.channelId !== state.activeChannelId) {
          state.channels = state.channels.map((ch) =>
            ch.id === msg.channelId ? { ...ch, unread: (ch.unread || 0) + 1 } : ch
          );
        }
        save();
        notify();
      };
    } catch {
      bc = null;
    }
  }

  function loadState() {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.projects)) {
          parsed.projects = parsed.projects.map((p) => ({
            ...p,
            points: Array.isArray(p.points) ? p.points : [],
            pointLayers: normalizePointLayersList(p.pointLayers, p.points),
            linework: Array.isArray(p.linework) ? p.linework : [],
            notes: Array.isArray(p.notes) ? p.notes : [],
            cadLayers: Array.isArray(p.cadLayers) ? p.cadLayers : [],
            cadEntities: Array.isArray(p.cadEntities) ? p.cadEntities : [],
            cadOverlays: Array.isArray(p.cadOverlays) ? p.cadOverlays : [],
            fieldBook: mergeFieldBook(p.fieldBook, p)
          }));
          parsed.crewMembers = Array.isArray(parsed.crewMembers) ? parsed.crewMembers : [];
          parsed.senderRole = parsed.senderRole === 'field' || parsed.senderRole === 'cad' ? parsed.senderRole : '';
          parsed.senderAvatar = typeof parsed.senderAvatar === 'string' ? parsed.senderAvatar : '';
          parsed.channels = Array.isArray(parsed.channels) ? parsed.channels : [];
          parsed.messages = Array.isArray(parsed.messages) ? parsed.messages : [];
          parsed.ditfa = mergeDitfaState(parsed.ditfa);
          parsed.onedrive = mergeOneDriveState(parsed.onedrive);
          parsed.firebase = mergeFirebaseState(parsed.firebase);
          parsed.supabase = mergeSupabaseState(parsed.supabase);
          parsed.learnedCodes = mergeLearnedCodesState(parsed.learnedCodes);
          parsed.syncedDevices = Array.isArray(parsed.syncedDevices) ? parsed.syncedDevices : [];
          return parsed;
        }
      }
    } catch {
      // Fallback to seed state if corrupted
    }
    const seed = createSeedState();
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(seed));
    } catch {
      // Ignore quota errors
    }
    return seed;
  }

  let pendingSaveTimer = null;
  let pendingIdleId = null;
  let saveDirty = false;
  let lastQuotaErrorAt = 0;
  let lastSavedSize = 0;
  let batchDepth = 0;
  let batchNeedsNotify = false;
  let batchNeedsSave = false;
  let cachedPointLayers = { project: null, updatedAt: -1, pointsRef: null, layersRef: null, result: null };
  let cachedLearnedCodes = { ref: null, result: null };
  const isBrowserLocalStorage =
    typeof window !== 'undefined' &&
    typeof window.addEventListener === 'function' &&
    storage === window.localStorage;

  function cancelScheduledSave() {
    if (pendingSaveTimer) {
      clearTimeout(pendingSaveTimer);
      pendingSaveTimer = null;
    }
    if (pendingIdleId !== null && typeof cancelIdleCallback === 'function') {
      cancelIdleCallback(pendingIdleId);
      pendingIdleId = null;
    }
  }

  function flushSave() {
    cancelScheduledSave();
    if (!saveDirty) return;
    saveDirty = false;
    try {
      const json = JSON.stringify(state);
      lastSavedSize = json.length;
      storage.setItem(STORAGE_KEY, json);
      lastQuotaErrorAt = 0;
    } catch {
      lastQuotaErrorAt = Date.now();
    }
  }

  function save() {
    if (batchDepth > 0) {
      batchNeedsSave = true;
      return;
    }
    if (isBrowserLocalStorage) {
      // Back off longer after a quota error or on large CAD projects to avoid blocking main thread
      const delay = lastQuotaErrorAt && Date.now() - lastQuotaErrorAt < 10_000
        ? 3000
        : lastSavedSize > 250_000
          ? 1000
          : 400;
      scheduleSave(delay);
      return;
    }
    cancelScheduledSave();
    saveDirty = false;
    try {
      const json = JSON.stringify(state);
      lastSavedSize = json.length;
      storage.setItem(STORAGE_KEY, json);
    } catch {
      // Ignore quota errors
    }
  }

  function scheduleSave(delayMs = 400) {
    if (!isBrowserLocalStorage) {
      save();
      return;
    }
    saveDirty = true;
    if (pendingSaveTimer || pendingIdleId !== null) return;
    pendingSaveTimer = setTimeout(() => {
      pendingSaveTimer = null;
      if (typeof requestIdleCallback === 'function') {
        pendingIdleId = requestIdleCallback(
          () => {
            pendingIdleId = null;
            flushSave();
          },
          { timeout: 1500 }
        );
      } else {
        flushSave();
      }
    }, delayMs);
  }

  if (isBrowserLocalStorage) {
    window.addEventListener('pagehide', flushSave);
    window.addEventListener('beforeunload', flushSave);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushSave();
      });
    }
  }

  function notify() {
    if (batchDepth > 0) {
      batchNeedsNotify = true;
      return;
    }
    for (const fn of listeners) {
      fn(state);
    }
  }

  function runBatched(fn) {
    batchDepth += 1;
    try {
      return fn();
    } finally {
      batchDepth -= 1;
      if (batchDepth === 0) {
        const shouldSave = batchNeedsSave;
        const shouldNotify = batchNeedsNotify;
        batchNeedsSave = false;
        batchNeedsNotify = false;
        if (shouldSave) save();
        if (shouldNotify) notify();
      }
    }
  }

  function touchProject(projectId) {
    state.projects = state.projects.map((p) =>
      p.id === projectId ? { ...p, updatedAt: Date.now() } : p
    );
  }

  function getState() {
    return state;
  }

  function getActiveProject() {
    return state.projects.find((p) => p.id === state.activeProjectId) || state.projects[0] || null;
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  // --- Projects ---
  function setActiveProject(projectId) {
    if (!state.projects.some((p) => p.id === projectId)) return false;
    state.activeProjectId = projectId;
    save();
    notify();
    return true;
  }

  function addProject(data) {
    const project = {
      id: makeId('proj'),
      name: String(data.name || 'Untitled Project').trim(),
      jobNumber: String(data.jobNumber || `#${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 899)}`).trim(),
      client: String(data.client || '').trim(),
      status: PROJECT_STATUSES.includes(data.status) ? data.status : 'Active',
      location: String(data.location || '').trim(),
      datum: String(data.datum || 'NAD83 / State Plane (US ft)').trim(),
      crew: String(data.crew || state.senderIdentity || '').trim(),
      updatedAt: Date.now(),
      points: Array.isArray(data.points) ? data.points : [],
      pointLayers: normalizePointLayersList(data.pointLayers, data.points),
      linework: Array.isArray(data.linework) ? data.linework : [],
      cadLayers: Array.isArray(data.cadLayers) ? data.cadLayers : [],
      cadEntities: Array.isArray(data.cadEntities) ? data.cadEntities : [],
      cadOverlays: Array.isArray(data.cadOverlays) ? data.cadOverlays : [],
      notes: Array.isArray(data.notes) ? data.notes : [],
      fieldBook: mergeFieldBook(data.fieldBook, data)
    };
    state.projects = [project, ...state.projects];
    if (data.setActive !== false) {
      state.activeProjectId = project.id;
    }
    save();
    notify();
    return project;
  }

  function updateProject(projectId, patch) {
    let updated = null;
    state.projects = state.projects.map((p) => {
      if (p.id !== projectId) return p;
      updated = {
        ...p,
        name: patch.name !== undefined ? String(patch.name).trim() || p.name : p.name,
        jobNumber: patch.jobNumber !== undefined ? String(patch.jobNumber).trim() : p.jobNumber,
        client: patch.client !== undefined ? String(patch.client).trim() : p.client,
        status: patch.status && PROJECT_STATUSES.includes(patch.status) ? patch.status : p.status,
        location: patch.location !== undefined ? String(patch.location).trim() : p.location,
        datum: patch.datum !== undefined ? String(patch.datum).trim() : p.datum,
        crew: patch.crew !== undefined ? String(patch.crew).trim() : p.crew,
        updatedAt: Date.now()
      };
      return updated;
    });
    if (updated) {
      save();
      notify();
    }
    return updated;
  }

  function deleteProject(projectId) {
    const before = state.projects.length;
    state.projects = state.projects.filter((p) => p.id !== projectId);
    if (state.projects.length === before) return false;
    if (state.activeProjectId === projectId) {
      state.activeProjectId = state.projects[0]?.id || null;
    }
    save();
    notify();
    return true;
  }

  // --- Field Notes ---
  function addNote(data, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return null;
    const note = {
      id: makeId('note'),
      title: String(data.title || 'Field Note').trim(),
      category: NOTE_CATEGORIES.includes(data.category) ? data.category : 'General',
      station: String(data.station || '').trim(),
      pointRef: data.pointRef !== null && data.pointRef !== '' && data.pointRef !== undefined
        ? Number(data.pointRef)
        : null,
      crew: String(data.crew || state.senderIdentity || '').trim(),
      weather: String(data.weather || '').trim(),
      body: String(data.body || '').trim(),
      createdAt: data.createdAt || Date.now()
    };
    project.notes = [note, ...(project.notes || [])];
    touchProject(projectId);
    save();
    notify();
    return note;
  }

  function updateNote(noteId, patch, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return null;
    let updated = null;
    project.notes = (project.notes || []).map((n) => {
      if (n.id !== noteId) return n;
      updated = {
        ...n,
        title: patch.title !== undefined ? String(patch.title).trim() || n.title : n.title,
        category: patch.category && NOTE_CATEGORIES.includes(patch.category) ? patch.category : n.category,
        station: patch.station !== undefined ? String(patch.station).trim() : n.station,
        pointRef: patch.pointRef !== undefined
          ? (patch.pointRef === '' || patch.pointRef === null ? null : Number(patch.pointRef))
          : n.pointRef,
        crew: patch.crew !== undefined ? String(patch.crew).trim() : n.crew,
        weather: patch.weather !== undefined ? String(patch.weather).trim() : n.weather,
        body: patch.body !== undefined ? String(patch.body).trim() : n.body
      };
      return updated;
    });
    if (updated) {
      touchProject(projectId);
      save();
      notify();
    }
    return updated;
  }

  function deleteNote(noteId, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return false;
    const before = project.notes.length;
    project.notes = project.notes.filter((n) => n.id !== noteId);
    if (project.notes.length !== before) {
      touchProject(projectId);
      save();
      notify();
      return true;
    }
    return false;
  }

  // --- Structured Field Book & Sketch ---
  function getFieldBook(projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return null;
    if (!project.fieldBook) {
      project.fieldBook = createDefaultFieldBook(project);
    }
    return project.fieldBook;
  }

  function updateFieldBook(patch, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return null;
    const current = project.fieldBook || mergeFieldBook(null, project);
    const next = {
      template: patch.template !== undefined ? (patch.template === 'standard' ? 'standard' : 'magnet') : current.template,
      header: patch.header ? { ...current.header, ...patch.header } : current.header,
      setup: patch.setup ? {
        ...current.setup,
        ...patch.setup,
        levelRows: Array.isArray(patch.setup.levelRows) ? patch.setup.levelRows : current.setup.levelRows
      } : current.setup,
      boundary: patch.boundary ? {
        ...current.boundary,
        ...patch.boundary,
        monuments: Array.isArray(patch.boundary.monuments) ? patch.boundary.monuments : current.boundary.monuments
      } : current.boundary,
      lineworkNotes: patch.lineworkNotes ? {
        ...current.lineworkNotes,
        ...patch.lineworkNotes,
        controlFlags: patch.lineworkNotes.controlFlags
          ? { ...current.lineworkNotes.controlFlags, ...patch.lineworkNotes.controlFlags }
          : current.lineworkNotes.controlFlags,
        rangeEntries: Array.isArray(patch.lineworkNotes.rangeEntries) ? patch.lineworkNotes.rangeEntries : current.lineworkNotes.rangeEntries,
        manualEntries: Array.isArray(patch.lineworkNotes.manualEntries) ? patch.lineworkNotes.manualEntries : current.lineworkNotes.manualEntries,
        overrides: Array.isArray(patch.lineworkNotes.overrides) ? patch.lineworkNotes.overrides : current.lineworkNotes.overrides,
        photos: Array.isArray(patch.lineworkNotes.photos) ? patch.lineworkNotes.photos : current.lineworkNotes.photos
      } : current.lineworkNotes,
      staking: patch.staking ? {
        ...current.staking,
        ...patch.staking,
        entries: Array.isArray(patch.staking.entries) ? patch.staking.entries : current.staking.entries
      } : current.staking,
      signOff: patch.signOff ? { ...current.signOff, ...patch.signOff } : current.signOff,
      sketch: patch.sketch ? {
        ...current.sketch,
        ...patch.sketch,
        vertices: Array.isArray(patch.sketch.vertices) ? patch.sketch.vertices : current.sketch.vertices,
        walls: Array.isArray(patch.sketch.walls) ? patch.sketch.walls : current.sketch.walls,
        markers: Array.isArray(patch.sketch.markers) ? patch.sketch.markers : current.sketch.markers
      } : current.sketch
    };
    project.fieldBook = next;
    touchProject(projectId);
    scheduleSave();
    notify();
    return next;
  }

  function updateFieldBookSketch(sketchPatch, projectId = state.activeProjectId) {
    return updateFieldBook({ sketch: sketchPatch }, projectId);
  }

  // --- Points ---
  function getNextPointNumber(projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project || !project.points?.length) return 100;
    const max = project.points.reduce((m, p) => Math.max(m, Number(p.number) || 0), 99);
    return Math.floor(max) + 1;
  }

  function addPoint(data, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return null;
    const num = Number.isFinite(Number(data.number)) && data.number !== ''
      ? Math.round(Number(data.number))
      : getNextPointNumber(projectId);
    const point = {
      number: num,
      northing: Number(data.northing || 0),
      easting: Number(data.easting || 0),
      elevation: Number(data.elevation || 0),
      code: String(data.code || 'SHOT').trim(),
      layer: String(data.layer || 'Topo').trim()
    };
    const existingIdx = project.points.findIndex((p) => Number(p.number) === num);
    if (existingIdx >= 0) {
      project.points[existingIdx] = point;
    } else {
      project.points = [...project.points, point];
    }
    project.points.sort((a, b) => Number(a.number) - Number(b.number));
    project.pointLayers = normalizePointLayersList(project.pointLayers, project.points);
    touchProject(projectId);
    save();
    notify();
    return point;
  }

  function updatePoint(originalNumber, patch, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return null;
    const orig = Number(originalNumber);
    const idx = project.points.findIndex((p) => Number(p.number) === orig);
    if (idx < 0) return null;

    const current = project.points[idx];
    const nextNum = patch.number !== undefined && Number.isFinite(Number(patch.number))
      ? Math.round(Number(patch.number))
      : current.number;

    const updated = {
      number: nextNum,
      northing: patch.northing !== undefined ? Number(patch.northing) : current.northing,
      easting: patch.easting !== undefined ? Number(patch.easting) : current.easting,
      elevation: patch.elevation !== undefined ? Number(patch.elevation) : current.elevation,
      code: patch.code !== undefined ? String(patch.code).trim() : current.code,
      layer: patch.layer !== undefined ? (String(patch.layer).trim() || 'Topo') : current.layer
    };
    project.points[idx] = updated;
    project.points.sort((a, b) => Number(a.number) - Number(b.number));
    project.pointLayers = normalizePointLayersList(project.pointLayers, project.points);

    if (nextNum !== orig) {
      project.linework = (project.linework || []).map((lw) => ({
        ...lw,
        pointNumbers: (lw.pointNumbers || []).map((n) => (Number(n) === orig ? nextNum : n))
      }));
    }

    touchProject(projectId);
    save();
    notify();
    return updated;
  }

  // --- Point Layers ---
  function getPointLayers(projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return [];
    if (
      cachedPointLayers.project === project &&
      cachedPointLayers.updatedAt === (project.updatedAt || 0) &&
      cachedPointLayers.pointsRef === project.points &&
      cachedPointLayers.layersRef === project.pointLayers &&
      cachedPointLayers.result
    ) {
      return cachedPointLayers.result;
    }
    const normalized = normalizePointLayersList(project.pointLayers, project.points);
    const counts = new Map();
    const pts = project.points || [];
    for (let i = 0; i < pts.length; i++) {
      const lname = String(pts[i].layer || 'Topo').trim() || 'Topo';
      counts.set(lname, (counts.get(lname) || 0) + 1);
    }
    const result = normalized.map((l) => ({
      name: l.name,
      color: l.color || getPointLayerColor(l.name),
      visible: l.visible !== false,
      count: counts.get(l.name) || 0,
      isCustom: !POINT_LAYERS.includes(l.name)
    }));
    cachedPointLayers = {
      project,
      updatedAt: project.updatedAt || 0,
      pointsRef: project.points,
      layersRef: project.pointLayers,
      result
    };
    return result;
  }

  function getAvailablePointLayerNames(projectId = state.activeProjectId) {
    const names = [...POINT_LAYERS];
    const seen = new Set(names);
    for (const l of getPointLayers(projectId)) {
      if (!seen.has(l.name)) {
        seen.add(l.name);
        names.push(l.name);
      }
    }
    return names;
  }

  function addPointLayer(name, color = '', projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    const clean = String(name || '').trim();
    if (!project || !clean) return null;
    const list = normalizePointLayersList(project.pointLayers, project.points);
    const existingIdx = list.findIndex((l) => l.name.toLowerCase() === clean.toLowerCase());
    let entry;
    if (existingIdx >= 0) {
      entry = {
        ...list[existingIdx],
        color: String(color || '').trim() || list[existingIdx].color,
        visible: true
      };
      list[existingIdx] = entry;
    } else {
      entry = {
        name: clean,
        color: String(color || '').trim() || getPointLayerColor(clean, list),
        visible: true
      };
      list.push(entry);
    }
    project.pointLayers = list;
    touchProject(projectId);
    save();
    notify();
    return entry;
  }

  function togglePointLayer(layerName, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    const clean = String(layerName || '').trim();
    if (!project || !clean) return false;
    const list = normalizePointLayersList(project.pointLayers, project.points);
    let nextVisible = false;
    let found = false;
    const updated = list.map((l) => {
      if (l.name !== clean) return l;
      found = true;
      nextVisible = l.visible === false;
      return { ...l, visible: nextVisible };
    });
    if (!found) {
      nextVisible = false;
      updated.push({ name: clean, color: getPointLayerColor(clean), visible: false });
    }
    project.pointLayers = updated;
    touchProject(projectId);
    save();
    notify();
    return nextVisible;
  }

  function setPointLayerVisibility(layerName, visible, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    const clean = String(layerName || '').trim();
    if (!project || !clean) return false;
    const list = normalizePointLayersList(project.pointLayers, project.points);
    const nextVis = Boolean(visible);
    let found = false;
    const updated = list.map((l) => {
      if (l.name !== clean) return l;
      found = true;
      return { ...l, visible: nextVis };
    });
    if (!found) {
      updated.push({ name: clean, color: getPointLayerColor(clean), visible: nextVis });
    }
    project.pointLayers = updated;
    touchProject(projectId);
    save();
    notify();
    return true;
  }

  function setAllPointLayersVisibility(visible, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return false;
    const nextVis = Boolean(visible);
    const list = normalizePointLayersList(project.pointLayers, project.points);
    project.pointLayers = list.map((l) => ({ ...l, visible: nextVis }));
    touchProject(projectId);
    save();
    notify();
    return true;
  }

  function soloPointLayer(layerName, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    const clean = String(layerName || '').trim();
    if (!project || !clean) return false;
    const list = normalizePointLayersList(project.pointLayers, project.points);
    let found = false;
    const updated = list.map((l) => {
      if (l.name === clean) {
        found = true;
        return { ...l, visible: true };
      }
      return { ...l, visible: false };
    });
    if (!found) {
      updated.push({ name: clean, color: getPointLayerColor(clean), visible: true });
    }
    project.pointLayers = updated;
    touchProject(projectId);
    save();
    notify();
    return true;
  }

  function setPointsLayer(pointNumbers, layerName, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    const cleanLayer = String(layerName || '').trim();
    if (!project || !cleanLayer || !Array.isArray(pointNumbers) || pointNumbers.length === 0) return 0;
    const targetNums = new Set(pointNumbers.map((n) => Number(n)).filter(Number.isFinite));
    if (targetNums.size === 0) return 0;
    let moved = 0;
    project.points = (project.points || []).map((p) => {
      if (!targetNums.has(Number(p.number))) return p;
      moved++;
      return { ...p, layer: cleanLayer };
    });
    const list = normalizePointLayersList(project.pointLayers, project.points);
    if (!list.some((l) => l.name === cleanLayer)) {
      list.push({ name: cleanLayer, color: getPointLayerColor(cleanLayer, list), visible: true });
    }
    project.pointLayers = list;
    touchProject(projectId);
    save();
    notify();
    return moved;
  }

  function separatePointsByCodeIntoLayers(extractKeyFn, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project || !Array.isArray(project.points) || project.points.length === 0) {
      return { updatedPoints: 0, layerCount: 0 };
    }
    const resolver = typeof extractKeyFn === 'function'
      ? extractKeyFn
      : (p) => {
          const raw = String(p?.code || '').trim().split(/\s+/)[0] || 'UNCODED';
          return raw.replace(/\d+$/, '').toUpperCase() || raw.toUpperCase();
        };

    const usedLayers = new Set();
    let updatedPoints = 0;
    project.points = project.points.map((p) => {
      const nextLayer = String(resolver(p) || 'Topo').trim() || 'Topo';
      usedLayers.add(nextLayer);
      if (p.layer !== nextLayer) updatedPoints++;
      return { ...p, layer: nextLayer };
    });

    const prevVisibility = new Map((project.pointLayers || []).map((l) => [l.name, l.visible !== false]));
    const prevColors = new Map((project.pointLayers || []).map((l) => [l.name, l.color]));
    const nextList = Array.from(usedLayers)
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({
        name,
        color: prevColors.get(name) || getPointLayerColor(name),
        visible: prevVisibility.has(name) ? prevVisibility.get(name) : true
      }));
    project.pointLayers = nextList;
    touchProject(projectId);
    save();
    notify();
    return { updatedPoints, layerCount: nextList.length };
  }

  function deletePointLayer(layerName, fallbackLayer = 'Topo', projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    const clean = String(layerName || '').trim();
    if (!project || !clean) return false;
    const fallback = String(fallbackLayer || 'Topo').trim() || 'Topo';
    if (clean === fallback) return false;
    project.points = (project.points || []).map((p) =>
      (String(p.layer || 'Topo').trim() === clean ? { ...p, layer: fallback } : p)
    );
    const filtered = (project.pointLayers || []).filter((l) => l.name !== clean);
    project.pointLayers = normalizePointLayersList(filtered, project.points);
    touchProject(projectId);
    save();
    notify();
    return true;
  }

  function deletePoint(pointNumber, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return false;
    const target = Number(pointNumber);
    const before = project.points.length;
    project.points = project.points.filter((p) => Number(p.number) !== target);
    if (project.points.length === before) return false;

    project.linework = (project.linework || [])
      .map((lw) => ({
        ...lw,
        pointNumbers: (lw.pointNumbers || []).filter((n) => Number(n) !== target)
      }))
      .filter((lw) => lw.pointNumbers.length >= 2);

    touchProject(projectId);
    save();
    notify();
    return true;
  }

  function bulkImportData(
    { points = [], linework = [], cadEntities = [], cadLayers = [], cadOverlay = null },
    projectId = state.activeProjectId
  ) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) {
      return { addedPoints: 0, updatedPoints: 0, addedLinework: 0, addedEntities: 0, addedLayers: 0 };
    }

    if (!Array.isArray(project.cadEntities)) project.cadEntities = [];
    if (!Array.isArray(project.cadLayers)) project.cadLayers = [];
    if (!Array.isArray(project.cadOverlays)) project.cadOverlays = [];

    const byNum = new Map(project.points.map((p) => [Number(p.number), p]));
    let addedPoints = 0;
    let updatedPoints = 0;

    for (const p of points) {
      const num = Math.round(Number(p.number));
      if (!Number.isFinite(num)) continue;
      const clean = {
        number: num,
        northing: Number(p.northing),
        easting: Number(p.easting),
        elevation: Number(p.elevation || 0),
        code: String(p.code || 'SHOT').trim(),
        layer: String(p.layer || 'Topo').trim()
      };
      if (byNum.has(num)) {
        updatedPoints++;
      } else {
        addedPoints++;
      }
      byNum.set(num, clean);
    }

    project.points = Array.from(byNum.values()).sort((a, b) => a.number - b.number);
    project.pointLayers = normalizePointLayersList(project.pointLayers, project.points);

    let addedLinework = 0;
    const baseLinework = Array.isArray(project.linework) ? project.linework : [];
    const appendedLinework = [];
    for (const lw of linework) {
      if (!Array.isArray(lw.pointNumbers) || lw.pointNumbers.length < 2) continue;
      appendedLinework.push({
        id: lw.id || makeId('lw'),
        name: String(lw.name || `Imported Line ${baseLinework.length + appendedLinework.length + 1}`).trim(),
        layer: String(lw.layer || 'Boundary').trim(),
        closed: Boolean(lw.closed),
        pointNumbers: lw.pointNumbers.map((n) => Number(n))
      });
      addedLinework++;
    }
    if (appendedLinework.length > 0) {
      project.linework = [...baseLinework, ...appendedLinework];
    }

    // Merge CAD layers (deduplicated by name)
    const layerMap = new Map(project.cadLayers.map((l) => [l.name, l]));
    let addedLayers = 0;
    for (const l of cadLayers) {
      const name = String(l?.name || '').trim();
      if (!name) continue;
      if (!layerMap.has(name)) {
        layerMap.set(name, {
          name,
          color: l.color || '#4E3BC9',
          visible: l.visible !== false
        });
        addedLayers++;
      }
    }

    const overlayId = (cadOverlay || cadEntities.length > 0) ? makeId('ovl') : null;
    const taggedEntities = (cadEntities || []).map((e) => {
      const lname = String(e.layer || '0').trim() || '0';
      if (!layerMap.has(lname)) {
        layerMap.set(lname, { name: lname, color: e.color || '#4E3BC9', visible: true });
        addedLayers++;
      }
      return {
        ...e,
        id: e.id || makeId('ent'),
        overlayId
      };
    });

    project.cadLayers = Array.from(layerMap.values());
    if (taggedEntities.length > 0) {
      project.cadEntities = [...project.cadEntities, ...taggedEntities];
    }

    if (overlayId) {
      project.cadOverlays = [
        ...project.cadOverlays,
        {
          id: overlayId,
          filename: String(cadOverlay?.filename || 'CAD Import'),
          format: String(cadOverlay?.format || 'CAD'),
          version: String(cadOverlay?.version || ''),
          units: String(cadOverlay?.units || ''),
          entityCount: taggedEntities.length,
          pointCount: points.length,
          thumbnailDataUrl: cadOverlay?.thumbnailDataUrl || null,
          importedAt: Date.now()
        }
      ];
    }

    touchProject(projectId);
    save();
    notify();
    return {
      addedPoints,
      updatedPoints,
      addedLinework,
      addedEntities: taggedEntities.length,
      addedLayers,
      overlayId
    };
  }

  function toggleCadLayer(layerName, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project || !Array.isArray(project.cadLayers)) return false;
    let toggled = false;
    project.cadLayers = project.cadLayers.map((l) => {
      if (l.name !== layerName) return l;
      toggled = true;
      return { ...l, visible: l.visible === false };
    });
    if (toggled) {
      touchProject(projectId);
      save();
      notify();
    }
    return toggled;
  }

  function clearCadOverlay(overlayId, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return false;
    const beforeO = (project.cadOverlays || []).length;
    project.cadOverlays = (project.cadOverlays || []).filter((o) => o.id !== overlayId);
    project.cadEntities = (project.cadEntities || []).filter((e) => e.overlayId !== overlayId);
    // Prune unused CAD layers
    const usedLayers = new Set(project.cadEntities.map((e) => e.layer));
    project.cadLayers = (project.cadLayers || []).filter((l) => usedLayers.has(l.name));
    if (project.cadOverlays.length !== beforeO) {
      touchProject(projectId);
      save();
      notify();
      return true;
    }
    return false;
  }

  function clearAllCadData(projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return false;
    project.cadEntities = [];
    project.cadLayers = [];
    project.cadOverlays = [];
    touchProject(projectId);
    save();
    notify();
    return true;
  }

  function getCadSummary(projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return { entities: 0, layers: 0, overlays: 0 };
    return {
      entities: (project.cadEntities || []).length,
      layers: (project.cadLayers || []).length,
      overlays: (project.cadOverlays || []).length
    };
  }

  // --- Linework ---
  function addLinework(data, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return null;
    const pts = (data.pointNumbers || []).map((n) => Number(n)).filter(Number.isFinite);
    if (pts.length < 2) return null;
    const lw = {
      id: makeId('lw'),
      name: String(data.name || 'New Linework').trim(),
      layer: String(data.layer || 'Boundary').trim(),
      closed: Boolean(data.closed) && pts.length >= 3,
      pointNumbers: pts
    };
    project.linework = [...(project.linework || []), lw];
    touchProject(projectId);
    save();
    notify();
    return lw;
  }

  function addLineworkBatch(items = [], projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project || !Array.isArray(items) || items.length === 0) return [];
    const created = [];
    for (const data of items) {
      const pts = (data?.pointNumbers || []).map((n) => Number(n)).filter(Number.isFinite);
      if (pts.length < 2) continue;
      created.push({
        id: makeId('lw'),
        name: String(data.name || 'New Linework').trim(),
        layer: String(data.layer || 'Boundary').trim(),
        closed: Boolean(data.closed) && pts.length >= 3,
        pointNumbers: pts
      });
    }
    if (created.length === 0) return [];
    project.linework = [...(project.linework || []), ...created];
    touchProject(projectId);
    save();
    notify();
    return created;
  }

  function updateLinework(lwId, patch, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return null;
    let updated = null;
    project.linework = (project.linework || []).map((lw) => {
      if (lw.id !== lwId) return lw;
      const pts = patch.pointNumbers
        ? patch.pointNumbers.map((n) => Number(n)).filter(Number.isFinite)
        : lw.pointNumbers;
      const closed = patch.closed !== undefined ? Boolean(patch.closed) : lw.closed;
      updated = {
        ...lw,
        name: patch.name !== undefined ? String(patch.name).trim() || lw.name : lw.name,
        layer: patch.layer !== undefined ? String(patch.layer).trim() : lw.layer,
        closed: closed && pts.length >= 3,
        pointNumbers: pts
      };
      return updated;
    });
    if (updated) {
      touchProject(projectId);
      save();
      notify();
    }
    return updated;
  }

  function deleteLinework(lwId, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return false;
    const before = project.linework.length;
    project.linework = project.linework.filter((lw) => lw.id !== lwId);
    if (project.linework.length !== before) {
      touchProject(projectId);
      save();
      notify();
      return true;
    }
    return false;
  }

  // --- Messenger ---
  function setActiveChannel(channelId) {
    if (!state.channels.some((c) => c.id === channelId)) return;
    state.activeChannelId = channelId;
    state.channels = state.channels.map((c) =>
      c.id === channelId ? { ...c, unread: 0 } : c
    );
    save();
    notify();
  }

  function markChannelRead(channelId) {
    state.channels = state.channels.map((c) =>
      c.id === channelId ? { ...c, unread: 0 } : c
    );
    save();
    notify();
  }

  function setSenderIdentity(identity) {
    const clean = String(identity || '').trim();
    if (!clean) return;
    state.senderIdentity = clean;
    save();
    notify();
  }

  function setSenderProfile({ identity, role, avatar } = {}) {
    if (identity !== undefined) {
      state.senderIdentity = String(identity || '').trim();
    }
    if (role !== undefined) {
      const nextRole = role === 'field' || role === 'cad' ? role : '';
      const prevRole = state.senderRole;
      state.senderRole = nextRole;
      if (avatar === undefined && prevRole !== nextRole) {
        state.senderAvatar = '';
      }
    }
    if (avatar !== undefined) {
      state.senderAvatar = String(avatar || '').trim();
    }
    save();
    notify();
  }

  function addChannel(name, topic = '') {
    const raw = String(name || '').trim().toLowerCase().replace(/^#+/, '').replace(/[^a-z0-9-]+/g, '-');
    if (!raw) return null;
    const display = `#${raw}`;
    const existing = state.channels.find((c) => c.name === display);
    if (existing) {
      setActiveChannel(existing.id);
      return existing;
    }
    const ch = {
      id: makeId('ch'),
      name: display,
      topic: String(topic || 'Team channel').trim(),
      unread: 0
    };
    state.channels = [...state.channels, ch];
    state.activeChannelId = ch.id;
    save();
    notify();
    return ch;
  }

  function sendMessage({
    channelId = state.activeChannelId,
    sender = state.senderIdentity,
    senderRole = state.senderRole,
    senderAvatar = state.senderAvatar,
    text,
    pointRef = null
  }) {
    const cleanText = String(text || '').trim();
    if (!cleanText) return null;
    const msg = {
      id: makeId('msg'),
      channelId,
      sender: String(sender || state.senderIdentity).trim(),
      senderRole: senderRole === 'field' || senderRole === 'cad' ? senderRole : '',
      senderAvatar: String(senderAvatar || '').trim(),
      text: cleanText,
      pointRef: pointRef !== null && pointRef !== '' && pointRef !== undefined ? Number(pointRef) : null,
      createdAt: Date.now()
    };
    state.messages = [...state.messages, msg];
    save();
    notify();
    if (bc) {
      try {
        bc.postMessage({ type: 'NEW_MESSAGE', channelId, message: msg });
      } catch {
        // Ignore broadcast error
      }
    }
    return msg;
  }

  // --- Backup Bundle ---
  function exportProjectBundle(projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return null;
    return {
      format: 'fieldops-project-bundle',
      version: 1,
      exportedAt: new Date().toISOString(),
      project: JSON.parse(JSON.stringify(project))
    };
  }

  function importProjectBundle(bundle) {
    if (!bundle || !bundle.project || typeof bundle.project !== 'object') {
      throw new Error('Invalid project backup JSON');
    }
    const incoming = bundle.project;
    const project = addProject({
      name: `${incoming.name || 'Imported Project'} (Imported)`,
      jobNumber: incoming.jobNumber || '',
      client: incoming.client || '',
      status: incoming.status || 'Active',
      location: incoming.location || '',
      datum: incoming.datum || 'NAD83 / State Plane (US ft)',
      crew: incoming.crew || '',
      points: Array.isArray(incoming.points) ? incoming.points : [],
      pointLayers: normalizePointLayersList(incoming.pointLayers, incoming.points),
      linework: Array.isArray(incoming.linework) ? incoming.linework : [],
      cadLayers: Array.isArray(incoming.cadLayers) ? incoming.cadLayers : [],
      cadEntities: Array.isArray(incoming.cadEntities) ? incoming.cadEntities : [],
      cadOverlays: Array.isArray(incoming.cadOverlays) ? incoming.cadOverlays : [],
      notes: Array.isArray(incoming.notes) ? incoming.notes : [],
      fieldBook: incoming.fieldBook ? mergeFieldBook(incoming.fieldBook, incoming) : undefined,
      setActive: true
    });
    return project;
  }

  function resetDemoData() {
    state = createSeedState();
    save();
    notify();
    return state;
  }

  function getUnreadMessageCount() {
    return (state.channels || []).reduce((sum, c) => sum + (c.unread || 0), 0);
  }

  // --- Ditfa AI (Local Workspace & Survey Assistant) ---
  function getDitfaConfig() {
    if (!state.ditfa || typeof state.ditfa !== 'object') {
      state.ditfa = mergeDitfaState(state.ditfa);
    }
    return state.ditfa;
  }

  function updateDitfaConfig(patch = {}) {
    const current = getDitfaConfig();
    state.ditfa = mergeDitfaState({
      ...current,
      ...patch,
      chatsByProject: current.chatsByProject
    });
    save();
    notify();
    return state.ditfa;
  }

  function getDitfaMessages(projectId = state.activeProjectId) {
    const cfg = getDitfaConfig();
    const key = String(projectId || 'global');
    return Array.isArray(cfg.chatsByProject[key]) ? cfg.chatsByProject[key] : [];
  }

  function appendDitfaMessage(data, projectId = state.activeProjectId) {
    const cfg = getDitfaConfig();
    const key = String(projectId || 'global');
    const role = data?.role === 'assistant' ? 'assistant' : 'user';
    const content = String(data?.content || '').trim();
    if (!content) return null;
    const msg = {
      id: makeId('ai'),
      role,
      content,
      model: data?.model ? String(data.model) : cfg.model || '',
      createdAt: Date.now()
    };
    const prev = Array.isArray(cfg.chatsByProject[key]) ? cfg.chatsByProject[key] : [];
    cfg.chatsByProject = {
      ...cfg.chatsByProject,
      [key]: [...prev, msg]
    };
    state.ditfa = cfg;
    save();
    notify();
    return msg;
  }

  function clearDitfaMessages(projectId = state.activeProjectId) {
    const cfg = getDitfaConfig();
    const key = String(projectId || 'global');
    cfg.chatsByProject = {
      ...cfg.chatsByProject,
      [key]: []
    };
    state.ditfa = cfg;
    save();
    notify();
  }

  function getHelperMessages(projectId = state.activeProjectId) {
    const cfg = getDitfaConfig();
    const key = String(projectId || 'global');
    return Array.isArray(cfg.helperChatsByProject[key]) ? cfg.helperChatsByProject[key] : [];
  }

  function appendHelperMessage(data, projectId = state.activeProjectId) {
    const cfg = getDitfaConfig();
    const key = String(projectId || 'global');
    const role = data?.role === 'assistant' ? 'assistant' : 'user';
    const content = String(data?.content || '').trim();
    if (!content) return null;
    const msg = {
      id: makeId('hlp'),
      role,
      content,
      createdAt: Date.now(),
      ...(data?.meta && typeof data.meta === 'object' ? { meta: data.meta } : {})
    };
    const prev = Array.isArray(cfg.helperChatsByProject[key]) ? cfg.helperChatsByProject[key] : [];
    cfg.helperChatsByProject = {
      ...cfg.helperChatsByProject,
      [key]: [...prev, msg]
    };
    state.ditfa = cfg;
    save();
    notify();
    return msg;
  }

  function clearHelperMessages(projectId = state.activeProjectId) {
    const cfg = getDitfaConfig();
    const key = String(projectId || 'global');
    cfg.helperChatsByProject = {
      ...cfg.helperChatsByProject,
      [key]: []
    };
    state.ditfa = cfg;
    save();
    notify();
  }

  function upsertSyncedProject(incoming) {
    if (!incoming || typeof incoming !== 'object' || !incoming.id) {
      return { action: 'skipped', project: null };
    }
    const normalized = {
      id: String(incoming.id),
      name: String(incoming.name || 'Synced Project').trim(),
      jobNumber: String(incoming.jobNumber || '').trim(),
      client: String(incoming.client || '').trim(),
      status: PROJECT_STATUSES.includes(incoming.status) ? incoming.status : 'Active',
      location: String(incoming.location || '').trim(),
      datum: String(incoming.datum || 'NAD83 / State Plane (US ft)').trim(),
      crew: String(incoming.crew || '').trim(),
      updatedAt: Number.isFinite(Number(incoming.updatedAt)) ? Number(incoming.updatedAt) : Date.now(),
      points: Array.isArray(incoming.points) ? incoming.points : [],
      pointLayers: normalizePointLayersList(incoming.pointLayers, incoming.points),
      linework: Array.isArray(incoming.linework) ? incoming.linework : [],
      cadLayers: Array.isArray(incoming.cadLayers) ? incoming.cadLayers : [],
      cadEntities: Array.isArray(incoming.cadEntities) ? incoming.cadEntities : [],
      cadOverlays: Array.isArray(incoming.cadOverlays) ? incoming.cadOverlays : [],
      notes: Array.isArray(incoming.notes) ? incoming.notes : [],
      fieldBook: mergeFieldBook(incoming.fieldBook, incoming)
    };

    const idx = state.projects.findIndex((p) => p.id === normalized.id);
    if (idx === -1) {
      state.projects = [...state.projects, normalized];
      save();
      notify();
      return { action: 'added', project: normalized };
    }

    const existing = state.projects[idx];
    if ((Number(normalized.updatedAt) || 0) <= (Number(existing.updatedAt) || 0)) {
      return { action: 'unchanged', project: existing };
    }

    const next = [...state.projects];
    next[idx] = normalized;
    state.projects = next;
    save();
    notify();
    return { action: 'updated', project: normalized };
  }

  // --- Cross-Platform Sync Fleet & Unified Snapshot (Desktop / Android / iOS / Web) ---
  function getSyncedDevices() {
    return Array.isArray(state.syncedDevices)
      ? [...state.syncedDevices].sort((a, b) => (Number(b.lastSeenAt) || 0) - (Number(a.lastSeenAt) || 0))
      : [];
  }

  function upsertSyncedDevice(device) {
    if (!device || !device.deviceId) return null;
    const rec = {
      deviceId: String(device.deviceId),
      deviceLabel: String(device.deviceLabel || device.platform || 'Device').trim(),
      platform: String(device.platform || 'web'),
      appId: String(device.appId || ''),
      version: String(device.version || '1.0.0'),
      lastSeenAt: Number.isFinite(Number(device.lastSeenAt)) ? Number(device.lastSeenAt) : Date.now()
    };
    const list = Array.isArray(state.syncedDevices) ? state.syncedDevices : [];
    const idx = list.findIndex((d) => d.deviceId === rec.deviceId);
    if (idx === -1) {
      state.syncedDevices = [...list, rec];
    } else {
      const prev = list[idx];
      const prevSeen = Number(prev.lastSeenAt) || 0;
      const unchangedMeta =
        prev.deviceLabel === rec.deviceLabel &&
        prev.platform === rec.platform &&
        prev.appId === rec.appId &&
        prev.version === rec.version;
      if (rec.lastSeenAt < prevSeen || (unchangedMeta && rec.lastSeenAt - prevSeen < 60_000)) {
        return prev;
      }
      const next = [...list];
      next[idx] = { ...prev, ...rec };
      state.syncedDevices = next;
    }
    save();
    notify();
    return rec;
  }

  function mergeSyncedMessenger({ channels = [], messages = [] } = {}) {
    let addedChannels = 0;
    let addedMessages = 0;

    const chList = Array.isArray(state.channels) ? [...state.channels] : [];
    const chIds = new Set(chList.map((c) => c.id));
    for (const incomingCh of Array.isArray(channels) ? channels : []) {
      if (!incomingCh || !incomingCh.id || chIds.has(incomingCh.id)) continue;
      chList.push({
        id: String(incomingCh.id),
        name: String(incomingCh.name || '#team'),
        topic: String(incomingCh.topic || 'Synced channel'),
        unread: 0
      });
      chIds.add(incomingCh.id);
      addedChannels += 1;
    }

    const msgList = Array.isArray(state.messages) ? [...state.messages] : [];
    const msgIds = new Set(msgList.map((m) => m.id));
    for (const incomingMsg of Array.isArray(messages) ? messages : []) {
      if (!incomingMsg || !incomingMsg.id || msgIds.has(incomingMsg.id)) continue;
      msgList.push({
        id: String(incomingMsg.id),
        channelId: String(incomingMsg.channelId || state.activeChannelId || 'ch_field_crew'),
        sender: String(incomingMsg.sender || 'Crew'),
        senderRole: incomingMsg.senderRole === 'field' || incomingMsg.senderRole === 'cad' ? incomingMsg.senderRole : '',
        senderAvatar: String(incomingMsg.senderAvatar || '').trim(),
        text: String(incomingMsg.text || ''),
        pointRef:
          incomingMsg.pointRef !== null && incomingMsg.pointRef !== undefined && incomingMsg.pointRef !== ''
            ? Number(incomingMsg.pointRef)
            : null,
        createdAt: Number(incomingMsg.createdAt) || Date.now()
      });
      msgIds.add(incomingMsg.id);
      addedMessages += 1;
    }

    if (addedChannels > 0 || addedMessages > 0) {
      state.channels = chList;
      state.messages = msgList.sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));
      save();
      notify();
    }
    return { addedChannels, addedMessages };
  }

  function getCrewMembers() {
    return Array.isArray(state.crewMembers) ? [...state.crewMembers] : [];
  }

  function addCrewMember(name, role = '') {
    const cleanName = String(name || '').trim();
    if (!cleanName) return null;
    const cleanRole = String(role || '').trim();
    const list = Array.isArray(state.crewMembers) ? state.crewMembers : [];
    const existing = list.find((m) => m.name.toLowerCase() === cleanName.toLowerCase());
    if (existing) {
      const nextRole = cleanRole || existing.role;
      if (nextRole === existing.role) {
        return existing;
      }
      existing.role = nextRole;
      save();
      notify();
      return existing;
    }
    const member = { id: makeId('crew'), name: cleanName, role: cleanRole };
    state.crewMembers = [...list, member];
    if (!state.senderIdentity) {
      state.senderIdentity = cleanRole ? `${cleanName} (${cleanRole})` : cleanName;
    }
    save();
    notify();
    return member;
  }

  function deleteCrewMember(memberId) {
    const list = Array.isArray(state.crewMembers) ? state.crewMembers : [];
    const next = list.filter((m) => m.id !== memberId);
    if (next.length === list.length) return false;
    state.crewMembers = next;
    save();
    notify();
    return true;
  }

  function exportSyncEnvelope(deviceInfo = null) {
    return {
      format: 'fieldops-sync-envelope',
      protocolVersion: 2,
      syncGroupId: deviceInfo?.syncGroupId || 'jsi-fieldops-sync-v1',
      exportedAt: new Date().toISOString(),
      sourceDevice: deviceInfo
        ? {
            deviceId: deviceInfo.deviceId,
            deviceLabel: deviceInfo.deviceLabel,
            platform: deviceInfo.platform,
            appId: deviceInfo.appId,
            version: deviceInfo.version,
            lastSeenAt: Date.now()
          }
        : null,
      devices: getSyncedDevices(),
      crewMembers: getCrewMembers(),
      learnedCodes: getLearnedCodes(),
      channels: Array.isArray(state.channels) ? [...state.channels] : [],
      messages: Array.isArray(state.messages) ? [...state.messages] : [],
      projects: Array.isArray(state.projects) ? [...state.projects] : []
    };
  }

  function applySyncEnvelope(envelope) {
    if (!envelope || typeof envelope !== 'object') {
      return { projectsChanged: 0, addedChannels: 0, addedMessages: 0, devicesMerged: 0 };
    }

    return runBatched(() => {
      let projectsChanged = 0;
      if (envelope.format === 'fieldops-project-bundle' && envelope.project) {
        const res = upsertSyncedProject(envelope.project);
        if (res.action === 'added' || res.action === 'updated') projectsChanged += 1;
        return { projectsChanged, addedChannels: 0, addedMessages: 0, devicesMerged: 0 };
      }

      if (Array.isArray(envelope.projects)) {
        for (const proj of envelope.projects) {
          const res = upsertSyncedProject(proj);
          if (res.action === 'added' || res.action === 'updated') projectsChanged += 1;
        }
      }

      if (Array.isArray(envelope.crewMembers)) {
        for (const m of envelope.crewMembers) {
          if (m?.name) addCrewMember(m.name, m.role || '');
        }
      }

      let learnedCodesMerged = 0;
      if (envelope.learnedCodes && (Array.isArray(envelope.learnedCodes) || typeof envelope.learnedCodes === 'object')) {
        const incoming = Array.isArray(envelope.learnedCodes)
          ? envelope.learnedCodes
          : Object.entries(envelope.learnedCodes).map(([k, v]) => ({ ...(v || {}), code: v?.code || k }));
        const currentMap = mergeLearnedCodesState(state.learnedCodes);
        for (const raw of incoming) {
          const norm = normalizeLearnedCodeEntry({ ...raw, source: raw?.source || 'sync' });
          if (!norm) continue;
          const prev = currentMap[norm.code];
          if (!prev || norm.updatedAt > (Number(prev.updatedAt) || 0)) {
            currentMap[norm.code] = norm;
            learnedCodesMerged += 1;
          }
        }
        if (learnedCodesMerged > 0) {
          state.learnedCodes = currentMap;
          save();
          notify();
        }
      }

      const msgRes = mergeSyncedMessenger({
        channels: envelope.channels,
        messages: envelope.messages
      });

      let devicesMerged = 0;
      const allDevices = [
        ...(envelope.sourceDevice ? [envelope.sourceDevice] : []),
        ...(Array.isArray(envelope.devices) ? envelope.devices : [])
      ];
      for (const dev of allDevices) {
        if (dev?.deviceId) {
          upsertSyncedDevice(dev);
          devicesMerged += 1;
        }
      }

      return {
        projectsChanged,
        addedChannels: msgRes.addedChannels,
        addedMessages: msgRes.addedMessages,
        devicesMerged,
        learnedCodesMerged
      };
    });
  }

  // --- Smart Connect Learned Codes (shared across projects & synced across devices) ---
  function getLearnedCodes() {
    if (!state.learnedCodes || typeof state.learnedCodes !== 'object') {
      state.learnedCodes = mergeLearnedCodesState(state.learnedCodes);
    }
    if (cachedLearnedCodes.ref === state.learnedCodes && cachedLearnedCodes.result) {
      return cachedLearnedCodes.result;
    }
    const list = Object.values(state.learnedCodes)
      .map((entry) => ({ ...entry, examples: [...(entry.examples || [])] }))
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true, sensitivity: 'base' }));
    cachedLearnedCodes = { ref: state.learnedCodes, result: list };
    return list;
  }

  function learnCode(entry) {
    const map = mergeLearnedCodesState(state.learnedCodes);
    const key = String(entry?.code || '').trim().toUpperCase().replace(/\s+/g, ' ');
    if (!key) return null;
    const prev = map[key];
    const now = Date.now();
    const mergedExamples = Array.from(
      new Set([...(prev?.examples || []), ...(Array.isArray(entry.examples) ? entry.examples : [])].map((e) => String(e || '').trim()).filter(Boolean))
    ).slice(0, 5);
    const norm = normalizeLearnedCodeEntry({
      ...prev,
      ...entry,
      code: key,
      examples: mergedExamples,
      createdAt: prev?.createdAt || now,
      updatedAt: Number.isFinite(Number(entry.updatedAt)) ? Number(entry.updatedAt) : now,
      source: entry.source || 'review'
    });
    if (!norm) return null;
    map[key] = norm;
    state.learnedCodes = map;
    save();
    notify();
    return { ...norm, examples: [...norm.examples] };
  }

  function learnCodesBatch(entries = []) {
    if (!Array.isArray(entries) || entries.length === 0) return [];
    const map = mergeLearnedCodesState(state.learnedCodes);
    const now = Date.now();
    const savedList = [];
    for (const entry of entries) {
      const key = String(entry?.code || '').trim().toUpperCase().replace(/\s+/g, ' ');
      if (!key) continue;
      const prev = map[key];
      const mergedExamples = Array.from(
        new Set([...(prev?.examples || []), ...(Array.isArray(entry.examples) ? entry.examples : [])].map((e) => String(e || '').trim()).filter(Boolean))
      ).slice(0, 5);
      const norm = normalizeLearnedCodeEntry({
        ...prev,
        ...entry,
        code: key,
        examples: mergedExamples,
        createdAt: prev?.createdAt || now,
        updatedAt: Number.isFinite(Number(entry.updatedAt)) ? Number(entry.updatedAt) : now,
        source: entry.source || 'review'
      });
      if (!norm) continue;
      map[key] = norm;
      savedList.push({ ...norm, examples: [...norm.examples] });
    }
    if (savedList.length > 0) {
      state.learnedCodes = map;
      save();
      notify();
    }
    return savedList;
  }

  function forgetLearnedCode(code) {
    const key = String(code || '').trim().toUpperCase().replace(/\s+/g, ' ');
    if (!key) return false;
    const map = mergeLearnedCodesState(state.learnedCodes);
    if (!Object.prototype.hasOwnProperty.call(map, key)) return false;
    delete map[key];
    state.learnedCodes = map;
    save();
    notify();
    return true;
  }

  function clearLearnedCodes() {
    state.learnedCodes = {};
    save();
    notify();
  }

  // --- Microsoft OneDrive Config (non-secret; OAuth tokens stored separately) ---
  function getOneDriveConfig() {
    if (!state.onedrive || typeof state.onedrive !== 'object') {
      state.onedrive = mergeOneDriveState(state.onedrive);
    }
    return state.onedrive;
  }

  function updateOneDriveConfig(patch = {}) {
    state.onedrive = mergeOneDriveState({
      ...getOneDriveConfig(),
      ...patch
    });
    save();
    notify();
    return state.onedrive;
  }

  // --- Firebase Config (stored locally; excluded from project exports & sync envelopes) ---
  function getFirebaseConfig() {
    if (!state.firebase || typeof state.firebase !== 'object') {
      state.firebase = mergeFirebaseState(state.firebase);
    }
    return state.firebase;
  }

  function updateFirebaseConfig(patch = {}) {
    state.firebase = mergeFirebaseState({
      ...getFirebaseConfig(),
      ...patch
    });
    save();
    notify();
    return state.firebase;
  }

  // --- Supabase Storage Config (stored locally; excluded from project exports & sync envelopes) ---
  function getSupabaseConfig() {
    if (!state.supabase || typeof state.supabase !== 'object') {
      state.supabase = mergeSupabaseState(state.supabase);
    }
    return state.supabase;
  }

  function updateSupabaseConfig(patch = {}) {
    state.supabase = mergeSupabaseState({
      ...getSupabaseConfig(),
      ...patch
    });
    save();
    notify();
    return state.supabase;
  }

  return {
    subscribe,
    getState,
    getActiveProject,
    setActiveProject,
    addProject,
    updateProject,
    deleteProject,
    addNote,
    updateNote,
    deleteNote,
    getFieldBook,
    updateFieldBook,
    updateFieldBookSketch,
    getNextPointNumber,
    addPoint,
    updatePoint,
    deletePoint,
    getPointLayers,
    getAvailablePointLayerNames,
    addPointLayer,
    togglePointLayer,
    setPointLayerVisibility,
    setAllPointLayersVisibility,
    soloPointLayer,
    setPointsLayer,
    separatePointsByCodeIntoLayers,
    deletePointLayer,
    bulkImportData,
    toggleCadLayer,
    clearCadOverlay,
    clearAllCadData,
    getCadSummary,
    addLinework,
    addLineworkBatch,
    updateLinework,
    deleteLinework,
    setActiveChannel,
    markChannelRead,
    setSenderIdentity,
    setSenderProfile,
    getCrewMembers,
    addCrewMember,
    deleteCrewMember,
    addChannel,
    sendMessage,
    getUnreadMessageCount,
    getDitfaConfig,
    updateDitfaConfig,
    getDitfaMessages,
    appendDitfaMessage,
    clearDitfaMessages,
    getHelperMessages,
    appendHelperMessage,
    clearHelperMessages,
    getOneDriveConfig,
    updateOneDriveConfig,
    getFirebaseConfig,
    updateFirebaseConfig,
    getSupabaseConfig,
    updateSupabaseConfig,
    getLearnedCodes,
    learnCode,
    learnCodesBatch,
    forgetLearnedCode,
    clearLearnedCodes,
    upsertSyncedProject,
    getSyncedDevices,
    upsertSyncedDevice,
    mergeSyncedMessenger,
    exportSyncEnvelope,
    applySyncEnvelope,
    exportProjectBundle,
    importProjectBundle,
    resetDemoData
  };
}
