/**
 * Persistent state store for FieldOps Surveying Dashboard.
 * Supports localStorage persistence, injectable storage for unit tests,
 * and live multi-tab Messenger sync via BroadcastChannel.
 */

export const STORAGE_KEY = 'fieldops_dashboard_v2';
const MESSENGER_CHANNEL = 'fieldops_messenger_v1';

export const NOTE_CATEGORIES = ['Control', 'Boundary', 'Topo', 'Utility', 'General'];
export const PROJECT_STATUSES = ['Active', 'Review', 'Completed', 'On Hold'];
export const POINT_LAYERS = ['Control', 'Boundary', 'Road', 'Utility', 'Topo'];
export const CREW_IDENTITIES = [];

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
    workspaceUrl: 'https://chat.ditfa.com/',
    gatewayUrl: 'https://gateway.ditfa.com/v1',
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
  const now = Date.now();
  const hr = 3600 * 1000;
  const day = 24 * hr;

  const projOakridgeId = 'proj_oakridge_104';
  const projRiverwalkId = 'proj_riverwalk_098';

  return {
    version: 1,
    activeProjectId: projOakridgeId,
    activeChannelId: 'ch_field_crew',
    senderIdentity: CREW_IDENTITIES[0],
    ditfa: createDefaultDitfaState(),
    onedrive: createDefaultOneDriveState(),
    syncedDevices: [],
    projects: [
      {
        id: projOakridgeId,
        name: 'Oakridge Parcel Boundary & Topo',
        jobNumber: '#2026-104',
        client: 'Oakridge Development LLC',
        status: 'Active',
        location: '1420 Oakridge Rd, Cedar Creek',
        datum: 'NAD83 / State Plane (US ft)',
        crew: 'A. Rivera, M. Chen',
        updatedAt: now - 15 * 60 * 1000,
        points: [
          { number: 100, northing: 5000.0, easting: 5000.0, elevation: 412.5, code: 'BM1 BRASS DISK', layer: 'Control' },
          { number: 101, northing: 5025.0, easting: 5040.0, elevation: 413.1, code: 'IPF 5/8 REBAR', layer: 'Boundary' },
          { number: 102, northing: 5028.4, easting: 5218.5, elevation: 414.8, code: 'IPF 5/8 REBAR', layer: 'Boundary' },
          { number: 103, northing: 5182.6, easting: 5215.2, elevation: 418.2, code: 'MON CONC CAP', layer: 'Boundary' },
          { number: 104, northing: 5196.0, easting: 5102.0, elevation: 417.6, code: 'IPF 1/2 PIPE', layer: 'Boundary' },
          { number: 105, northing: 5168.5, easting: 5036.8, elevation: 415.9, code: 'IPF 5/8 REBAR', layer: 'Boundary' },
          { number: 106, northing: 5006.0, easting: 5015.0, elevation: 412.3, code: 'CL ASPH RD', layer: 'Road' },
          { number: 107, northing: 5007.5, easting: 5095.0, elevation: 413.0, code: 'CL ASPH RD', layer: 'Road' },
          { number: 108, northing: 5009.0, easting: 5175.0, elevation: 413.9, code: 'CL ASPH RD', layer: 'Road' },
          { number: 109, northing: 5011.2, easting: 5250.0, elevation: 414.5, code: 'CL ASPH RD', layer: 'Road' },
          { number: 110, northing: 5052.0, easting: 5058.0, elevation: 409.4, code: 'SD MH RIM/INV', layer: 'Utility' },
          { number: 111, northing: 5054.5, easting: 5198.0, elevation: 408.1, code: 'SD CB GRATE', layer: 'Utility' }
        ],
        linework: [
          {
            id: 'lw_oak_parcel',
            name: 'Parcel Boundary',
            layer: 'Boundary',
            closed: true,
            pointNumbers: [101, 102, 103, 104, 105]
          },
          {
            id: 'lw_oak_road',
            name: 'Oakridge Rd Centerline',
            layer: 'Road',
            closed: false,
            pointNumbers: [106, 107, 108, 109]
          },
          {
            id: 'lw_oak_storm',
            name: 'Storm Drain Line',
            layer: 'Utility',
            closed: false,
            pointNumbers: [110, 111]
          }
        ],
        cadLayers: [],
        cadEntities: [],
        cadOverlays: [],
        notes: [
          {
            id: 'note_oak_1',
            title: 'Benchmark Check & Instrument Setup',
            category: 'Control',
            station: 'BM1',
            pointRef: 100,
            crew: 'A. Rivera',
            weather: '62°F Clear',
            body: 'Occupied BM1 brass disk on SW corner pad. Backsight azimuth verified to 00°00\'04" error. HI = 5.18 ft, prism constant -30 mm.',
            createdAt: now - 4 * hr
          },
          {
            id: 'note_oak_2',
            title: 'NE Concrete Monument Found Disturbed',
            category: 'Boundary',
            station: 'COR NE',
            pointRef: 103,
            crew: 'M. Chen',
            weather: '65°F Clear',
            body: 'Found concrete monument with aluminum cap leaning ~0.08 ft south near fence post. Flagged and shot top center; recommend tie check with plat.',
            createdAt: now - 2.5 * hr
          },
          {
            id: 'note_oak_3',
            title: 'Storm Manhole Invert Dip',
            category: 'Utility',
            station: 'STA 0+58',
            pointRef: 110,
            crew: 'A. Rivera',
            weather: '68°F Partly Cloudy',
            body: '24" RCP out-invert measured 5.20 ft down from rim (409.40). Steady trickle flowing east toward catch basin Pt 111.',
            createdAt: now - 1.5 * hr
          },
          {
            id: 'note_oak_4',
            title: 'Oakridge Rd Crown & Striping',
            category: 'Topo',
            station: 'STA 0+15–2+50',
            pointRef: 107,
            crew: 'M. Chen',
            weather: '69°F Breeze',
            body: 'Two-lane asphalt road ~24 ft E-P width with double yellow centerline. Mild rutting near east driveway apron.',
            createdAt: now - 35 * 60 * 1000
          }
        ],
        fieldBook: {
          template: 'magnet',
          header: {
            jobFile: '2026-104.MJF',
            date: '2026-12-21',
            site: '1420 Oakridge Rd, Cedar Creek',
            ref: 'PLAT BK 12 PG 44 / LOT 7',
            crewInst: 'A. Rivera',
            crewRod: 'M. Chen',
            tabletDc: 'Topcon FC-6000 #2',
            weather: '68°F, Clear, 5 mph NW',
            instRover: 'GT-1203 / HiPer VR #4',
            coordSys: 'NAD83 / State Plane',
            geoid: 'GEOID18',
            units: 'US SURVEY FT',
            codeLib: 'FIELDOPS.MXL',
            activeLayerPrefix: 'V-',
            setupSummary: 'PT 100 (BS 101, AZ 00°00\'04")'
          },
          setup: {
            mode: 'BACKSIGHT',
            baseNetwork: 'Local Base on BM1',
            occupyPt: '100',
            hi: '5.18',
            bsPts: '101',
            hr: '5.00',
            checkShotPt: '101',
            deltaN: '+0.01',
            deltaE: '-0.01',
            deltaZ: '+0.02',
            status: 'OK',
            closureCheck: 'OK / 0.01 ft',
            levelRows: [
              { id: 'lvl_oak_1', pt: 'BM1', bs: '4.82', hi: '417.32', fs: '', elev: '412.50', desc: 'Brass disk SW corner pad' },
              { id: 'lvl_oak_2', pt: 'TP1', bs: '5.14', hi: '418.96', fs: '3.50', elev: '413.82', desc: 'Hub & tack mid parcel' },
              { id: 'lvl_oak_3', pt: '103', bs: '', hi: '', fs: '0.76', elev: '418.20', desc: 'Conc mon top center' }
            ],
            sketchNote: '[BM1] --(SETUP 1)--> [TP1] --(SETUP 2)--> [103]'
          },
          boundary: {
            monuments: [
              {
                id: 'mon_oak_1',
                pt: '101',
                action: 'FND',
                sizeType: '5/8" Rebar',
                cap: 'LS-4419',
                gradeAmt: '0.2',
                gradeDir: 'BELOW',
                tie1Dist: '18.4',
                tie1To: 'Oakridge Rd CL',
                tie2Dist: '42.0',
                tie2To: 'Main Bldg SW Cor',
                bearingDiff: '00°01\'12"',
                notFoundAction: '',
                note: 'Clean plumb monument in grass shoulder.'
              },
              {
                id: 'mon_oak_2',
                pt: '103',
                action: 'FND',
                sizeType: 'Conc Mon w/ Alum Cap',
                cap: 'CEDAR 2012',
                gradeAmt: '0.1',
                gradeDir: 'ABOVE',
                tie1Dist: '2.4',
                tie1To: 'Chainlink fence post',
                tie2Dist: '31.5',
                tie2To: 'Power pole #14',
                bearingDiff: '00°03\'20"',
                notFoundAction: '',
                note: 'Leaning ~0.08 ft south; flagged and shot top center.'
              }
            ],
            generalNote: 'All 5 boundary corners recovered and verified against plat.'
          },
          lineworkNotes: {
            quickCodes: 'EOP1, EOP2, FL1, BOC1, FNC1, BLDG1',
            controlFlags: { start: true, end: true, arc: false, close: true },
            rangeEntries: [
              { id: 'rng_oak_1', pts: '106 - 109', code: 'CL RD', strNum: '1', every: '50', pcPt: 'N/A' },
              { id: 'rng_oak_2', pts: '101 - 105', code: 'BNDRY', strNum: '1', every: 'COR', pcPt: 'CLOSE' }
            ],
            manualEntries: [
              { id: 'man_oak_1', pt: '110', hr: '5.20', code: 'SD MH', offset: '0.0', rodHeldOn: 'RIM', desc: '24" RCP out-invert 5.20 ft down from rim' }
            ],
            overrides: [
              { id: 'ovr_oak_1', fromPt: '110', toPt: '111', reason: 'Subsurface storm pipe connected manually per dip & flow' }
            ],
            photos: [
              { id: 'pho_oak_1', imgId: 'IMG_0412', description: 'NE concrete monument leaning south near fence post (Pt 103)' }
            ]
          },
          staking: {
            mode: 'LINE',
            designFile: 'OAKRIDGE-GRADING-R2.DWG',
            task: 'Building Pad Offset Stakes',
            staFrom: '0+00',
            staTo: '1+20',
            entries: [
              {
                id: 'stk_oak_1',
                sta: '0+40',
                side: 'LT',
                setType: 'HUB + TACK',
                offsetFt: '10.0',
                offsetFrom: 'BLDG N WALL',
                cutFill: 'FILL',
                cutFillAmt: '0.45',
                toRef: 'FG',
                exceptionNote: 'Verify utility locate before excavation',
                notifyWho: 'GC',
                notifyBefore: 'digging footing'
              }
            ]
          },
          signOff: {
            exportedDwg: false,
            exportedDxf: true,
            exportedPnezd: true,
            linework3dVerified: 'Y',
            backedUp: 'Y',
            signedBy: 'A. Rivera',
            date: '2026-12-21',
            time: '16:45'
          },
          sketch: {
            unit: 'ft',
            gridSpacing: 20,
            unitsPerCell: 2,
            snapToGrid: true,
            orthoMode: true,
            showNorthArrow: true,
            showDimensions: true,
            showArea: true,
            showGrid: true,
            vertices: [
              { id: 'v_oak_1', x: 180, y: 120 },
              { id: 'v_oak_2', x: 540, y: 120 },
              { id: 'v_oak_3', x: 540, y: 340 },
              { id: 'v_oak_4', x: 180, y: 340 }
            ],
            walls: [
              { id: 'w_oak_1', a: 'v_oak_1', b: 'v_oak_2', dimension: '42', label: 'North Wall', note: '' },
              { id: 'w_oak_2', a: 'v_oak_2', b: 'v_oak_3', dimension: '28', label: 'East Wall', note: 'Overhead bay door 12\'' },
              { id: 'w_oak_3', a: 'v_oak_3', b: 'v_oak_4', dimension: '42', label: 'South Wall', note: 'Main entry' },
              { id: 'w_oak_4', a: 'v_oak_4', b: 'v_oak_1', dimension: '28', label: 'West Wall', note: '' }
            ],
            markers: [
              { id: 'm_oak_1', type: 'benchmark', x: 100, y: 400, label: 'BM1' },
              { id: 'm_oak_2', type: 'control', x: 600, y: 100, label: 'PT 103' }
            ],
            caption: 'Main existing metal building footprint — click Draw Wall to add wings/porch or click any wall to edit dimensions.'
          }
        }
      },
      {
        id: projRiverwalkId,
        name: 'Riverwalk Culvert As-Built',
        jobNumber: '#2026-098',
        client: 'City Public Works Dept.',
        status: 'Review',
        location: 'Riverwalk Greenway MP 2.4',
        datum: 'NAD83 / State Plane (US ft)',
        crew: 'M. Chen, S. Patel',
        updatedAt: now - 2 * day,
        points: [
          { number: 200, northing: 8100.0, easting: 3200.0, elevation: 384.2, code: 'CP1 NAIL', layer: 'Control' },
          { number: 201, northing: 8112.5, easting: 3240.0, elevation: 376.4, code: 'CULV HW N', layer: 'Utility' },
          { number: 202, northing: 8096.5, easting: 3242.0, elevation: 376.2, code: 'CULV HW S', layer: 'Utility' },
          { number: 203, northing: 8098.0, easting: 3294.0, elevation: 375.5, code: 'CULV TW S', layer: 'Utility' },
          { number: 204, northing: 8114.0, easting: 3292.0, elevation: 375.7, code: 'CULV TW N', layer: 'Utility' }
        ],
        linework: [
          {
            id: 'lw_riv_box',
            name: 'Box Culvert Footprint',
            layer: 'Utility',
            closed: true,
            pointNumbers: [201, 202, 203, 204]
          }
        ],
        cadLayers: [],
        cadEntities: [],
        cadOverlays: [],
        notes: [
          {
            id: 'note_riv_1',
            title: 'Headwall Elevation Verification',
            category: 'Control',
            station: 'HW',
            pointRef: 201,
            crew: 'M. Chen',
            weather: '58°F Overcast',
            body: 'Headwall top matches approved plan elevation within 0.03 ft. Riprap apron extends 14 ft downstream.',
            createdAt: now - 2 * day - 3 * hr
          },
          {
            id: 'note_riv_2',
            title: 'Ready for PE Review',
            category: 'General',
            station: 'ALL',
            pointRef: null,
            crew: 'S. Patel',
            weather: 'Office',
            body: 'Linework drafted and cross-checked against field book. Pending final PE stamp before submittal.',
            createdAt: now - 2 * day
          }
        ]
      }
    ],
    channels: [
      { id: 'ch_field_crew', name: '#field-crew', topic: 'Live site coordination', unread: 0 },
      { id: 'ch_office_cad', name: '#office-cad', topic: 'Drafting, QA & linework checks', unread: 1 },
      { id: 'ch_dispatch', name: '#dispatch', topic: 'Schedules & gear checkout', unread: 0 }
    ],
    messages: [
      {
        id: 'msg_1',
        channelId: 'ch_field_crew',
        sender: 'A. Rivera (Field)',
        text: 'Set up on BM1 and checked backsight cleanly. Starting parcel corner recovery now.',
        pointRef: 100,
        createdAt: now - 3.5 * hr
      },
      {
        id: 'msg_2',
        channelId: 'ch_field_crew',
        sender: 'M. Chen (Crew)',
        text: 'Found all five boundary corners. NE concrete monument is slightly leaned — flagged and logged in Field Notes.',
        pointRef: 103,
        createdAt: now - 2.2 * hr
      },
      {
        id: 'msg_3',
        channelId: 'ch_field_crew',
        sender: 'S. Patel (Office CAD)',
        text: 'Copy that, pulling the updated shots into the viewer. Parcel closure looks super tight!',
        pointRef: 101,
        createdAt: now - 45 * 60 * 1000
      },
      {
        id: 'msg_4',
        channelId: 'ch_office_cad',
        sender: 'S. Patel (Office CAD)',
        text: 'Can field confirm pipe diameter between storm manhole and catch basin before I finalize DXF export?',
        pointRef: 110,
        createdAt: now - 28 * 60 * 1000
      },
      {
        id: 'msg_5',
        channelId: 'ch_dispatch',
        sender: 'A. Rivera (Field)',
        text: 'Rover battery #2 swapped at noon. Returning total station to bay 3 after Oakridge wrap-up.',
        pointRef: null,
        createdAt: now - 5 * hr
      }
    ]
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
            linework: Array.isArray(p.linework) ? p.linework : [],
            notes: Array.isArray(p.notes) ? p.notes : [],
            cadLayers: Array.isArray(p.cadLayers) ? p.cadLayers : [],
            cadEntities: Array.isArray(p.cadEntities) ? p.cadEntities : [],
            cadOverlays: Array.isArray(p.cadOverlays) ? p.cadOverlays : [],
            fieldBook: mergeFieldBook(p.fieldBook, p)
          }));
          parsed.crewMembers = Array.isArray(parsed.crewMembers) ? parsed.crewMembers : [];
          parsed.channels = Array.isArray(parsed.channels) ? parsed.channels : [];
          parsed.messages = Array.isArray(parsed.messages) ? parsed.messages : [];
          parsed.ditfa = mergeDitfaState(parsed.ditfa);
          parsed.onedrive = mergeOneDriveState(parsed.onedrive);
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

  function save() {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota errors
    }
  }

  function notify() {
    for (const fn of listeners) {
      fn(state);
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
    } else {
      project.fieldBook = mergeFieldBook(project.fieldBook, project);
    }
    return project.fieldBook;
  }

  function updateFieldBook(patch, projectId = state.activeProjectId) {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return null;
    const current = mergeFieldBook(project.fieldBook, project);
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
    save();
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
      layer: patch.layer !== undefined ? String(patch.layer).trim() : current.layer
    };
    project.points[idx] = updated;
    project.points.sort((a, b) => Number(a.number) - Number(b.number));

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

    let addedLinework = 0;
    for (const lw of linework) {
      if (!Array.isArray(lw.pointNumbers) || lw.pointNumbers.length < 2) continue;
      project.linework = [
        ...(project.linework || []),
        {
          id: lw.id || makeId('lw'),
          name: String(lw.name || `Imported Line ${project.linework.length + 1}`).trim(),
          layer: String(lw.layer || 'Boundary').trim(),
          closed: Boolean(lw.closed),
          pointNumbers: lw.pointNumbers.map((n) => Number(n))
        }
      ];
      addedLinework++;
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

  function sendMessage({ channelId = state.activeChannelId, sender = state.senderIdentity, text, pointRef = null }) {
    const cleanText = String(text || '').trim();
    if (!cleanText) return null;
    const msg = {
      id: makeId('msg'),
      channelId,
      sender: String(sender || state.senderIdentity).trim(),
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
    state.ditfa = mergeDitfaState(state.ditfa);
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
      createdAt: Date.now()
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
    } else if (rec.lastSeenAt >= (Number(list[idx].lastSeenAt) || 0)) {
      const next = [...list];
      next[idx] = { ...list[idx], ...rec };
      state.syncedDevices = next;
    } else {
      return list[idx];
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
      existing.role = cleanRole || existing.role;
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
      channels: JSON.parse(JSON.stringify(state.channels || [])),
      messages: JSON.parse(JSON.stringify(state.messages || [])),
      projects: JSON.parse(JSON.stringify(state.projects || []))
    };
  }

  function applySyncEnvelope(envelope) {
    if (!envelope || typeof envelope !== 'object') {
      return { projectsChanged: 0, addedChannels: 0, addedMessages: 0, devicesMerged: 0 };
    }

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
      devicesMerged
    };
  }

  // --- Microsoft OneDrive Config (non-secret; OAuth tokens stored separately) ---
  function getOneDriveConfig() {
    state.onedrive = mergeOneDriveState(state.onedrive);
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
    bulkImportData,
    toggleCadLayer,
    clearCadOverlay,
    clearAllCadData,
    getCadSummary,
    addLinework,
    updateLinework,
    deleteLinework,
    setActiveChannel,
    markChannelRead,
    setSenderIdentity,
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
