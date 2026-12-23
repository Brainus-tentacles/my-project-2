/**
 * Spatial & semantic reasoning engine for surveying auto-linework.
 * Analyzes point codes, geometry, parallel corridors (roads, sidewalks, curbs),
 * gaps, turn continuity, polygon closure, and self-intersections to propose
 * explainable linework with confidence scores.
 *
 * Pure ESM with zero DOM or external dependencies (100% offline).
 */

import {
  computeDistance2D,
  computePolygonArea,
  computePolylineLength
} from './geo.js';
import { extractPointCodeKey, getCodeColor } from './codeLinework.js';
import {
  CIVIL_DESIGN_STANDARDS,
  analyzeCivilDesignAssociations,
  classifyCivilRole,
  explainGapWithContext,
  guessUnknownCodeFromContext,
  isCurbRole,
  isGateRole,
  splitFenceAtGates
} from './civilDesignRules.js';

export { CIVIL_DESIGN_STANDARDS, classifyCivilRole };

export const FEATURE_CATEGORIES = {
  road: {
    id: 'road',
    label: 'Road / Curb',
    shortLabel: 'Road',
    icon: '🛣️',
    layer: 'Road',
    color: '#EA580C',
    defaultClosed: false,
    minGapSplitFt: 65,
    parallelSplit: { enabled: true, minWidth: 6, maxWidth: 80, labelA: 'Side A', labelB: 'Side B', pairLabel: 'Road Corridor' },
    patterns: [
      /^(EOP|EP|EA|EOA|AC|ASPH|ASPHALT|PAV|PVMT|PAVED|PVD|EDGE|ROAD|RD|CL|CNTR|CENTER|CENT|CNTRLN|BOC|BC|BCURB|BKCURB|TC|TOC|TOPCURB|TCURB|VC|VCURB|BARR|BARRIERCRB|FC|FOC|FACECURB|CURBFACE|CURB|CRB|CG|CRBGUT|CURBGUT|HDRCURB|HEADER|FL|GUT|GUTR|GUTTER|INVGUT|LIP|LOG|LIPGUT|ELIP|RC|ROLLED|MOUNT|MNTCRB|VALLEY|VGUT|DROP|DCURB|DROPCURB|CURBCUT|CCUT|DEPR|DEPCRB|CR|CURBRET|RETURN|RETCRB|FILLET|RADIUS|SHLD|SHLDR|SHOULDER|EOG|EG|GRVL|GRAVEL|DW|DWY|DRWY|DRIVE|DRIVEWAY|ALLEY|APRN|APRON|FLR|FLARE|TRN|TURN|STRP|STRIPE|FOG|FOGLN|DY|DBL|YELLOW|WHITE|STOPBAR|STLN|STOPLINE|SBAR|LANE|MED|MEDIAN|ISLAND|ISL|GORE|SPLITTER)$/
    ]
  },
  sidewalk: {
    id: 'sidewalk',
    label: 'Sidewalk / Path',
    shortLabel: 'Sidewalk',
    icon: '🚶',
    layer: 'Road',
    color: '#0D9488',
    defaultClosed: false,
    minGapSplitFt: 40,
    parallelSplit: { enabled: true, minWidth: 2.5, maxWidth: 16, labelA: 'Edge A', labelB: 'Edge B', pairLabel: 'Sidewalk Corridor' },
    patterns: [
      /^(SW|SDWK|SWK|SIDEWALK|WALK|WLK|WALKWAY|CONCWALK|MUP|SHAREDPATH|GREENWAY|EC|EOC|EOCONC|CONC|CONCRETE|CONCPAD|PATH|TRL|TRAIL|BIKE|BIKELN|BIKEPATH|ADA|RAMP|CRAMP|CURBRAMP|DWS|DOME|DTR|TRUNC|TACTILE|LANDING|LDG|STEP|STEPS|STAIR|STAIRS|BOARDWALK)$/
    ]
  },
  crosswalk: {
    id: 'crosswalk',
    label: 'Crosswalk / Crossing',
    shortLabel: 'Crosswalk',
    icon: '🦓',
    layer: 'Road',
    color: '#D97706',
    defaultClosed: false,
    minGapSplitFt: 28,
    parallelSplit: { enabled: true, minWidth: 5.5, maxWidth: 18, labelA: 'Stripe A', labelB: 'Stripe B', pairLabel: 'Crosswalk Corridor' },
    patterns: [
      /^(CROSSWALK|XWALK|XWLK|XW|CWK|CWLK|CWALK|ZEBRA|LADDER|CONTXWK|PEDXING|XING)$/
    ]
  },
  building: {
    id: 'building',
    label: 'Building / Structure',
    shortLabel: 'Building',
    icon: '🏠',
    layer: 'Boundary',
    color: '#181615',
    defaultClosed: true,
    minGapSplitFt: 55,
    parallelSplit: { enabled: false },
    patterns: [
      /^(BLDG|BLD|BUILDING|HOUSE|HSE|HOME|GAR|GARAGE|SHED|BARN|DECK|PATIO|PORCH|PRCH|FOUND|FNDTN|SLAB|PAD|CANOPY|AWNING|STOOP|STR|STRUCT|POOL|ROOF|OH|OVERHANG|CARPORT|OUTBLDG|FOUNDATION)$/
    ]
  },
  boundary: {
    id: 'boundary',
    label: 'Boundary / Parcel',
    shortLabel: 'Boundary',
    icon: '📐',
    layer: 'Boundary',
    color: '#4E3BC9',
    defaultClosed: true,
    minGapSplitFt: 120,
    parallelSplit: { enabled: false },
    patterns: [
      /^(BNDRY|BND|BOUNDARY|PROP|PL|LOT|PARCEL|ROW|RWLINE|ESMT|EASE|EASEMENT|SETBACK|SB|COR|CORNER|IPF|FIP|IPS|SIP|IRF|FIR|IRS|SIR|IR|IP|RBF|FRB|RBS|SRB|PIN|MON|MONF|FMON|MONS|SMON|MONUMENT|CM|FCM|CMF|CMS|SCM|CONCMON|PRM|PRMF|FPRM|PCP|PCPF|FPCP|REBAR|PLINE)$/
    ]
  },
  fence: {
    id: 'fence',
    label: 'Fence / Wall',
    shortLabel: 'Fence / Wall',
    icon: '🧱',
    layer: 'Boundary',
    color: '#7C3AED',
    defaultClosed: false,
    minGapSplitFt: 48,
    parallelSplit: { enabled: false },
    patterns: [
      /^(FNC|FENCE|FNCLN|FENCELN|CLF|CF|CHAINLINK|CHAIN|CHLK|WF|BF|PF|WOODFNC|BOARD|PRIVACY|PICKET|SPLITRAIL|SRF|POSTRAIL|PR|WI|WIF|IRON|IRONFNC|ALUM|STEEL|ORNAMENTAL|BARBED|BWF|BARB|WIRE|FIELD|FF|SF|SILT|SILTFNC|VF|VINYL|PVCFNC|GATE|GT|DGT|DGATE|PGATE|PEDGATE|SWGATE|SGATE|SLGATE|DRIVEGATE|WALL|RW|RET|RETWALL|RETAIN|BLK|BLOCK|CMU|BRICK|STONE|SEA|SEAWALL|BW|WINGWALL|WW|HEADWALL|HW|HEDGE|HDG|BARRIER|GUARD|GUARDRAIL|GR|GRD|GBAR|KRAIL|JERSEY|MBBR|CABLEBAR|RAIL|RAILING|HANDRAIL|HR|HRAIL|PARAPET)$/
    ]
  },
  utility: {
    id: 'utility',
    label: 'Utility Line',
    shortLabel: 'Utility',
    icon: '🔧',
    layer: 'Utility',
    color: '#2563EB',
    defaultClosed: false,
    minGapSplitFt: 130,
    parallelSplit: { enabled: false },
    patterns: [
      /^(SD|STM|STRM|STORM|SS|SAN|SEW|SEWER|WM|WTR|WATER|FM|FORCEMAIN|GAS|NGAS|FO|FIBER|FBR|ELEC|ELC|UG|UGE|UGT|OHW|OHE|OHU|TEL|PHONE|CATV|CABLE|COMM|IRR|IRRIG|CULV|CULVERT|PIPE|DRAIN|TILE|TRENCH|UTIL|LINE|CONDUIT|DUCT|RCP|CMP|MP|PP|POLY|HDPE|PVC|DIP|VCP|CIP|CSP|CPP|PE|ABS|SLPP|ARCH|BOXC)$/i
    ]
  },
  drainage: {
    id: 'drainage',
    label: 'Drainage / Breakline',
    shortLabel: 'Breakline',
    icon: '💧',
    layer: 'Topo',
    color: '#0284C7',
    defaultClosed: false,
    minGapSplitFt: 65,
    parallelSplit: { enabled: true, minWidth: 3, maxWidth: 65, labelA: 'Bank A', labelB: 'Bank B', pairLabel: 'Channel / Ditch' },
    patterns: [
      /^(DITCH|DTCH|SWALE|SWL|CRK|CREEK|STREAM|RIVER|CHANNEL|CHAN|BANK|TOP|TB|TOB|TOE|BS|BOS|CREST|BERM|RIDGE|GULLY|SLOPE|BREAK|BRK|BRKLN|WET|WETLAND|POND|SHORE|OHWM)$/
    ]
  },
  'point-only': {
    id: 'point-only',
    label: 'Point Only (Skip)',
    shortLabel: 'Point Only',
    icon: '📍',
    layer: 'Topo',
    color: '#64748B',
    defaultClosed: false,
    minGapSplitFt: Infinity,
    parallelSplit: { enabled: false },
    patterns: [
      /^(BM|CP|TBM|GPS|CTRL|CONTROL|HUB|TACK|STA|NAIL|PK|TREE|TR|OAK|PINE|PALM|MAPLE|BIRCH|STUMP|SHRUB|BUSH|GS|SPOT|SHOT|NG|FG|TOPO|ELEV|MH|SMH|SDMH|SSMH|CB|DI|INLET|GRATE|FH|HYD|HYDRANT|WV|GV|WVLV|GVLV|VALVE|VLV|UP|LP|POLE|LIGHT|LGT|GUY|ANCH|SIGN|SGN|MB|MAIL|MAILBOX|BOX|JBOX|PED|PEDESTAL|METER|MTR|WMET|GMET|EMET|GMTR|CO|CLEANOUT|BOLLARD|BOL|BENCH|POST|WELL|SEPTIC|TANK|ACUNIT|HVAC|XFMR|TFMR|TRANS|UNCODED|SRCH|SEARCH|SRCHTIE|SRCH_TIE|SCH|STIE|STIES|FOMK|FMK|FOB|FOCB|FOJB|FOHH|FOPED|ECB|UGECB|EJB|EHH|EPED|EBOX|ECAB|ELMK|EMK|GLM|GMK|GJB|GRSR|WMK|WTMK|WBOX|TMK|TELMK|TJB|THH|TPED|TBOX|TVB|CATVB|CPED|CBOX|SBOX|UGEMK|UGFMK|UGGMK|UGTMK|UGWMK|UGB|UTMK|UTILMK|UTILBOX|PMK|SMK|SDMK|SSMK|HH|PULLBOX|PB|SWBOX|XBOX|PBOX|RSR|RISER)$/
    ]
  },
  generic: {
    id: 'generic',
    label: 'General Feature',
    shortLabel: 'Feature',
    icon: '➖',
    layer: 'Topo',
    color: '#6D28D9',
    defaultClosed: false,
    minGapSplitFt: 60,
    parallelSplit: { enabled: true, minWidth: 3, maxWidth: 60, labelA: 'Side A', labelB: 'Side B', pairLabel: 'Parallel Pair' },
    patterns: []
  }
};

export const REASONER_PRESETS = [
  { id: 'all', label: 'All Features', prompt: '' },
  { id: 'roads-sidewalks', label: 'Roads & Sidewalks', prompt: 'roads, crosswalks, and sidewalks only' },
  { id: 'roads', label: 'Roads & Curbs', prompt: 'roads and curbs only, include centerlines' },
  { id: 'sidewalks', label: 'Sidewalks & Crosswalks', prompt: 'sidewalks and crosswalks only' },
  { id: 'fences', label: 'Fences & Boundary', prompt: 'fences and boundary only' },
  { id: 'structures', label: 'Buildings & Boundary', prompt: 'buildings and boundary, close polygons' },
  { id: 'utilities', label: 'Utilities', prompt: 'utilities only' }
];

const SIDE_MODIFIERS = {
  L: 'L', LT: 'L', LEFT: 'L',
  R: 'R', RT: 'R', RIGHT: 'R',
  N: 'N', NORTH: 'N',
  S: 'S', SOUTH: 'S',
  E: 'E', EAST: 'E',
  W: 'W', WEST: 'W'
};

const F2F_CONTROL_TOKENS = new Set([
  'ST', 'BEG', 'BEGIN', 'START', 'B',
  'END', 'E',
  'CLOSE', 'CLS', 'CL',
  'PC', 'PT', 'OC'
]);

const GAP_SENSITIVITY_FACTOR = {
  tight: 2.4,
  balanced: 3.6,
  loose: 5.5
};

const PIPE_CODES_REGEX = /^(RCP|CMP|MP|PP|POLY|HDPE|PVC|DIP|VCP|CIP|CSP|CPP|PE|ABS|SLPP|ARCH|BOXC|CULV|CULVERT|PIPE)$/;

const SEARCH_TIE_REGEX = /^(SRCH|SEARCH|SRCHTIE|SRCH_TIE|SRCH-TIE|SCH|STIE|S_TIE|S-TIE|STIES)$/;

const BOUNDARY_MONUMENT_REGEX = /^(IPF|FIP|IPS|SIP|IRF|FIR|IRS|SIR|IR|IP|RBF|FRB|RBS|SRB|PIN|MON|MONF|FMON|MONS|SMON|MONUMENT|CM|FCM|CMF|CMS|SCM|CONCMON|PRM|PRMF|FPRM|PCP|PCPF|FPCP|REBAR)$/;

const IRON_MONUMENT_REGEX = /^(IPF|FIP|IPS|SIP|IRF|FIR|IRS|SIR|IR|IP|RBF|FRB|RBS|SRB|PIN|REBAR)$/;

const UTILITY_POINT_ONLY_REGEX = /^(FOMK|FMK|FOB|FOCB|FOJB|FOHH|FOPED|ECB|UGECB|EJB|EHH|EPED|EBOX|ECAB|ELMK|EMK|GLM|GMK|GJB|GMTR|GVLV|GRSR|WMK|WTMK|WBOX|WMET|GMET|EMET|TMK|TELMK|TJB|THH|TPED|TBOX|TVB|CATVB|CPED|CBOX|SBOX|UGEMK|UGFMK|UGGMK|UGTMK|UGWMK|UGB|UTMK|UTILMK|UTILBOX|PMK|SMK|SDMK|SSMK|HH|PULLBOX|PB|SWBOX|XBOX|PBOX|VLV|WV|GV|WVLV|VALVE|MTR|METER|RSR|RISER|MH|SMH|SDMH|SSMH|CB|DI|INLET|GRATE|FH|HYD|HYDRANT|CO|CLEANOUT|JBOX|BOX|PED|PEDESTAL|XFMR|TFMR|TRANS)$/;

const KNOWN_CODE_MEANINGS = {
  // Search Ties & Check Shots (point-only)
  SRCH: 'Search Tie',
  SEARCH: 'Search Tie',
  SRCHTIE: 'Search Tie',
  SRCH_TIE: 'Search Tie',
  SCH: 'Search Tie',
  STIE: 'Search Tie',
  STIES: 'Search Tie',
  // Boundary Monuments & Irons
  IRF: 'Iron Rod Found',
  FIR: 'Found Iron Rod',
  IRS: 'Iron Rod Set',
  SIR: 'Set Iron Rod',
  IR: 'Iron Rod',
  IPF: 'Iron Pipe Found',
  FIP: 'Found Iron Pipe',
  IPS: 'Iron Pipe Set',
  SIP: 'Set Iron Pipe',
  IP: 'Iron Pipe / Pin',
  RBF: 'Rebar Found',
  FRB: 'Found Rebar',
  RBS: 'Rebar Set',
  SRB: 'Set Rebar',
  REBAR: 'Rebar',
  PIN: 'Iron Pin',
  FCM: 'Found Concrete Monument',
  CMF: 'Concrete Monument Found',
  CM: 'Concrete Monument',
  CMS: 'Concrete Monument Set',
  SCM: 'Set Concrete Monument',
  CONCMON: 'Concrete Monument',
  MON: 'Monument',
  MONF: 'Monument Found',
  FMON: 'Found Monument',
  MONS: 'Monument Set',
  SMON: 'Set Monument',
  PRM: 'Permanent Reference Monument',
  PRMF: 'Permanent Reference Monument Found',
  FPRM: 'Found Permanent Reference Monument',
  PCP: 'Permanent Control Point',
  PCPF: 'Permanent Control Point Found',
  FPCP: 'Found Permanent Control Point',
  // Roads, Pavement & Concrete
  EA: 'Edge of Asphalt',
  EOA: 'Edge of Asphalt',
  EOP: 'Edge of Pavement',
  EP: 'Edge of Pavement',
  EC: 'Edge of Concrete',
  EOC: 'Edge of Concrete',
  EOCONC: 'Edge of Concrete',
  CONC: 'Concrete',
  EOG: 'Edge of Gravel',
  EG: 'Edge of Gravel',
  BOC: 'Back of Curb',
  BC: 'Back of Curb',
  TC: 'Top of Curb',
  TOC: 'Top of Curb',
  FC: 'Face of Curb',
  FOC: 'Face of Curb',
  CG: 'Curb & Gutter',
  CRB: 'Curb',
  LIP: 'Lip of Gutter',
  RC: 'Rolled Curb',
  VC: 'Vertical Curb',
  DROP: 'Dropped Curb / Cut',
  CURBCUT: 'Curb Cut',
  CR: 'Curb Return / Radius',
  FL: 'Flowline',
  GUT: 'Gutter',
  CL: 'Centerline',
  SHLD: 'Shoulder',
  SHLDR: 'Shoulder',
  MED: 'Median / Island',
  STOPBAR: 'Stop Bar',
  SW: 'Sidewalk',
  SDWK: 'Sidewalk',
  SWK: 'Sidewalk',
  RAMP: 'ADA Curb Ramp',
  ADA: 'ADA Curb Ramp',
  DWS: 'Detectable Warning Surface',
  XWALK: 'Crosswalk',
  CROSSWALK: 'Crosswalk',
  CWK: 'Crosswalk',
  ZEBRA: 'Continental Crosswalk',
  DWY: 'Driveway',
  APRN: 'Apron',
  // Fences & Walls
  FNC: 'Fence',
  CLF: 'Chain-Link Fence',
  WF: 'Wood Fence',
  BF: 'Board Fence',
  PF: 'Privacy Fence',
  VF: 'Vinyl Fence',
  GATE: 'Gate',
  GT: 'Gate',
  RW: 'Retaining Wall',
  GR: 'Guardrail',
  // Pipes
  RCP: 'Reinforced Concrete Pipe',
  CMP: 'Corrugated Metal Pipe',
  MP: 'Metal Pipe',
  PP: 'Plastic Pipe',
  POLY: 'Polyethylene Pipe',
  HDPE: 'HDPE Pipe',
  PVC: 'PVC Pipe',
  DIP: 'Ductile Iron Pipe',
  VCP: 'Vitrified Clay Pipe',
  CIP: 'Cast Iron Pipe',
  CSP: 'Corrugated Steel Pipe',
  CPP: 'Corrugated Plastic Pipe',
  PE: 'Polyethylene Pipe',
  ABS: 'ABS Pipe',
  SLPP: 'Smooth-Lined Plastic Pipe',
  ARCH: 'Arch Pipe',
  BOXC: 'Box Culvert',
  CULV: 'Culvert',
  CULVERT: 'Culvert',
  PIPE: 'Pipe',
  // Utility Point Markers & Boxes (typically no linework)
  FOMK: 'Fiber Optic Marker',
  FMK: 'Fiber Optic Marker',
  FOB: 'Fiber Optic Box',
  FOCB: 'Fiber Optic Control Box',
  FOJB: 'Fiber Optic Junction Box',
  FOHH: 'Fiber Optic Handhole',
  FOPED: 'Fiber Optic Pedestal',
  ECB: 'Electric Control Box',
  UGECB: 'Underground Electric Control Box',
  EJB: 'Electric Junction Box',
  EHH: 'Electric Handhole',
  EPED: 'Electric Pedestal',
  EBOX: 'Electric Box',
  ECAB: 'Electric Cabinet',
  ELMK: 'Electric Line Marker',
  EMK: 'Electric Marker',
  GLM: 'Gas Line Marker',
  GMK: 'Gas Marker',
  GJB: 'Gas Junction Box',
  GMTR: 'Gas Meter',
  GVLV: 'Gas Valve',
  GRSR: 'Gas Riser',
  WMK: 'Water Line Marker',
  WTMK: 'Water Line Marker',
  WBOX: 'Water Box / Vault',
  TMK: 'Telephone Marker',
  TELMK: 'Telephone Marker',
  TJB: 'Telephone Junction Box',
  THH: 'Telephone Handhole',
  TPED: 'Telephone Pedestal',
  TBOX: 'Telephone Box',
  TVB: 'Cable TV Box',
  CATVB: 'Cable TV Box',
  CPED: 'Communications Pedestal',
  CBOX: 'Communications Box',
  SBOX: 'Sewer / Storm Box',
  UGEMK: 'Underground Electric Marker',
  UGFMK: 'Underground Fiber Marker',
  UGGMK: 'Underground Gas Marker',
  UGTMK: 'Underground Telecom Marker',
  UGWMK: 'Underground Water Marker',
  UGB: 'Underground Utility Box',
  UTMK: 'Utility Marker',
  UTILMK: 'Utility Marker',
  UTILBOX: 'Utility Box',
  PMK: 'Pipe Marker',
  SMK: 'Sewer Marker',
  SDMK: 'Storm Drain Marker',
  SSMK: 'Sanitary Sewer Marker',
  HH: 'Handhole',
  PB: 'Pull Box',
  PULLBOX: 'Pull Box',
  SWBOX: 'Switch Box',
  XBOX: 'Utility Box',
  PBOX: 'Power Box',
  RSR: 'Utility Riser',
  RISER: 'Utility Riser',
  VLV: 'Valve',
  WVLV: 'Water Valve',
  MH: 'Manhole',
  SMH: 'Sanitary Manhole',
  SDMH: 'Storm Drain Manhole',
  SSMH: 'Sanitary Sewer Manhole',
  CB: 'Catch Basin',
  DI: 'Drop Inlet',
  FH: 'Fire Hydrant',
  CO: 'Cleanout',
  XFMR: 'Transformer',
  TFMR: 'Transformer',
  TRANS: 'Transformer'
};

export function getCodeMeaning(baseCode = '') {
  const key = String(baseCode || '').trim().toUpperCase().replace(/\d+$/, '');
  return KNOWN_CODE_MEANINGS[key] || '';
}

function stripPipeSizePrefix(token = '') {
  const m = String(token || '').trim().toUpperCase().match(/^(\d+(?:\.\d+)?)(?:"|IN|INCH|FT)?[-_]?([A-Z][A-Z0-9_-]*)$/);
  if (m && PIPE_CODES_REGEX.test(m[2].replace(/\d+$/, ''))) {
    return { size: m[1], code: m[2] };
  }
  return { size: null, code: String(token || '').trim().toUpperCase() };
}

function extractLbNumber(text = '') {
  const m = String(text || '').trim().toUpperCase().match(/(?:^|[\s\-_/+])LB[\s#\-_]*(\d{1,6})(?=$|[\s\-_/+A-Z])/);
  return m ? m[1] : null;
}

function normalizeLbToken(token = '') {
  const m = String(token || '').trim().toUpperCase().match(/^LB[#\-_]*(\d{1,6})$/);
  return m ? `LB${m[1]}` : null;
}

/**
 * Split a survey code string into individual component codes when it uses
 * `+` combo notation (e.g., "EA+EC" -> ["EA", "EC"], "B EA1+EC2 ST" -> ["EA1", "EC2"],
 * "18\" RCP+CB" -> ["18RCP", "CB"], "LB 6845" -> ["LB6845"]). Non-combo strings return a single element.
 */
export function parseCodeCombo(rawCode = '') {
  const cleaned = String(rawCode ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!cleaned) return [];

  if (!cleaned.includes('+')) {
    const tokens = cleaned.split(' ');
    // Handle size + pipe form like `18" RCP` or `24 CMP`, and `LB 6845` / `LB# 6845`
    if (tokens.length >= 2) {
      let startIdx = F2F_CONTROL_TOKENS.has(tokens[0]) ? 1 : 0;
      if (startIdx + 1 < tokens.length) {
        const firstTok = tokens[startIdx];
        const nextTok = tokens[startIdx + 1];
        // LB #### capped iron rod
        if (/^LB#?$/.test(firstTok) && /^\d{1,6}$/.test(nextTok)) {
          return [`LB${nextTok}`];
        }
        const sizeTok = firstTok.replace(/["']/g, '');
        const nextBase = nextTok.replace(/[-_](L|R|LT|RT|LEFT|RIGHT|N|S|E|W)$/i, '').replace(/\d+$/, '');
        if (/^\d+(?:\.\d+)?(?:IN|INCH)?$/.test(sizeTok) && PIPE_CODES_REGEX.test(nextBase)) {
          return [`${sizeTok.replace(/(?:IN|INCH)$/, '')}${nextTok}`];
        }
      }
    }
    const singleKey = extractPointCodeKey(cleaned, 'string');
    const lbNorm = normalizeLbToken(singleKey);
    return [lbNorm || singleKey];
  }

  // Split on `+` and clean each component
  const parts = cleaned.split('+').map((s) => s.trim()).filter(Boolean);
  const out = [];
  const seen = new Set();

  for (const part of parts) {
    const tokens = part.split(' ').filter(Boolean);
    if (tokens.length === 0) continue;
    let idx = 0;
    while (idx < tokens.length - 1 && F2F_CONTROL_TOKENS.has(tokens[idx])) idx++;
    let primary = tokens[idx];
    // Combine pipe size token + pipe code, or `LB` + license number inside a combo
    if (idx + 1 < tokens.length) {
      const nextTok = tokens[idx + 1];
      if (/^LB#?$/.test(primary) && /^\d{1,6}$/.test(nextTok)) {
        primary = `LB${nextTok}`;
      } else {
        const sizeTok = primary.replace(/["']/g, '');
        const nextBase = nextTok.replace(/[-_](L|R|LT|RT|LEFT|RIGHT|N|S|E|W)$/i, '').replace(/\d+$/, '');
        if (/^\d+(?:\.\d+)?(?:IN|INCH)?$/.test(sizeTok) && PIPE_CODES_REGEX.test(nextBase)) {
          primary = `${sizeTok.replace(/(?:IN|INCH)$/, '')}${nextTok}`;
        }
      }
    }
    // Strip trailing F2F punctuation
    primary = primary.replace(/[,;]+$/, '').trim();
    const lbNorm = normalizeLbToken(primary);
    if (lbNorm) primary = lbNorm;
    if (!primary || F2F_CONTROL_TOKENS.has(primary)) continue;
    if (!seen.has(primary)) {
      seen.add(primary);
      out.push(primary);
    }
  }

  return out.length > 0 ? out : [extractPointCodeKey(cleaned, 'string')];
}

export function normalizeLearnedCodeKey(rawCode = '') {
  const cleaned = String(rawCode ?? '').trim().toUpperCase();
  if (!cleaned) return '';
  const stringKey = extractPointCodeKey(cleaned, 'string');
  const withoutSize = stripPipeSizePrefix(stringKey).code;
  const baseRaw = withoutSize.replace(/[-_](L|R|LT|RT|LEFT|RIGHT|N|S|E|W)$/i, '');
  return baseRaw.replace(/\d+$/, '') || baseRaw;
}

function buildLearnedCodeMap(learnedCodes) {
  const map = new Map();
  if (!learnedCodes) return map;
  const entries = learnedCodes instanceof Map
    ? Array.from(learnedCodes.values())
    : Array.isArray(learnedCodes)
      ? learnedCodes
      : typeof learnedCodes === 'object'
        ? Object.values(learnedCodes)
        : [];
  for (const entry of entries) {
    if (!entry || !entry.code || !entry.categoryId) continue;
    if (!FEATURE_CATEGORIES[entry.categoryId]) continue;
    const key = String(entry.code).trim().toUpperCase();
    if (!key) continue;
    map.set(key, entry);
  }
  return map;
}

/**
 * Classify a single survey code token (or `+` combo code) into a semantic feature category.
 * Checks user-learned codes first so taught codes persist and override defaults.
 */
export function classifyPointCode(rawCode = '', layerHint = '', learnedCodes = null) {
  const cleaned = String(rawCode ?? '').trim().toUpperCase();
  if (!cleaned) {
    return { category: FEATURE_CATEGORIES['point-only'], baseCode: 'UNCODED', stringKey: 'UNCODED', side: null, hasExplicitString: false, confidence: 0.9, isLearned: false, isUnknown: false, isCombo: false, comboCodes: [], isPipe: false, isUtilityPoint: false, codeMeaning: '', learnedEntry: null, reason: 'Uncoded point' };
  }

  const learnedMap = learnedCodes instanceof Map ? learnedCodes : buildLearnedCodeMap(learnedCodes);

  // If this is a `+` combo code (e.g., "EA+EC"), honor an exact learned combo override first;
  // otherwise classify each component and return a combo summary.
  if (cleaned.includes('+')) {
    const exactCombo = learnedMap.get(cleaned.replace(/\s+/g, ''));
    if (!exactCombo) {
      const comboTokens = parseCodeCombo(cleaned);
      if (comboTokens.length >= 2) {
        const parts = comboTokens.map((tok) => classifyPointCode(tok, layerHint, learnedMap));
        const primary = parts.find((p) => p.category.id !== 'point-only' && !p.isUnknown)
          || parts.find((p) => p.category.id !== 'point-only')
          || parts[0];
        const labelText = parts
          .map((p) => p.codeMeaning || p.learnedEntry?.label || p.baseCode)
          .join(' + ');
        return {
          ...primary,
          stringKey: comboTokens.join('+'),
          isCombo: true,
          comboCodes: parts.map((p) => p.baseCode),
          comboTokens,
          comboParts: parts,
          isUnknown: parts.some((p) => p.isUnknown),
          reason: `Recognized combo "${comboTokens.join('+')}" — ${labelText}`
        };
      }
    }
  }

  const singleTokens = parseCodeCombo(cleaned);
  const rawPrimaryKey = singleTokens[0] || extractPointCodeKey(cleaned, 'string');
  const sizeParsed = stripPipeSizePrefix(rawPrimaryKey);
  const stringKey = sizeParsed.code;
  const pipeSize = sizeParsed.size;
  const baseRaw = stringKey.replace(/[-_](L|R|LT|RT|LEFT|RIGHT|N|S|E|W)$/i, '');
  const baseCode = baseRaw.replace(/\d+$/, '') || baseRaw;
  const hasExplicitDigits = /\d+$/.test(baseRaw) && baseCode !== baseRaw;
  const meaningDefault = getCodeMeaning(baseCode);

  // Detect explicit side suffix or second token (e.g., "EOP-L", "EOP LT", "SW R")
  let side = null;
  const suffixMatch = stringKey.match(/[-_](L|R|LT|RT|LEFT|RIGHT|N|S|E|W)$/i);
  if (suffixMatch) {
    side = SIDE_MODIFIERS[suffixMatch[1].toUpperCase()] || null;
  } else {
    const tokens = cleaned.split(/\s+/);
    for (let i = 1; i < Math.min(tokens.length, 4); i++) {
      const tok = tokens[i].replace(/[^A-Z]/g, '');
      if (SIDE_MODIFIERS[tok] && !F2F_CONTROL_TOKENS.has(tok)) {
        side = SIDE_MODIFIERS[tok];
        break;
      }
    }
  }

  // Check user-learned codes first (exact string key, then base code, then raw stripped token)
  if (learnedMap.size > 0) {
    const compactRaw = cleaned.replace(/\s+/g, '');
    const learned = learnedMap.get(compactRaw) || learnedMap.get(stringKey) || learnedMap.get(baseCode) || learnedMap.get(baseRaw);
    if (learned && FEATURE_CATEGORIES[learned.categoryId]) {
      const cat = FEATURE_CATEGORIES[learned.categoryId];
      const meaning = String(learned.label || '').trim() || meaningDefault;
      return {
        category: cat,
        baseCode,
        stringKey,
        side,
        hasExplicitString: hasExplicitDigits || Boolean(side),
        confidence: 0.96,
        isLearned: true,
        isUnknown: false,
        isCombo: false,
        comboCodes: [],
        isPipe: cat.id === 'utility' && PIPE_CODES_REGEX.test(baseCode),
        isUtilityPoint: cat.id === 'point-only' && UTILITY_POINT_ONLY_REGEX.test(baseCode),
        codeMeaning: meaning,
        learnedEntry: learned,
        reason: meaning
          ? `Learned "${learned.code}" (${meaning}) as ${cat.label}`
          : `Learned "${learned.code}" as ${cat.label}`
      };
    }
  }

  // Special case: "PP POLE" / "PP GUY" / "PP POWER" stays a power pole (point-only),
  // while bare "PP", "PP1", "18 PP", "12\" PP" is Plastic Pipe (utility).
  if (baseCode === 'PP' && /\b(POLE|PWR|POWER|LIGHT|GUY)\b/.test(cleaned)) {
    return {
      category: FEATURE_CATEGORIES['point-only'],
      baseCode,
      stringKey,
      side,
      hasExplicitString: hasExplicitDigits || Boolean(side),
      confidence: 0.92,
      isLearned: false,
      isUnknown: false,
      isCombo: false,
      comboCodes: [],
      isPipe: false,
      isUtilityPoint: true,
      codeMeaning: 'Power Pole',
      learnedEntry: null,
      reason: `Recognized "${cleaned}" as Power Pole (point-only)`
    };
  }

  // Exact/pattern match on baseCode
  const lbNumber = extractLbNumber(cleaned);
  const order = ['point-only', 'road', 'crosswalk', 'sidewalk', 'building', 'boundary', 'fence', 'utility', 'drainage'];
  for (const catId of order) {
    const cat = FEATURE_CATEGORIES[catId];
    if (cat.patterns.some((rx) => rx.test(baseCode))) {
      const civil = classifyCivilRole(baseCode);
      const isPipe = catId === 'utility' && PIPE_CODES_REGEX.test(baseCode);
      const isUtilityPoint = catId === 'point-only' && UTILITY_POINT_ONLY_REGEX.test(baseCode);
      const isSearchTie = catId === 'point-only' && SEARCH_TIE_REGEX.test(baseCode);
      const isBoundaryMonument = catId === 'boundary' && BOUNDARY_MONUMENT_REGEX.test(baseCode);
      const isIron = catId === 'boundary' && IRON_MONUMENT_REGEX.test(baseCode);
      const sizeNote = pipeSize ? ` (${pipeSize}" dia)` : '';
      const lbNote = isBoundaryMonument && lbNumber ? ` (LB ${lbNumber})` : '';
      const baseMeaning = meaningDefault || civil?.label || '';
      const fullMeaning = baseMeaning ? `${baseMeaning}${lbNote}` : '';
      const reason = isPipe
        ? `Recognized "${baseCode}"${sizeNote} as ${meaningDefault || 'Pipe'} (Pipe / Utility Line)`
        : isSearchTie
          ? `Recognized "${baseCode}" (Search Tie) as temporary check shot — no linework`
          : isUtilityPoint
            ? `Recognized "${baseCode}"${meaningDefault ? ` (${meaningDefault})` : ''} as Utility Point / Marker — typically no linework`
            : `Recognized "${baseCode}"${fullMeaning ? ` (${fullMeaning})` : ''} as ${cat.label}`;
      return {
        category: cat,
        baseCode,
        stringKey,
        side,
        hasExplicitString: hasExplicitDigits || Boolean(side),
        confidence: 0.92,
        isLearned: false,
        isUnknown: false,
        isCombo: false,
        comboCodes: [],
        isPipe,
        isUtilityPoint,
        isSearchTie,
        isBoundaryMonument,
        isIron,
        lbNumber: isBoundaryMonument ? lbNumber : null,
        pipeSize,
        codeMeaning: fullMeaning,
        civilDomain: civil?.domain || null,
        civilRole: civil?.role || null,
        civilRoleLabel: civil?.label || null,
        learnedEntry: null,
        reason
      };
    }
  }

  // Recognize Licensed Business (LB + number) capped iron rods (e.g. "LB6845", "LB 6845", "LB#6845", "CAP LB 1234")
  if (lbNumber) {
    const lbMeaning = `Iron Rod w/ Cap (LB ${lbNumber})`;
    return {
      category: FEATURE_CATEGORIES.boundary,
      baseCode: baseCode === 'LB' ? 'LB' : baseCode,
      stringKey,
      side,
      hasExplicitString: true,
      confidence: 0.9,
      isLearned: false,
      isUnknown: false,
      isCombo: false,
      comboCodes: [],
      isPipe: false,
      isUtilityPoint: false,
      isSearchTie: false,
      isBoundaryMonument: true,
      isIron: true,
      lbNumber,
      codeMeaning: lbMeaning,
      learnedEntry: null,
      reason: `Recognized "${stringKey}" (${lbMeaning}) as Boundary / Parcel`
    };
  }

  // Secondary check against description tokens (e.g., "MISC SIDEWALK", "CONC WALK", or "18\" RCP CULV")
  const tokens = cleaned.split(/[\s\-_/]+/).filter(Boolean);
  for (const tok of tokens) {
    const stripped = stripPipeSizePrefix(tok).code;
    const tokBase = stripped.replace(/\d+$/, '');
    if (!tokBase) continue;
    for (const catId of order) {
      const cat = FEATURE_CATEGORIES[catId];
      if (cat.patterns.some((rx) => rx.test(tokBase))) {
        const isPipe = catId === 'utility' && PIPE_CODES_REGEX.test(tokBase);
        const isUtilityPoint = catId === 'point-only' && UTILITY_POINT_ONLY_REGEX.test(tokBase);
        const isSearchTie = catId === 'point-only' && SEARCH_TIE_REGEX.test(tokBase);
        const isBoundaryMonument = catId === 'boundary' && BOUNDARY_MONUMENT_REGEX.test(tokBase);
        const isIron = catId === 'boundary' && IRON_MONUMENT_REGEX.test(tokBase);
        const tokMeaning = getCodeMeaning(tokBase);
        return {
          category: cat,
          baseCode,
          stringKey,
          side,
          hasExplicitString: hasExplicitDigits || Boolean(side),
          confidence: 0.78,
          isLearned: false,
          isUnknown: false,
          isCombo: false,
          comboCodes: [],
          isPipe,
          isUtilityPoint,
          isSearchTie,
          isBoundaryMonument,
          isIron,
          lbNumber: isBoundaryMonument ? lbNumber : null,
          codeMeaning: tokMeaning,
          learnedEntry: null,
          reason: isPipe
            ? `Matched pipe keyword "${tokBase}"${tokMeaning ? ` (${tokMeaning})` : ''} inside "${cleaned}"`
            : isSearchTie
              ? `Matched search tie "${tokBase}" inside "${cleaned}" — no linework`
              : isUtilityPoint
                ? `Matched utility point "${tokBase}"${tokMeaning ? ` (${tokMeaning})` : ''} inside "${cleaned}" — typically no linework`
                : `Matched keyword "${tokBase}" inside "${cleaned}" as ${cat.label}`
        };
      }
    }
  }

  // Fallback to layer hint when code is unknown (still flagged isUnknown for review)
  const lyr = String(layerHint || '').trim().toLowerCase();
  if (lyr === 'control') {
    return { category: FEATURE_CATEGORIES['point-only'], baseCode, stringKey, side, hasExplicitString: hasExplicitDigits || Boolean(side), confidence: 0.7, isLearned: false, isUnknown: true, isCombo: false, comboCodes: [], isPipe: false, isUtilityPoint: false, codeMeaning: '', layerSuggested: true, learnedEntry: null, reason: `Unfamiliar code "${baseCode}" on Control layer — assumed point-only` };
  }
  if (lyr === 'road') {
    return { category: FEATURE_CATEGORIES.road, baseCode, stringKey, side, hasExplicitString: hasExplicitDigits || Boolean(side), confidence: 0.65, isLearned: false, isUnknown: true, isCombo: false, comboCodes: [], isPipe: false, isUtilityPoint: false, codeMeaning: '', layerSuggested: true, learnedEntry: null, reason: `Unfamiliar code "${baseCode}" — Layer "Road" suggests road/corridor feature` };
  }
  if (lyr === 'utility') {
    return { category: FEATURE_CATEGORIES.utility, baseCode, stringKey, side, hasExplicitString: hasExplicitDigits || Boolean(side), confidence: 0.65, isLearned: false, isUnknown: true, isCombo: false, comboCodes: [], isPipe: false, isUtilityPoint: false, codeMeaning: '', layerSuggested: true, learnedEntry: null, reason: `Unfamiliar code "${baseCode}" — Layer "Utility" suggests utility run` };
  }
  if (lyr === 'boundary') {
    return { category: FEATURE_CATEGORIES.boundary, baseCode, stringKey, side, hasExplicitString: hasExplicitDigits || Boolean(side), confidence: 0.62, isLearned: false, isUnknown: true, isCombo: false, comboCodes: [], isPipe: false, isUtilityPoint: false, codeMeaning: '', layerSuggested: true, learnedEntry: null, reason: `Unfamiliar code "${baseCode}" — Layer "Boundary" suggests parcel/boundary line` };
  }

  return {
    category: FEATURE_CATEGORIES.generic,
    baseCode,
    stringKey,
    side,
    hasExplicitString: hasExplicitDigits || Boolean(side),
    confidence: 0.5,
    isLearned: false,
    isUnknown: true,
    isCombo: false,
    comboCodes: [],
    isPipe: false,
    isUtilityPoint: false,
    codeMeaning: '',
    layerSuggested: false,
    learnedEntry: null,
    reason: `Unrecognized code "${baseCode}" — reasoned purely from geometry`
  };
}

/**
 * Inspect point geometry & layer hint to propose a helpful starting category
 * for an unfamiliar survey code during the review process.
 */
export function guessUnknownCodeCategory(points = [], baseCode = '', layerHint = '') {
  const pts = (points || []).filter((p) => p && Number.isFinite(Number(p.number)));
  const lyr = String(layerHint || '').trim().toLowerCase();

  if (lyr === 'control') {
    return {
      categoryId: 'point-only',
      reason: `Layer "Control" typically contains single benchmarks or monuments rather than connected lines.`
    };
  }

  if (pts.length <= 1) {
    return {
      categoryId: 'point-only',
      reason: `Only 1 shot with "${baseCode}" in this project — looks like a standalone point feature.`
    };
  }

  // Check for parallel corridor strips first
  if (pts.length >= 4) {
    const parallel = detectParallelCorridor(pts, FEATURE_CATEGORIES.generic);
    if (parallel) {
      if (parallel.widthFt >= 2.5 && parallel.widthFt <= 12) {
        return {
          categoryId: lyr === 'utility' ? 'drainage' : 'sidewalk',
          reason: `Shots form 2 parallel edges ~${parallel.widthFt.toFixed(1)} ft apart — resembles a narrow corridor like a sidewalk, path, or curb strip.`
        };
      }
      if (parallel.widthFt > 12 && parallel.widthFt <= 65) {
        return {
          categoryId: lyr === 'utility' ? 'drainage' : 'road',
          reason: `Shots form 2 parallel edges ~${parallel.widthFt.toFixed(1)} ft apart — resembles a road, driveway, or channel.`
        };
      }
    }
  }

  const axis = computePrincipalAxis(pts);

  // Compact shape with 3–14 points could be a building/slab or boundary polygon
  if (pts.length >= 3 && pts.length <= 14 && axis.linearity < 2.2) {
    const poly = orderClosedPolygon(pts).points;
    const perim = computePolylineLength(poly, true);
    if (lyr === 'boundary' && perim > 220) {
      return {
        categoryId: 'boundary',
        reason: `${pts.length} shots on Boundary layer span ~${Math.round(perim)} ft perimeter — looks like a parcel or property boundary.`
      };
    }
    if (perim >= 24 && perim <= 380 && countSelfIntersections(poly, true) === 0) {
      return {
        categoryId: lyr === 'boundary' ? 'building' : 'building',
        reason: `${pts.length} shots form a compact ~${Math.round(perim)} ft loop — looks like a building, slab, patio, or structure footprint.`
      };
    }
  }

  // Layer hint overrides when geometry is ambiguous linear
  if (lyr === 'road') {
    return { categoryId: 'road', reason: `Layer "Road" suggests these ${pts.length} shots belong to a roadway or curb feature.` };
  }
  if (lyr === 'utility') {
    return { categoryId: 'utility', reason: `Layer "Utility" suggests these ${pts.length} shots trace a utility run.` };
  }
  if (lyr === 'boundary') {
    return { categoryId: 'fence', reason: `Linear run of ${pts.length} shots on Boundary layer — could be a fence, wall, or parcel line.` };
  }

  // Check for sharp vertical drop suggesting utility invert or drainage
  const zs = pts.map((p) => Number(p.elevation || 0));
  if (pts.length >= 3 && !zs.every((z) => z === 0)) {
    const zSpan = Math.max(...zs) - Math.min(...zs);
    if (zSpan >= 6) {
      return {
        categoryId: 'drainage',
        reason: `${pts.length} shots show a ${zSpan.toFixed(1)} ft elevation change — possibly a drainage swale, slope breakline, or utility line.`
      };
    }
  }

  if (axis.linearity >= 2.5) {
    return {
      categoryId: 'generic',
      reason: `${pts.length} shots form a linear path (not yet paired with a category) — pick the matching feature type.`
    };
  }

  return {
    categoryId: pts.length <= 2 ? 'point-only' : 'generic',
    reason: `${pts.length} scattered shots don't strongly match a built-in pattern — confirm whether to connect or keep as points.`
  };
}

/**
 * Parse an optional natural-language reasoning instruction.
 */
export function parseReasoningIntent(rawPrompt = '') {
  const text = String(rawPrompt || '').trim().toLowerCase();
  const intent = {
    raw: String(rawPrompt || '').trim(),
    allowedCategories: null, // Set | null
    excludedCategories: new Set(),
    forceCloseCategories: new Set(),
    forceOpenCategories: new Set(),
    maxGapFt: null,
    splitParallel: null, // boolean | null
    includeCenterlines: false,
    notes: []
  };

  if (!text) return intent;

  const categoryKeywords = {
    road: /\b(roads?|streets?|pavements?|asphalt|curbs?|eop|boc|flowlines?|driveways?|centerlines?|curbing|gutters?|shoulders?|medians?)\b/,
    sidewalk: /\b(sidewalks?|sdwk|walks?|walkways?|paths?|trails?|concrete|conc|ramps?|ada)\b/,
    crosswalk: /\b(crosswalks?|xwalks?|zebras?|pedxing|crossings?)\b/,
    building: /\b(buildings?|bldg|houses?|garages?|sheds?|patios?|decks?|slabs?|footprints?|structures?)\b/,
    boundary: /\b(boundary|boundaries|bndry|parcels?|lots?|property|prop|monuments?|pins?|row)\b/,
    fence: /\b(fences?|fencing|fnc|walls?|retaining|gates?|guardrails?|clf)\b/,
    utility: /\b(utilit(y|ies)|sewer|storm|water|gas|pipes?|fiber|electric|drain)\b/,
    drainage: /\b(ditch(es)?|swales?|creeks?|streams?|breaklines?|banks?|slopes?)\b/
  };

  // Detect explicit exclusions ("skip fences", "no utilities", "without buildings", "exclude trees")
  const exclMatch = text.match(/(?:skip|exclude|ignore|without|no|don'?t connect)\s+([^,.;]+)/g) || [];
  const excludedText = exclMatch.join(' ');
  for (const [catId, rx] of Object.entries(categoryKeywords)) {
    if (rx.test(excludedText)) {
      intent.excludedCategories.add(catId);
    }
  }

  // Detect explicit inclusions ("only", or naming specific categories)
  const mentioned = [];
  for (const [catId, rx] of Object.entries(categoryKeywords)) {
    if (rx.test(text) && !intent.excludedCategories.has(catId)) {
      mentioned.push(catId);
    }
  }

  const isRestrictive = /\bonly\b|\bjust\b|\bfocus on\b/.test(text) || mentioned.length > 0;
  if (isRestrictive && mentioned.length > 0 && !/\ball\b|\beverything\b/.test(text)) {
    intent.allowedCategories = new Set(mentioned);
    intent.notes.push(`Focusing on: ${mentioned.map((id) => FEATURE_CATEGORIES[id].shortLabel).join(', ')}`);
  }

  if (intent.excludedCategories.size > 0) {
    intent.notes.push(`Excluding: ${Array.from(intent.excludedCategories).map((id) => FEATURE_CATEGORIES[id].shortLabel).join(', ')}`);
  }

  // Detect gap threshold override ("gap 30", "gaps over 25 ft", "split > 40ft")
  const gapMatch = text.match(/(?:gap|gaps|split)\s*(?:over|above|>|at|of|max)?\s*(\d+(?:\.\d+)?)\s*(?:ft|feet|')?/);
  if (gapMatch) {
    const val = Number(gapMatch[1]);
    if (Number.isFinite(val) && val >= 2 && val <= 5000) {
      intent.maxGapFt = val;
      intent.notes.push(`Max gap threshold set to ${val} ft`);
    }
  }

  // Detect close/open hints
  if (/\bclose\b|\bclosed\b|\bpolygons?\b|\bloops?\b/.test(text)) {
    if (/\ball\b/.test(text)) {
      Object.keys(categoryKeywords).forEach((id) => intent.forceCloseCategories.add(id));
      intent.notes.push('Closing all detected polygons');
    } else {
      for (const [catId, rx] of Object.entries(categoryKeywords)) {
        if (rx.test(text)) intent.forceCloseCategories.add(catId);
      }
      if (intent.forceCloseCategories.size > 0) {
        intent.notes.push(`Auto-closing: ${Array.from(intent.forceCloseCategories).map((id) => FEATURE_CATEGORIES[id].shortLabel).join(', ')}`);
      }
    }
  }

  if (/\bopen\b|\bdon'?t close\b|\bno close\b/.test(text)) {
    for (const [catId, rx] of Object.entries(categoryKeywords)) {
      if (rx.test(text)) intent.forceOpenCategories.add(catId);
    }
  }

  // Detect parallel splitting override
  if (/\b(don'?t|do not|no)\s+split\b|\bsingle line\b|\bcombine\b/.test(text)) {
    intent.splitParallel = false;
    intent.notes.push('Parallel edge splitting disabled');
  } else if (/\bsplit\s+(edges|sides|parallel|lanes)\b|\bboth sides\b/.test(text)) {
    intent.splitParallel = true;
    intent.notes.push('Parallel edge splitting enabled');
  }

  // Detect centerline request
  if (/\bcenter\s*lines?\b|\bcl\b|\bmedian\b|\bmiddle\b/.test(text)) {
    intent.includeCenterlines = true;
    intent.notes.push('Synthesizing corridor centerlines');
  }

  return intent;
}

// =========================================================
// 2D Geometry Helpers
// =========================================================

export function computePrincipalAxis(points = []) {
  if (!points.length) {
    return { meanE: 0, meanN: 0, ux: 1, uy: 0, nx: 0, ny: 1, lambda1: 0, lambda2: 0, linearity: 1 };
  }
  const n = points.length;
  let meanE = 0;
  let meanN = 0;
  for (const p of points) {
    meanE += Number(p.easting);
    meanN += Number(p.northing);
  }
  meanE /= n;
  meanN /= n;

  let cxx = 0;
  let cxy = 0;
  let cyy = 0;
  for (const p of points) {
    const dx = Number(p.easting) - meanE;
    const dy = Number(p.northing) - meanN;
    cxx += dx * dx;
    cxy += dx * dy;
    cyy += dy * dy;
  }
  cxx /= n;
  cxy /= n;
  cyy /= n;

  const trace = cxx + cyy;
  const diff = cxx - cyy;
  const disc = Math.sqrt(diff * diff + 4 * cxy * cxy);
  const lambda1 = Math.max(0, (trace + disc) / 2);
  const lambda2 = Math.max(0, (trace - disc) / 2);

  let ux = 1;
  let uy = 0;
  if (Math.abs(cxy) > 1e-9 || Math.abs(cxx - cyy) > 1e-9) {
    ux = lambda1 - cyy;
    uy = cxy;
    const len = Math.hypot(ux, uy);
    if (len > 1e-9) {
      ux /= len;
      uy /= len;
    } else if (cyy > cxx) {
      ux = 0;
      uy = 1;
    } else {
      ux = 1;
      uy = 0;
    }
  }

  // Normalize sign so axis points generally East or North consistently
  if (ux < -1e-6 || (Math.abs(ux) <= 1e-6 && uy < 0)) {
    ux = -ux;
    uy = -uy;
  }

  const linearity = lambda2 > 1e-6 ? Math.sqrt(lambda1 / lambda2) : lambda1 > 0 ? 100 : 1;

  return {
    meanE,
    meanN,
    ux,
    uy,
    nx: -uy,
    ny: ux,
    lambda1,
    lambda2,
    linearity
  };
}

function projectToAxis(p, axis) {
  const dx = Number(p.easting) - axis.meanE;
  const dy = Number(p.northing) - axis.meanN;
  return {
    u: dx * axis.ux + dy * axis.uy,
    v: dx * axis.nx + dy * axis.ny
  };
}

function median(values = []) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function turnAngleDeg(pPrev, pCurr, pNext) {
  const cx = Number(pCurr.easting);
  const cy = Number(pCurr.northing);
  const v1x = cx - Number(pPrev.easting);
  const v1y = cy - Number(pPrev.northing);
  const v2x = Number(pNext.easting) - cx;
  const v2y = Number(pNext.northing) - cy;
  const denomSq = (v1x * v1x + v1y * v1y) * (v2x * v2x + v2y * v2y);
  if (denomSq < 1e-12) return 0;
  const cos = (v1x * v2x + v1y * v2y) / Math.sqrt(denomSq);
  return (Math.acos(cos < -1 ? -1 : cos > 1 ? 1 : cos) * 180) / Math.PI;
}

function pathStats(pts = []) {
  if (pts.length < 2) return { length: 0, medianStep: 0, avgStep: 0, maxStep: 0, sharpTurns: 0, maxTurn: 0 };
  const steps = new Array(pts.length - 1);
  let total = 0;
  let maxStep = 0;
  let x1 = Number(pts[0].easting);
  let y1 = Number(pts[0].northing);
  for (let i = 0; i < pts.length - 1; i++) {
    const x2 = Number(pts[i + 1].easting);
    const y2 = Number(pts[i + 1].northing);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const d = Math.sqrt(dx * dx + dy * dy);
    steps[i] = d;
    total += d;
    if (d > maxStep) maxStep = d;
    x1 = x2;
    y1 = y2;
  }
  let sharpTurns = 0;
  let maxTurn = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const ang = turnAngleDeg(pts[i - 1], pts[i], pts[i + 1]);
    if (ang > maxTurn) maxTurn = ang;
    if (ang > 110) sharpTurns++;
  }
  return {
    length: total,
    medianStep: median(steps),
    avgStep: total / steps.length,
    maxStep,
    sharpTurns,
    maxTurn
  };
}

function orient2d(a, b, c) {
  return (
    (Number(b.easting) - Number(a.easting)) * (Number(c.northing) - Number(a.northing)) -
    (Number(b.northing) - Number(a.northing)) * (Number(c.easting) - Number(a.easting))
  );
}

function segmentsProperlyIntersect(a, b, c, d) {
  const o1 = orient2d(a, b, c);
  const o2 = orient2d(a, b, d);
  const o3 = orient2d(c, d, a);
  const o4 = orient2d(c, d, b);
  return o1 * o2 < -1e-9 && o3 * o4 < -1e-9;
}

function countSelfIntersections(pts = [], closed = true) {
  const n = pts.length;
  if (n < 4) return 0;
  const segCount = closed ? n : n - 1;
  let hits = 0;
  for (let i = 0; i < segCount; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    for (let j = i + 2; j < segCount; j++) {
      if (closed && i === 0 && j === segCount - 1) continue;
      const c = pts[j];
      const d = pts[(j + 1) % n];
      if (segmentsProperlyIntersect(a, b, c, d)) hits++;
    }
  }
  return hits;
}

function uncrossPolygon2Opt(pts = [], maxPasses = 12) {
  const best = [...pts];
  const n = best.length;
  if (n < 4) return { points: best, uncrossed: 0 };

  let uncrossed = 0;
  for (let pass = 0; pass < maxPasses; pass++) {
    let improved = false;
    for (let i = 0; i < n; i++) {
      const a = best[i];
      const b = best[(i + 1) % n];
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        const c = best[j];
        const d = best[(j + 1) % n];
        if (segmentsProperlyIntersect(a, b, c, d)) {
          // Reverse segment [i+1 .. j]
          let l = i + 1;
          let r = j;
          while (l < r) {
            const tmp = best[l];
            best[l] = best[r];
            best[r] = tmp;
            l++;
            r--;
          }
          uncrossed++;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }

  return { points: best, uncrossed };
}

/**
 * Mean distance from points in polyline A to polyline B.
 */
function distancePointToPolyline(pt, poly = []) {
  const plen = poly.length;
  if (plen === 0) return Infinity;
  const px = Number(pt.easting);
  const py = Number(pt.northing);
  if (plen === 1) {
    const dx = px - Number(poly[0].easting);
    const dy = py - Number(poly[0].northing);
    return Math.sqrt(dx * dx + dy * dy);
  }
  let bestSq = Infinity;
  let x1 = Number(poly[0].easting);
  let y1 = Number(poly[0].northing);
  for (let i = 0; i < plen - 1; i++) {
    const x2 = Number(poly[i + 1].easting);
    const y2 = Number(poly[i + 1].northing);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    let t = lenSq > 1e-9 ? ((px - x1) * dx + (py - y1) * dy) / lenSq : 0;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const ddx = px - (x1 + t * dx);
    const ddy = py - (y1 + t * dy);
    const dSq = ddx * ddx + ddy * ddy;
    if (dSq < bestSq) bestSq = dSq;
    x1 = x2;
    y1 = y2;
  }
  return Math.sqrt(bestSq);
}

function nearestPointOnPolyline(pt, poly = []) {
  const plen = poly.length;
  if (plen === 0) return null;
  const px = Number(pt.easting);
  const py = Number(pt.northing);
  if (plen === 1) {
    const p0 = poly[0];
    const ex = Number(p0.easting);
    const ny = Number(p0.northing);
    return {
      e: ex,
      n: ny,
      z: Number(p0.elevation || 0),
      dist: Math.sqrt((px - ex) * (px - ex) + (py - ny) * (py - ny))
    };
  }
  let bestSq = Infinity;
  let bestEx = 0;
  let bestNy = 0;
  let bestSeg = 0;
  let bestT = 0;
  let x1 = Number(poly[0].easting);
  let y1 = Number(poly[0].northing);
  for (let i = 0; i < plen - 1; i++) {
    const next = poly[i + 1];
    const x2 = Number(next.easting);
    const y2 = Number(next.northing);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    let t = lenSq > 1e-9 ? ((px - x1) * dx + (py - y1) * dy) / lenSq : 0;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const ex = x1 + t * dx;
    const ny = y1 + t * dy;
    const ddx = px - ex;
    const ddy = py - ny;
    const dSq = ddx * ddx + ddy * ddy;
    if (dSq < bestSq) {
      bestSq = dSq;
      bestEx = ex;
      bestNy = ny;
      bestSeg = i;
      bestT = t;
    }
    x1 = x2;
    y1 = y2;
  }
  const z1 = Number(poly[bestSeg].elevation || 0);
  const z2 = Number(poly[bestSeg + 1].elevation || 0);
  return { e: bestEx, n: bestNy, z: z1 + bestT * (z2 - z1), dist: Math.sqrt(bestSq) };
}

// =========================================================
// Corridor Detection & Parallel Edge Splitting
// =========================================================

/**
 * Attempt to split a single unnumbered code group into two parallel sides
 * (e.g., Left & Right edge of a road or sidewalk).
 */
export function detectParallelCorridor(points = [], category = FEATURE_CATEGORIES.generic) {
  const cfg = category?.parallelSplit;
  if (!cfg?.enabled || points.length < 4) return null;

  const byPtNum = [...points].sort((a, b) => Number(a.number) - Number(b.number));
  const axis = computePrincipalAxis(byPtNum);

  // Strategy 1: PCA cross-axis bimodal gap split (exact for straight & gently curved
  // roads/sidewalks regardless of shot order — zig-zag, U-turn, or out-of-order)
  const projected = byPtNum.map((p) => ({ p, ...projectToAxis(p, axis) }));
  const sortedByV = [...projected].sort((a, b) => a.v - b.v);

  let bestSplit = null;
  let bestGap = -1;
  for (let i = 1; i < sortedByV.length - 2; i++) {
    // Require at least 2 points on each side
    if (i + 1 < 2 || sortedByV.length - (i + 1) < 2) continue;
    const gap = sortedByV[i + 1].v - sortedByV[i].v;
    if (gap > bestGap) {
      bestGap = gap;
      bestSplit = i;
    }
  }

  if (bestSplit !== null && bestGap >= cfg.minWidth * 0.72) {
    const low = sortedByV.slice(0, bestSplit + 1);
    const high = sortedByV.slice(bestSplit + 1);

    const lowV = low.map((x) => x.v);
    const highV = high.map((x) => x.v);
    const meanLowV = lowV.reduce((s, v) => s + v, 0) / lowV.length;
    const meanHighV = highV.reduce((s, v) => s + v, 0) / highV.length;
    const estWidth = meanHighV - meanLowV;

    // Cross-axis scatter inside each side
    const lowSpread = Math.max(...lowV) - Math.min(...lowV);
    const highSpread = Math.max(...highV) - Math.min(...highV);
    const maxInternalSpread = Math.max(lowSpread, highSpread, 0.01);
    const totalCrossSpan = Math.max(...sortedByV.map((x) => x.v)) - Math.min(...sortedByV.map((x) => x.v));

    // Longitudinal overlap check (so two sequential segments aren't split as parallel)
    const lowUs = low.map((x) => x.u);
    const highUs = high.map((x) => x.u);
    const lowMinU = Math.min(...lowUs);
    const lowMaxU = Math.max(...lowUs);
    const highMinU = Math.min(...highUs);
    const highMaxU = Math.max(...highUs);
    const overlapU = Math.max(0, Math.min(lowMaxU, highMaxU) - Math.max(lowMinU, highMinU));
    const minSpanU = Math.max(1e-3, Math.min(lowMaxU - lowMinU, highMaxU - highMinU));
    const overlapRatio = overlapU / minSpanU;

    const cleanGap = bestGap >= Math.max(totalCrossSpan * 0.42, maxInternalSpread * 1.45);
    const widthInRange = estWidth >= cfg.minWidth && estWidth <= cfg.maxWidth;
    const goodOverlap = overlapRatio >= 0.35 || overlapU >= 15;

    if (cleanGap && widthInRange && goodOverlap && axis.linearity >= 1.25) {
      const orderHigh = high.sort((a, b) => a.u - b.u).map((x) => x.p);
      const orderLow = low.sort((a, b) => a.u - b.u).map((x) => x.p);
      const width = median(orderHigh.map((p) => distancePointToPolyline(p, orderLow)));
      const sideAStats = pathStats(orderHigh);
      const sideBStats = pathStats(orderLow);
      if (sideAStats.sharpTurns === 0 && sideBStats.sharpTurns === 0) {
        return {
          method: 'pca-bimodal',
          widthFt: Number.isFinite(width) ? width : estWidth,
          axis,
          sides: [
            { label: cfg.labelA || 'Side A', points: orderHigh },
            { label: cfg.labelB || 'Side B', points: orderLow }
          ],
          reason: `Detected 2 parallel strips (${cfg.pairLabel || 'corridor'}, ~${(Number.isFinite(width) ? width : estWidth).toFixed(1)} ft wide) and separated them to prevent cross-street zig-zags`
        };
      }
    }
  }

  // Strategy 2: U-turn reversal detection (fallback for strongly curved corridors where
  // the crew shot up side A, crossed over, and walked back down side B)
  for (let i = 2; i < byPtNum.length - 1; i++) {
    const prev = byPtNum[i - 1];
    const curr = byPtNum[i];
    const next = byPtNum[i + 1];
    const turnIn = turnAngleDeg(byPtNum[i - 2], prev, curr);
    const turnOut = turnAngleDeg(prev, curr, next);
    const crossDist = computeDistance2D(prev, curr);

    if (
      crossDist >= cfg.minWidth &&
      crossDist <= cfg.maxWidth &&
      turnIn >= 68 &&
      turnOut >= 68
    ) {
      const sideA = byPtNum.slice(0, i);
      const sideB = byPtNum.slice(i);
      if (sideA.length >= 2 && sideB.length >= 2) {
        // Reject fake splits if either side still has internal zig-zag reversals
        if (pathStats(sideA).sharpTurns > 0 || pathStats(sideB).sharpTurns > 0) continue;

        // Confirm side A and side B actually travel roughly opposite/parallel
        const dirAx = Number(sideA[sideA.length - 1].easting) - Number(sideA[0].easting);
        const dirAy = Number(sideA[sideA.length - 1].northing) - Number(sideA[0].northing);
        const dirBx = Number(sideB[sideB.length - 1].easting) - Number(sideB[0].easting);
        const dirBy = Number(sideB[sideB.length - 1].northing) - Number(sideB[0].northing);
        const lenA = Math.hypot(dirAx, dirAy);
        const lenB = Math.hypot(dirBx, dirBy);
        if (lenA >= cfg.minWidth * 0.7 && lenB >= cfg.minWidth * 0.7) {
          const cos = Math.abs((dirAx * dirBx + dirAy * dirBy) / (lenA * lenB));
          if (cos >= 0.72) {
            const width = median(sideA.map((p) => distancePointToPolyline(p, sideB)));
            if (width >= cfg.minWidth && width <= cfg.maxWidth) {
              const orderA = [...sideA].sort((a, b) => projectToAxis(a, axis).u - projectToAxis(b, axis).u);
              const orderB = [...sideB].sort((a, b) => projectToAxis(a, axis).u - projectToAxis(b, axis).u);
              const meanVA = median(orderA.map((p) => projectToAxis(p, axis).v));
              const meanVB = median(orderB.map((p) => projectToAxis(p, axis).v));
              const first = meanVA >= meanVB ? orderA : orderB;
              const second = meanVA >= meanVB ? orderB : orderA;
              return {
                method: 'u-turn',
                widthFt: width,
                axis,
                sides: [
                  { label: cfg.labelA || 'Side A', points: first },
                  { label: cfg.labelB || 'Side B', points: second }
                ],
                reason: `Split U-turn crossover between Pt ${prev.number} & Pt ${curr.number} into two parallel edges (~${width.toFixed(1)} ft apart)`
              };
            }
          }
        }
      }
    }
  }

  return null;
}

/**
 * Order a linear feature's points smoothly (keeping clean field order when valid,
 * or switching to axis/nearest-chain order when field sequence jumps/backtracks).
 */
export function orderLinearFeature(points = []) {
  if (points.length <= 2) {
    return {
      points: [...points].sort((a, b) => Number(a.number) - Number(b.number)),
      method: 'field',
      reordered: false,
      note: null
    };
  }

  const fieldOrder = [...points].sort((a, b) => Number(a.number) - Number(b.number));
  const fieldStats = pathStats(fieldOrder);

  // Candidate 2: principal-axis projection
  const axis = computePrincipalAxis(fieldOrder);
  const axisOrder = [...fieldOrder].sort((a, b) => projectToAxis(a, axis).u - projectToAxis(b, axis).u);
  const axisStats = pathStats(axisOrder);

  // Candidate 3: directional nearest-neighbor starting from an extreme axis endpoint
  const startPt = axisOrder[0];
  const startNum = Number(startPt.number);
  const remaining = [];
  for (let i = 0; i < fieldOrder.length; i++) {
    if (Number(fieldOrder[i].number) !== startNum) {
      remaining.push({ p: fieldOrder[i], e: Number(fieldOrder[i].easting), n: Number(fieldOrder[i].northing) });
    }
  }
  const nnOrder = [startPt];
  let curE = Number(startPt.easting);
  let curN = Number(startPt.northing);
  let prevE = 0;
  let prevN = 0;
  let hasPrev = false;
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestScore = Infinity;
    let v1x = 0;
    let v1y = 0;
    let l1Sq = 0;
    if (hasPrev) {
      v1x = curE - prevE;
      v1y = curN - prevN;
      l1Sq = v1x * v1x + v1y * v1y;
    }
    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      const dx = cand.e - curE;
      const dy = cand.n - curN;
      const dSq = dx * dx + dy * dy;
      let penalty = 1;
      if (hasPrev && l1Sq >= 1e-12 && dSq >= 1e-12) {
        const cos = (v1x * dx + v1y * dy) / Math.sqrt(l1Sq * dSq);
        // cos(-120°) = -0.5, cos(-85°) ≈ 0.0871557
        if (cos < -0.5) penalty = 1.9;
        else if (cos < 0.0871557) penalty = 1.3;
      }
      const score = dSq * penalty * penalty;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    const chosen = remaining[bestIdx];
    const lastIdx = remaining.length - 1;
    if (bestIdx !== lastIdx) remaining[bestIdx] = remaining[lastIdx];
    remaining.pop();
    nnOrder.push(chosen.p);
    prevE = curE;
    prevN = curN;
    curE = chosen.e;
    curN = chosen.n;
    hasPrev = true;
  }
  const nnStats = pathStats(nnOrder);

  const scorePath = (st) => st.length * (1 + st.sharpTurns * 0.25);
  const fieldScore = scorePath(fieldStats);
  const axisScore = scorePath(axisStats);
  const nnScore = scorePath(nnStats);

  // Prefer field order unless an alternative is meaningfully cleaner (>12% better)
  let winner = { points: fieldOrder, method: 'field', stats: fieldStats, score: fieldScore };
  if (axisScore < winner.score * 0.88 && axis.linearity >= 1.5) {
    winner = { points: axisOrder, method: 'axis', stats: axisStats, score: axisScore };
  }
  if (nnScore < winner.score * 0.9 && nnScore < fieldScore * 0.88) {
    winner = { points: nnOrder, method: 'spatial-chain', stats: nnStats, score: nnScore };
  }

  const sameOrder = winner.points.every((p, i) => Number(p.number) === Number(fieldOrder[i].number));
  let note = null;
  if (!sameOrder) {
    note = winner.method === 'axis'
      ? 'Aligned points along corridor axis to eliminate backtracking'
      : 'Reordered points by spatial path continuity to prevent cross-jumps';
  }

  return {
    points: winner.points,
    method: winner.method,
    reordered: !sameOrder,
    note
  };
}

/**
 * Order points for a closed polygon (building / boundary / slab) and eliminate crossed edges.
 */
export function orderClosedPolygon(points = []) {
  if (points.length < 3) {
    return { points: [...points], uncrossed: 0, note: null };
  }

  const fieldOrder = [...points].sort((a, b) => Number(a.number) - Number(b.number));
  const fieldHits = countSelfIntersections(fieldOrder, true);
  const fieldLen = computePolylineLength(fieldOrder, true);

  // Polar sort around centroid
  const meanE = fieldOrder.reduce((s, p) => s + Number(p.easting), 0) / fieldOrder.length;
  const meanN = fieldOrder.reduce((s, p) => s + Number(p.northing), 0) / fieldOrder.length;
  const polarOrder = [...fieldOrder].sort(
    (a, b) =>
      Math.atan2(Number(a.northing) - meanN, Number(a.easting) - meanE) -
      Math.atan2(Number(b.northing) - meanN, Number(b.easting) - meanE)
  );
  const polarLen = computePolylineLength(polarOrder, true);

  // Start with the cleaner non-crossing candidate
  let chosen = fieldOrder;
  let switchedToPolar = false;
  if (fieldHits > 0 || polarLen < fieldLen * 0.88) {
    const polarHits = countSelfIntersections(polarOrder, true);
    if (polarHits < fieldHits || (polarHits === fieldHits && polarLen < fieldLen * 0.92)) {
      chosen = polarOrder;
      switchedToPolar = true;
    }
  }

  const uncrossRes = uncrossPolygon2Opt(chosen);
  let note = null;
  if (uncrossRes.uncrossed > 0) {
    note = `Uncrossed ${uncrossRes.uncrossed} self-intersecting edge${uncrossRes.uncrossed === 1 ? '' : 's'} (2-opt)`;
  } else if (switchedToPolar) {
    note = 'Ordered corners radially around centroid to form a clean non-crossing loop';
  }

  return {
    points: uncrossRes.points,
    uncrossed: uncrossRes.uncrossed,
    note
  };
}

/**
 * Split an ordered chain wherever a segment exceeds the adaptive gap threshold.
 */
export function splitChainByGaps(orderedPts = [], category = FEATURE_CATEGORIES.generic, options = {}) {
  if (orderedPts.length <= 2) return { runs: [orderedPts], orphans: [], threshold: null };
  const steps = [];
  for (let i = 0; i < orderedPts.length - 1; i++) {
    steps.push(computeDistance2D(orderedPts[i], orderedPts[i + 1]));
  }
  const med = median(steps);
  const factor = GAP_SENSITIVITY_FACTOR[options.gapSensitivity] || GAP_SENSITIVITY_FACTOR.balanced;
  const threshold = Number.isFinite(options.maxGapFt) && options.maxGapFt > 0
    ? Number(options.maxGapFt)
    : Math.max(category.minGapSplitFt || 60, med * factor);

  const rawRuns = [];
  let cur = [orderedPts[0]];
  for (let i = 0; i < steps.length; i++) {
    if (steps[i] > threshold) {
      rawRuns.push(cur);
      cur = [orderedPts[i + 1]];
    } else {
      cur.push(orderedPts[i + 1]);
    }
  }
  rawRuns.push(cur);

  const runs = rawRuns.filter((r) => r.length >= 2);
  const orphans = rawRuns.filter((r) => r.length === 1).flat();
  return { runs, orphans, threshold };
}

/**
 * Check for wild vertical jumps along linear utility/drainage runs.
 */
function checkElevationWarning(pts = [], category) {
  if (pts.length < 3 || (category.id !== 'utility' && category.id !== 'drainage')) return null;
  const zs = pts.map((p) => Number(p.elevation || 0));
  if (zs.every((z) => z === 0)) return null;
  const dzs = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const hd = computeDistance2D(pts[i], pts[i + 1]);
    const dz = Math.abs(zs[i + 1] - zs[i]);
    if (hd > 1) dzs.push({ dz, hd, p1: pts[i].number, p2: pts[i + 1].number });
  }
  if (!dzs.length) return null;
  const big = dzs.find((x) => x.dz >= 6 && x.dz / x.hd > 0.25);
  if (big) {
    return `Heads-up: ${big.dz.toFixed(1)} ft elevation jump between Pt ${big.p1} & Pt ${big.p2} (verify rim vs. invert)`;
  }
  return null;
}

/**
 * Synthesize midpoint centerline coordinates between two parallel polylines.
 */
export function synthesizeCenterlinePoints(sideA = [], sideB = []) {
  if (sideA.length < 2 || sideB.length < 2) return [];
  const axis = computePrincipalAxis([...sideA, ...sideB]);
  const aOrd = [...sideA].sort((p1, p2) => projectToAxis(p1, axis).u - projectToAxis(p2, axis).u);
  const bOrd = [...sideB].sort((p1, p2) => projectToAxis(p1, axis).u - projectToAxis(p2, axis).u);

  const rawSamples = [];
  for (const p of aOrd) {
    const np = nearestPointOnPolyline(p, bOrd);
    if (!np) continue;
    const mid = {
      easting: (Number(p.easting) + np.e) / 2,
      northing: (Number(p.northing) + np.n) / 2,
      elevation: (Number(p.elevation || 0) + np.z) / 2
    };
    rawSamples.push({ u: projectToAxis(mid, axis).u, ...mid, width: np.dist });
  }
  for (const p of bOrd) {
    const np = nearestPointOnPolyline(p, aOrd);
    if (!np) continue;
    const mid = {
      easting: (Number(p.easting) + np.e) / 2,
      northing: (Number(p.northing) + np.n) / 2,
      elevation: (Number(p.elevation || 0) + np.z) / 2
    };
    rawSamples.push({ u: projectToAxis(mid, axis).u, ...mid, width: np.dist });
  }

  rawSamples.sort((a, b) => a.u - b.u);

  // Merge samples that sit close together along the centerline
  const merged = [];
  for (const s of rawSamples) {
    const last = merged[merged.length - 1];
    if (last && Math.hypot(s.easting - last.easting, s.northing - last.northing) < Math.max(1.5, s.width * 0.18)) {
      last.easting = (last.easting + s.easting) / 2;
      last.northing = (last.northing + s.northing) / 2;
      last.elevation = (last.elevation + s.elevation) / 2;
    } else {
      merged.push({ easting: s.easting, northing: s.northing, elevation: s.elevation });
    }
  }
  return merged;
}

/**
 * Detect parallel relationships across different generated strings (e.g., EOP1 + EOP2, SW parallel to BOC).
 */
function detectCrossFeatureInsights(proposals = [], existingPairs = []) {
  const insights = [...existingPairs];
  const seenPairs = new Set(existingPairs.map((i) => i.pairKey));

  for (let i = 0; i < proposals.length; i++) {
    const a = proposals[i];
    if (a.points.length < 2) continue;
    const axisA = computePrincipalAxis(a.points);
    for (let j = i + 1; j < proposals.length; j++) {
      const b = proposals[j];
      if (b.points.length < 2) continue;
      const pairKey = [a.id, b.id].sort().join('|');
      if (seenPairs.has(pairKey)) continue;

      const axisB = computePrincipalAxis(b.points);
      const parallelCos = Math.abs(axisA.ux * axisB.ux + axisA.uy * axisB.uy);
      if (parallelCos < 0.88) continue;

      const dists = a.points.map((p) => distancePointToPolyline(p, b.points));
      const medDist = median(dists);
      const maxSpread = Math.max(...dists) - Math.min(...dists);
      if (!Number.isFinite(medDist) || medDist < 0.4 || medDist > 80) continue;
      if (maxSpread > Math.max(6, medDist * 0.55)) continue;

      // Same base code (e.g. EOP1 + EOP2 or SW1 + SW2) — skip centerlines (separate streets)
      if (
        a.baseCode === b.baseCode &&
        a.civilRole !== 'road-centerline' &&
        b.civilRole !== 'road-centerline' &&
        (a.categoryId === 'road' || a.categoryId === 'sidewalk' || a.categoryId === 'crosswalk' || a.categoryId === 'drainage')
      ) {
        const cat = FEATURE_CATEGORIES[a.categoryId];
        const centerPts = synthesizeCenterlinePoints(a.points, b.points);
        seenPairs.add(pairKey);
        insights.push({
          pairKey,
          type: 'corridor',
          categoryId: a.categoryId,
          title: `${cat.parallelSplit.pairLabel}: ${a.name} & ${b.name}`,
          detail: `Parallel edges ~${medDist.toFixed(1)} ft apart`,
          widthFt: medDist,
          sourceIds: [a.id, b.id],
          centerlinePoints: centerPts,
          suggestedCode: a.categoryId === 'road' ? 'CL' : a.categoryId === 'sidewalk' ? 'SW_CL' : 'FL_CL',
          layer: cat.layer
        });
      } else if (
        (a.categoryId === 'road' && b.categoryId === 'sidewalk') ||
        (a.categoryId === 'sidewalk' && b.categoryId === 'road')
      ) {
        seenPairs.add(pairKey);
        insights.push({
          pairKey,
          type: 'context',
          categoryId: 'sidewalk',
          title: `Sidewalk alongside Road`,
          detail: `${a.codeKey} runs parallel to ${b.codeKey} (~${medDist.toFixed(1)} ft offset)`,
          widthFt: medDist,
          sourceIds: [a.id, b.id],
          centerlinePoints: null
        });
      } else if (a.categoryId === 'road' && b.categoryId === 'road' && a.baseCode !== b.baseCode) {
        seenPairs.add(pairKey);
        insights.push({
          pairKey,
          type: 'context',
          categoryId: 'road',
          title: `Road Section Alignment`,
          detail: `${a.codeKey} & ${b.codeKey} run parallel (~${medDist.toFixed(1)} ft offset)`,
          widthFt: medDist,
          sourceIds: [a.id, b.id],
          centerlinePoints: null
        });
      }
    }
  }

  return insights;
}

function buildProposalConfidence(category, stats, meta = {}) {
  let score = 55;
  if (category.id !== 'generic') score += 22;
  if (meta.isLearned) score += 8;
  if (meta.isUnknown && !meta.isLearned) score -= 8;
  if (meta.parallelSplit) score += 8;
  if (meta.reordered) score -= 2;
  if (meta.gapSplit) score -= 2;
  if (meta.elevationWarning) score -= 12;
  if (meta.uncrossed > 0) score += 4;
  if (stats.count >= 4) score += 5;
  if (stats.sharpTurns === 0 && !meta.closed) score += 5;
  else if (stats.sharpTurns >= 2 && !meta.closed) score -= 10;

  if (stats.count === 2) score -= 4;
  score = Math.max(30, Math.min(98, Math.round(score)));
  const level = score >= 80 ? 'high' : score >= 58 ? 'medium' : 'review';
  return { score, level };
}

/**
 * Main entry point: reason over survey points and propose explainable linework.
 */
export function reasonAutoLinework(points = [], options = {}) {
  const {
    prompt = '',
    splitParallel = true,
    splitGaps = true,
    gapSensitivity = 'balanced',
    maxGapFt = null,
    autoClose = true,
    uncrossPolygons = true,
    forceCodes = [],
    excludeCodes = [],
    isolateCodes = null,
    learnedCodes = null
  } = options;

  const intent = parseReasoningIntent(prompt);
  const effectiveSplitParallel = intent.splitParallel !== null ? intent.splitParallel : Boolean(splitParallel);
  const effectiveMaxGapFt = intent.maxGapFt !== null ? intent.maxGapFt : maxGapFt;

  const forcedSet = new Set((forceCodes || []).map((c) => String(c).toUpperCase()));
  const excludedSet = new Set((excludeCodes || []).map((c) => String(c).toUpperCase()));
  const isoSet = isolateCodes && (isolateCodes instanceof Set ? isolateCodes.size > 0 : isolateCodes.length > 0)
    ? new Set((isolateCodes instanceof Set ? Array.from(isolateCodes) : isolateCodes).map((c) => String(c).toUpperCase()))
    : null;

  // Step 1: Group points by code + string/side key, splitting `+` code combos
  // (e.g. "EA+EC" joins BOTH the EA and EC groups as a shared junction vertex).
  const learnedMap = buildLearnedCodeMap(learnedCodes);
  const clsCache = new Map();
  const classifyCached = (tok, layer) => {
    const ckey = `${tok}\u0000${layer || ''}`;
    let hit = clsCache.get(ckey);
    if (!hit) {
      hit = classifyPointCode(tok, layer, learnedMap);
      clsCache.set(ckey, hit);
    }
    return hit;
  };
  const grouped = new Map();
  const unfamiliarMap = new Map();
  const comboMetaByGroupPt = new Map(); // `${groupKey}|${ptNumber}` -> { rawCode, comboKeys, comboCodes, linkedKeys, linkedLabels }
  const comboJunctionRecords = []; // { pointNumber, point, rawCode, comboKeys, comboLabels }

  for (const p of points || []) {
    if (!p || !Number.isFinite(Number(p.number))) continue;
    const rawStr = String(p.code ?? '').trim();
    const compactRaw = rawStr.toUpperCase().replace(/\s+/g, '');
    const hasExactLearnedCombo = compactRaw.includes('+') && learnedMap.has(compactRaw);

    const componentTokens = hasExactLearnedCombo || !rawStr.includes('+')
      ? [rawStr]
      : parseCodeCombo(rawStr);
    const isMultiCombo = componentTokens.length >= 2;
    const componentClses = componentTokens.map((tok) => classifyCached(tok, p.layer));
    const comboKeys = isMultiCombo ? componentClses.map((c) => c.stringKey) : [];
    const comboCodes = isMultiCombo ? componentClses.map((c) => c.baseCode) : [];
    const comboLabels = isMultiCombo
      ? componentClses.map((c) => c.codeMeaning || c.learnedEntry?.label || c.baseCode)
      : [];

    if (isMultiCombo) {
      comboJunctionRecords.push({
        pointNumber: Number(p.number),
        point: p,
        rawCode: rawStr.toUpperCase(),
        comboKeys,
        comboCodes,
        comboLabels
      });
    }

    for (let ci = 0; ci < componentClses.length; ci++) {
      const cls = componentClses[ci];
      const key = cls.stringKey;
      if (isoSet && !isoSet.has(key) && !isoSet.has(cls.baseCode)) continue;
      if (!grouped.has(key)) {
        grouped.set(key, {
          key,
          baseCode: cls.baseCode,
          cls,
          points: [],
          seenPtNums: new Set()
        });
      }
      const grp = grouped.get(key);
      const ptNum = Number(p.number);
      if (!grp.seenPtNums.has(ptNum)) {
        grp.seenPtNums.add(ptNum);
        grp.points.push(p);
      }

      if (isMultiCombo) {
        const linkedKeys = comboKeys.filter((k) => k !== key);
        const linkedLabels = componentClses
          .filter((c) => c.stringKey !== key)
          .map((c) => c.codeMeaning || c.learnedEntry?.label || c.baseCode);
        comboMetaByGroupPt.set(`${key}|${ptNum}`, {
          rawCode: rawStr.toUpperCase(),
          comboKeys,
          comboCodes,
          linkedKeys,
          linkedLabels
        });
      }

      if (cls.isUnknown && cls.baseCode && cls.baseCode !== 'UNCODED') {
        let unk = unfamiliarMap.get(cls.baseCode);
        if (!unk) {
          unk = {
            baseCode: cls.baseCode,
            stringKeys: new Set(),
            sampleDescriptions: [],
            layerCounts: new Map(),
            points: [],
            seenPtNums: new Set(),
            layerSuggested: Boolean(cls.layerSuggested),
            suggestedCategoryId: cls.category.id
          };
          unfamiliarMap.set(cls.baseCode, unk);
        }
        unk.stringKeys.add(key);
        const sampleText = isMultiCombo ? componentTokens[ci] : rawStr;
        if (sampleText && !unk.sampleDescriptions.includes(sampleText) && unk.sampleDescriptions.length < 4) {
          unk.sampleDescriptions.push(sampleText);
        }
        const lyr = String(p.layer || '').trim();
        if (lyr) unk.layerCounts.set(lyr, (unk.layerCounts.get(lyr) || 0) + 1);
        if (!unk.seenPtNums.has(ptNum)) {
          unk.seenPtNums.add(ptNum);
          unk.points.push(p);
        }
      }
    }
  }

  const proposals = [];
  const skipped = [];
  const corridorInsights = [];
  let idCounter = 1;

  const sortedGroups = Array.from(grouped.values()).sort((a, b) =>
    a.key.localeCompare(b.key, undefined, { numeric: true, sensitivity: 'base' })
  );

  // Build civil-engineering context index (gates, driveways, ramps, crosswalks, known features)
  // so gap decisions, fence gate breaks, and unfamiliar code guesses understand site design.
  const contextFeatures = {
    gates: [],
    ramps: [],
    driveways: [],
    crosswalks: [],
    knownFeatures: []
  };
  for (const grp of sortedGroups) {
    const role = grp.cls.civilRole;
    if (isGateRole(role)) {
      contextFeatures.gates.push(...grp.points);
    }
    if (role === 'curb-ramp') {
      contextFeatures.ramps.push(...grp.points);
    }
    if (role === 'driveway' && grp.points.length >= 2) {
      contextFeatures.driveways.push({ key: grp.key, points: grp.points });
    }
    if ((grp.cls.category.id === 'crosswalk' || role === 'crosswalk') && grp.points.length >= 2) {
      contextFeatures.crosswalks.push({ key: grp.key, points: grp.points });
    }
    if (!grp.cls.isUnknown && grp.cls.category.id !== 'point-only' && grp.points.length >= 2) {
      contextFeatures.knownFeatures.push({ key: grp.key, categoryId: grp.cls.category.id, civilRole: role, points: grp.points });
    }
  }

  for (const group of sortedGroups) {
    const cat = group.cls.category;
    const learnedEntry = group.cls.learnedEntry || null;
    const isForced = forcedSet.has(group.key) || forcedSet.has(group.baseCode);
    const isExcluded = excludedSet.has(group.key) || excludedSet.has(group.baseCode);

    if (isExcluded) {
      skipped.push({
        codeKey: group.key,
        baseCode: group.baseCode,
        count: group.points.length,
        categoryId: cat.id,
        categoryLabel: cat.label,
        isLearned: Boolean(group.cls.isLearned),
        isUnknown: Boolean(group.cls.isUnknown),
        reason: 'Excluded by user',
        canForce: true
      });
      continue;
    }

    // Apply natural-language intent filters
    if (!isForced && intent.excludedCategories.has(cat.id)) {
      skipped.push({
        codeKey: group.key,
        baseCode: group.baseCode,
        count: group.points.length,
        categoryId: cat.id,
        categoryLabel: cat.label,
        isLearned: Boolean(group.cls.isLearned),
        isUnknown: Boolean(group.cls.isUnknown),
        reason: `Excluded by reasoning prompt ("${intent.raw}")`,
        canForce: group.points.length >= 2
      });
      continue;
    }

    if (!isForced && intent.allowedCategories && !intent.allowedCategories.has(cat.id)) {
      skipped.push({
        codeKey: group.key,
        baseCode: group.baseCode,
        count: group.points.length,
        categoryId: cat.id,
        categoryLabel: cat.label,
        isLearned: Boolean(group.cls.isLearned),
        isUnknown: Boolean(group.cls.isUnknown),
        reason: `Outside selected focus (${Array.from(intent.allowedCategories).map((id) => FEATURE_CATEGORIES[id].shortLabel).join(', ')})`,
        canForce: group.points.length >= 2
      });
      continue;
    }

    // Skip point-only features (and standalone single-shot gate markers) unless explicitly forced
    if (!isForced && (cat.id === 'point-only' || (isGateRole(group.cls.civilRole) && group.points.length <= 2))) {
      const isGateMarker = isGateRole(group.cls.civilRole);
      skipped.push({
        codeKey: group.key,
        baseCode: group.baseCode,
        count: group.points.length,
        categoryId: cat.id,
        categoryLabel: isGateMarker
          ? 'Fence Gate Marker'
          : group.cls.isSearchTie
            ? 'Search Tie (No Line)'
            : group.cls.isUtilityPoint
              ? 'Utility Point (No Line)'
              : cat.label,
        isLearned: Boolean(group.cls.isLearned),
        isUnknown: Boolean(group.cls.isUnknown),
        isPipe: Boolean(group.cls.isPipe),
        isUtilityPoint: Boolean(group.cls.isUtilityPoint),
        isSearchTie: Boolean(group.cls.isSearchTie),
        isGateMarker,
        codeMeaning: group.cls.codeMeaning || '',
        reason: isGateMarker
          ? `Gate opening marker (${group.key}) — used to break fence linework cleanly instead of bridging`
          : `${group.cls.reason} — kept as individual point${group.points.length === 1 ? '' : 's'}`,
        canForce: group.points.length >= 2
      });
      continue;
    }

    if (group.points.length < 2) {
      skipped.push({
        codeKey: group.key,
        baseCode: group.baseCode,
        count: group.points.length,
        categoryId: cat.id,
        categoryLabel: cat.label,
        isLearned: Boolean(group.cls.isLearned),
        isUnknown: Boolean(group.cls.isUnknown),
        reason: 'Only 1 shot — need at least 2 points to form a line',
        canForce: false
      });
      continue;
    }

    // Step 2: Check if unnumbered linear code should be split into parallel corridor edges
    const groupSplitParallel =
      intent.splitParallel !== null
        ? intent.splitParallel
        : typeof learnedEntry?.splitParallel === 'boolean'
          ? learnedEntry.splitParallel
          : effectiveSplitParallel;

    let strands = [{ label: '', points: group.points, parallelNote: null }];
    let parallelDetected = null;
    if (
      groupSplitParallel &&
      !group.cls.hasExplicitString &&
      group.points.length >= 4 &&
      cat.parallelSplit?.enabled
    ) {
      // Prevent curb/gutter offsets (e.g. BOC/FL/TC/CG) from splitting as narrow corridors (<10 ft)
      const effectiveCategory = isCurbRole(group.cls.civilRole)
        ? {
            ...cat,
            parallelSplit: {
              ...cat.parallelSplit,
              minWidth: Math.max(cat.parallelSplit.minWidth || 6, 10),
              pairLabel: 'Opposing Curb Corridor'
            }
          }
        : cat;
      const split = detectParallelCorridor(group.points, effectiveCategory);
      if (split) {
        parallelDetected = split;
        strands = split.sides.map((s) => ({
          label: s.label,
          points: s.points,
          parallelNote: split.reason
        }));
      }
    }

    const strandProposalIds = [];

    for (const strand of strands) {
      const wantClosed =
        intent.forceOpenCategories.has(cat.id)
          ? false
          : intent.forceCloseCategories.has(cat.id)
            ? true
            : typeof learnedEntry?.closed === 'boolean'
              ? learnedEntry.closed
              : Boolean(autoClose && cat.defaultClosed);

      // Step 3: Decide ordering & gap splitting
      let runs = [];
      let orphans = [];
      let reorderNote = null;
      let uncrossNote = null;
      let uncrossedCount = 0;
      let gapThresholdUsed = null;
      let isClosed = false;
      let gateSplitEvents = [];

      if (wantClosed && strand.points.length >= 3 && !parallelDetected) {
        const polyRes = uncrossPolygons
          ? orderClosedPolygon(strand.points)
          : { points: [...strand.points].sort((a, b) => Number(a.number) - Number(b.number)), uncrossed: 0, note: null };
        runs = [polyRes.points];
        uncrossedCount = polyRes.uncrossed;
        uncrossNote = polyRes.note;
        isClosed = true;
      } else {
        const ordRes = orderLinearFeature(strand.points);
        reorderNote = ordRes.note;
        let workingRuns = [ordRes.points];

        // Civil design rule: break fence lines cleanly at explicit GATE shots sitting inside a segment
        if (cat.id === 'fence' && !isGateRole(group.cls.civilRole) && contextFeatures.gates.length > 0 && ordRes.points.length >= 2) {
          const gateRes = splitFenceAtGates(ordRes.points, contextFeatures.gates);
          if (gateRes.gateSplits.length > 0) {
            gateSplitEvents = gateRes.gateSplits;
            workingRuns = gateRes.runs;
            if (gateRes.orphans.length > 0) orphans = [...orphans, ...gateRes.orphans];
          }
        }

        if (splitGaps) {
          const gapCombined = [];
          for (const wr of workingRuns) {
            if (wr.length >= 3) {
              const gapRes = splitChainByGaps(wr, cat, {
                gapSensitivity,
                maxGapFt: effectiveMaxGapFt
              });
              gapCombined.push(...gapRes.runs);
              orphans.push(...gapRes.orphans);
              if (gapRes.runs.length > 1 || gapRes.orphans.length > 0) {
                gapThresholdUsed = gapRes.threshold;
              }
            } else {
              gapCombined.push(wr);
            }
          }
          runs = gapCombined;
        } else {
          runs = workingRuns;
        }

        // Check if an open linear string naturally forms a closed loop (except roads/sidewalks/utilities unless forced)
        if (
          intent.forceCloseCategories.has(cat.id) &&
          runs.length === 1 &&
          runs[0].length >= 3
        ) {
          isClosed = true;
        } else if (
          typeof learnedEntry?.closed === 'boolean' &&
          learnedEntry.closed &&
          runs.length === 1 &&
          runs[0].length >= 3
        ) {
          isClosed = true;
        } else if (
          autoClose &&
          cat.defaultClosed &&
          learnedEntry?.closed !== false &&
          runs.length === 1 &&
          runs[0].length >= 3
        ) {
          isClosed = true;
        }
      }

      if (orphans.length > 0) {
        skipped.push({
          codeKey: `${group.key} (outlier)`,
          baseCode: group.baseCode,
          count: orphans.length,
          categoryId: cat.id,
          categoryLabel: cat.label,
          isLearned: Boolean(group.cls.isLearned),
          isUnknown: Boolean(group.cls.isUnknown),
          reason: `Isolated Pt ${orphans.map((p) => p.number).join(', ')} exceeded ${Math.round(gapThresholdUsed || 0)} ft gap threshold`,
          canForce: false
        });
      }

      runs.forEach((runPts, runIdx) => {
        if (runPts.length < 2) return;
        const closedFinal = isClosed && runPts.length >= 3;
        const stats = { count: runPts.length, ...pathStats(runPts) };
        const elevWarning = checkElevationWarning(runPts, cat);
        const reasons = [group.cls.reason];

        if (strand.parallelNote) reasons.push(strand.parallelNote);
        if (reorderNote) reasons.push(reorderNote);
        if (gateSplitEvents.length > 0) {
          for (const gs of gateSplitEvents) {
            if (
              Number(runPts[runPts.length - 1].number) === Number(gs.ptA.number) ||
              Number(runPts[0].number) === Number(gs.ptB.number)
            ) {
              reasons.push(`Split fence at Gate ${gs.gate.code || 'GATE'} (Pt ${gs.gate.number}) — kept opening clear instead of bridging`);
            }
          }
        }
        let hasVerifiedGap = gateSplitEvents.length > 0;
        if (runs.length > 1 && gapThresholdUsed !== null) {
          reasons.push(`Split into ${runs.length} segments at gap > ${Math.round(gapThresholdUsed || 0)} ft (Run ${runIdx + 1})`);
          // Check adjacent run boundaries for contextual causes (driveways, crosswalks, ramps, gates)
          const neighbors = [];
          if (runIdx > 0) neighbors.push([runs[runIdx - 1][runs[runIdx - 1].length - 1], runPts[0]]);
          if (runIdx < runs.length - 1) neighbors.push([runPts[runPts.length - 1], runs[runIdx + 1][0]]);
          for (const [endA, startB] of neighbors) {
            const ctx = explainGapWithContext(endA, startB, cat, group.cls.civilRole, contextFeatures);
            if (ctx) {
              hasVerifiedGap = true;
              reasons.push(ctx.reason);
            }
          }
        }
        if (closedFinal) {
          reasons.push(`Auto-closed ${cat.shortLabel.toLowerCase()} loop (${runPts.length} vertices)`);
        }
        if (uncrossNote) reasons.push(uncrossNote);
        if (elevWarning) reasons.push(elevWarning);

        // Collect any code-combo junction points on this run (e.g., EA+EC)
        const junctionPoints = [];
        for (const rp of runPts) {
          const jMeta = comboMetaByGroupPt.get(`${group.key}|${Number(rp.number)}`);
          if (jMeta) {
            junctionPoints.push({
              pointNumber: Number(rp.number),
              rawCode: jMeta.rawCode,
              linkedCodes: jMeta.linkedKeys,
              linkedLabels: jMeta.linkedLabels
            });
          }
        }
        if (junctionPoints.length > 0) {
          const jDesc = junctionPoints
            .map((j) => `Pt ${j.pointNumber} (${j.rawCode})`)
            .join(', ');
          const linkedSet = Array.from(new Set(junctionPoints.flatMap((j) => j.linkedCodes)));
          reasons.push(`Connected through combo junction ${jDesc} where ${group.key} meets ${linkedSet.join(', ')}`);
        }

        const conf = buildProposalConfidence(cat, stats, {
          isLearned: Boolean(group.cls.isLearned),
          isUnknown: Boolean(group.cls.isUnknown),
          parallelSplit: Boolean(strand.parallelNote),
          reordered: Boolean(reorderNote),
          gapSplit: runs.length > 1 && !hasVerifiedGap,
          closed: closedFinal,
          uncrossed: uncrossedCount,
          elevationWarning: Boolean(elevWarning)
        });

        const parts = [group.key];
        if (strand.label) parts.push(strand.label);
        if (runs.length > 1) parts.push(`Run ${runIdx + 1}`);
        const defaultName = parts.join(' ');
        const id = `rprop_${idCounter++}`;
        strandProposalIds.push(id);

        const len = computePolylineLength(runPts, closedFinal);
        const area = closedFinal ? computePolygonArea(runPts) : null;

        proposals.push({
          id,
          codeKey: group.key,
          baseCode: group.baseCode,
          name: defaultName,
          layer: learnedEntry?.layer || (group.cls.isUtilityPoint ? 'Utility' : cat.layer) || group.points[0]?.layer || 'Topo',
          categoryId: cat.id,
          categoryLabel: group.cls.isPipe ? 'Pipe / Utility' : cat.label,
          categoryIcon: group.cls.isPipe ? '🚰' : cat.icon,
          color: cat.id !== 'generic' ? cat.color : getCodeColor(group.key),
          closed: closedFinal,
          pointNumbers: runPts.map((p) => Number(p.number)),
          points: runPts,
          length: len,
          area,
          avgSpacing: stats.avgStep,
          confidence: conf.score,
          confidenceLevel: conf.level,
          reasons,
          hasWarning: Boolean(elevWarning),
          widthFt: parallelDetected ? parallelDetected.widthFt : null,
          isLearned: Boolean(group.cls.isLearned),
          isUnknown: Boolean(group.cls.isUnknown),
          isPipe: Boolean(group.cls.isPipe),
          isUtilityPoint: Boolean(group.cls.isUtilityPoint),
          isSearchTie: Boolean(group.cls.isSearchTie),
          isBoundaryMonument: Boolean(group.cls.isBoundaryMonument),
          isIron: Boolean(group.cls.isIron),
          lbNumber: group.cls.lbNumber || null,
          codeMeaning: group.cls.codeMeaning || '',
          civilDomain: group.cls.civilDomain || null,
          civilRole: group.cls.civilRole || null,
          civilRoleLabel: group.cls.civilRoleLabel || null,
          designProfile: null,
          engineeringNotes: [],
          engineeringWarnings: [],
          junctionPoints,
          learnedLabel: String(learnedEntry?.label || '').trim()
        });
      });
    }

    // Record corridor insight for freshly split parallel pair
    if (parallelDetected && strandProposalIds.length >= 2) {
      const sideA = proposals.find((x) => x.id === strandProposalIds[0]);
      const sideB = proposals.find((x) => x.id === strandProposalIds[1]);
      if (sideA && sideB) {
        const pairKey = [sideA.id, sideB.id].sort().join('|');
        corridorInsights.push({
          pairKey,
          type: 'corridor',
          categoryId: cat.id,
          title: `${cat.parallelSplit.pairLabel}: ${group.key}`,
          detail: `Auto-split into 2 edges • ~${parallelDetected.widthFt.toFixed(1)} ft wide`,
          widthFt: parallelDetected.widthFt,
          sourceIds: [sideA.id, sideB.id],
          centerlinePoints: synthesizeCenterlinePoints(sideA.points, sideB.points),
          suggestedCode: cat.id === 'road' ? 'CL' : cat.id === 'sidewalk' ? 'SW_CL' : 'FL_CL',
          layer: learnedEntry?.layer || cat.layer
        });
      }
    }
  }

  // Build grouped combo junction insights (e.g., EA+EC at Pt 3, Pt 12)
  const junctionInsightMap = new Map();
  for (const jr of comboJunctionRecords) {
    const linkedProposals = proposals.filter((prop) =>
      (prop.pointNumbers || []).includes(jr.pointNumber)
    );
    if (linkedProposals.length === 0) continue;
    const key = [...jr.comboKeys].sort().join('+');
    let rec = junctionInsightMap.get(key);
    if (!rec) {
      rec = {
        rawCode: jr.rawCode,
        comboKeys: jr.comboKeys,
        comboLabels: jr.comboLabels,
        pointNumbers: [],
        sourceIds: new Set()
      };
      junctionInsightMap.set(key, rec);
    }
    if (!rec.pointNumbers.includes(jr.pointNumber)) rec.pointNumbers.push(jr.pointNumber);
    for (const lp of linkedProposals) rec.sourceIds.add(lp.id);
  }
  const junctionInsights = Array.from(junctionInsightMap.entries()).map(([key, rec]) => ({
    pairKey: `junc_${key}`,
    type: 'junction',
    categoryId: 'road',
    title: `Combo Junction: ${rec.comboKeys.join('+')} (${rec.pointNumbers.map((n) => `Pt ${n}`).join(', ')})`,
    detail: `Connects ${rec.comboLabels.join(' & ')} where they meet`,
    pointNumbers: rec.pointNumbers,
    linkedCodes: rec.comboKeys,
    sourceIds: Array.from(rec.sourceIds),
    centerlinePoints: null
  }));

  // Step 4: Cross-feature corridor & context reasoning
  const baseInsights = detectCrossFeatureInsights(proposals, [...corridorInsights, ...junctionInsights]);

  // Step 5: Civil engineering & design association reasoning (road cross-sections,
  // curb & gutter assemblies, attached vs detached sidewalks, crosswalk crossings,
  // intersections, driveway cuts, fence-boundary/building/gate relationships)
  const designAssociations = analyzeCivilDesignAssociations(proposals, baseInsights, contextFeatures);
  const allInsights = [...baseInsights, ...designAssociations];

  // Gently adjust confidence if civil engineering checks flagged a warning
  for (const prop of proposals) {
    if (prop.engineeringWarnings?.length > 0) {
      prop.confidence = Math.max(30, prop.confidence - Math.min(12, prop.engineeringWarnings.length * 6));
      prop.confidenceLevel = prop.confidence >= 80 ? 'high' : prop.confidence >= 58 ? 'medium' : 'review';
    }
  }

  // Build unfamiliar code review queue with geometric + contextual engineering guesses
  const unfamiliarCodes = Array.from(unfamiliarMap.values())
    .map((unk) => {
      let topLayer = '';
      let topCount = -1;
      for (const [lyr, cnt] of unk.layerCounts.entries()) {
        if (cnt > topCount) {
          topCount = cnt;
          topLayer = lyr;
        }
      }
      const ctxGuess = guessUnknownCodeFromContext(unk.points, unk.baseCode, contextFeatures.knownFeatures);
      const guess = ctxGuess || guessUnknownCodeCategory(unk.points, unk.baseCode, topLayer);
      return {
        baseCode: unk.baseCode,
        stringKeys: Array.from(unk.stringKeys).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
        sampleDescriptions: unk.sampleDescriptions,
        count: unk.points.length,
        pointNumbers: unk.points.map((p) => Number(p.number)).sort((a, b) => a - b),
        layerHint: topLayer,
        layerSuggested: unk.layerSuggested,
        guessedCategoryId: guess.categoryId,
        guessReason: guess.reason
      };
    })
    .sort((a, b) => b.count - a.count || a.baseCode.localeCompare(b.baseCode, undefined, { numeric: true }));

  // Summary breakdown by category
  const byCategory = {};
  for (const p of proposals) {
    byCategory[p.categoryId] = (byCategory[p.categoryId] || 0) + 1;
  }

  const learnedAppliedCount = new Set([
    ...proposals.filter((p) => p.isLearned).map((p) => p.baseCode),
    ...skipped.filter((s) => s.isLearned).map((s) => s.baseCode)
  ]).size;

  const comboJunctionsCount = new Set(comboJunctionRecords.map((j) => j.pointNumber)).size;
  const engineeringWarningsCount = proposals.filter((p) => p.engineeringWarnings?.length > 0).length;

  return {
    proposals,
    skipped,
    insights: allInsights,
    designAssociations,
    unfamiliarCodes,
    intent,
    summary: {
      totalProposals: proposals.length,
      totalPointsConnected: new Set(proposals.flatMap((p) => p.pointNumbers)).size,
      totalSkippedGroups: skipped.length,
      corridorsDetected: allInsights.filter((i) => i.type === 'corridor').length,
      comboJunctionsCount,
      designAssociationsCount: designAssociations.length,
      engineeringWarningsCount,
      unfamiliarCount: unfamiliarCodes.length,
      learnedAppliedCount,
      byCategory
    }
  };
}
