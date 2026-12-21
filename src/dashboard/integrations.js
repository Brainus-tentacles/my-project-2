/**
 * Topcon MAGNET Field & Autodesk Civil 3D integration helpers.
 * Pure ESM, zero external dependencies.
 *
 * Covers:
 *  - Topcon MAGNET Field F2F point export (ST / END / CLOSE / PC / PT control codes)
 *  - Topcon MAGNET Code Library (.mxl XML) import & export
 *  - Topcon / Carlson / TDS Raw Observation Log (.rw5 / .raw) import & export
 *  - Automatic Field-to-Finish (F2F) linework extraction from coded point shots
 *  - Bidirectional MAGNET <-> Civil 3D F2F control-code translator
 *  - Civil 3D Description Key Set CSV, Figure Prefix Database CSV
 *  - Civil 3D enhanced LandXML 1.2 (CgPoints, PlanFeatures, Parcels, CoordinateSystem)
 *  - Civil 3D enhanced Field Book (.fbk) with setup/instrument metadata
 */

export const DEFAULT_CODE_LIBRARY = [
  { code: 'BM', desc: 'Benchmark Brass Disk', type: 'Point', layer: 'Control', c3dLayer: 'V-NODE-CTRL', color: '#DC2626', f2f: false },
  { code: 'CP', desc: 'Control Point / Hub & Tack', type: 'Point', layer: 'Control', c3dLayer: 'V-NODE-CTRL', color: '#DC2626', f2f: false },
  { code: 'IPF', desc: 'Iron Pipe / Rebar Found', type: 'Point', layer: 'Boundary', c3dLayer: 'V-PROP-CORN', color: '#4E3BC9', f2f: false },
  { code: 'IPS', desc: 'Iron Pin / Rebar Set', type: 'Point', layer: 'Boundary', c3dLayer: 'V-PROP-CORN', color: '#4E3BC9', f2f: false },
  { code: 'MON', desc: 'Concrete Monument', type: 'Point', layer: 'Boundary', c3dLayer: 'V-PROP-CORN', color: '#4E3BC9', f2f: false },
  { code: 'BNDRY', desc: 'Boundary / Parcel Line', type: 'Line', layer: 'Boundary', c3dLayer: 'V-PROP-BNDY', color: '#4E3BC9', f2f: true },
  { code: 'BLDG', desc: 'Building Footprint', type: 'Line', layer: 'Boundary', c3dLayer: 'V-BLDG-OTLN', color: '#181615', f2f: true },
  { code: 'FNC', desc: 'Fence Line', type: 'Line', layer: 'Boundary', c3dLayer: 'V-SITE-FENC', color: '#7C3AED', f2f: true },
  { code: 'CL', desc: 'Road Centerline', type: 'Line', layer: 'Road', c3dLayer: 'V-ROAD-CNTR', color: '#EA580C', f2f: true },
  { code: 'EOP', desc: 'Edge of Pavement', type: 'Line', layer: 'Road', c3dLayer: 'V-ROAD-EDGE', color: '#EA580C', f2f: true },
  { code: 'BOC', desc: 'Back of Curb', type: 'Line', layer: 'Road', c3dLayer: 'V-ROAD-CURB', color: '#D97706', f2f: true },
  { code: 'FL', desc: 'Flowline / Gutter', type: 'Line', layer: 'Road', c3dLayer: 'V-ROAD-GUTR', color: '#0284C7', f2f: true },
  { code: 'SD', desc: 'Storm Drain Pipe / Structure', type: 'Line', layer: 'Utility', c3dLayer: 'V-STRM-PIPE', color: '#0891B2', f2f: true },
  { code: 'SS', desc: 'Sanitary Sewer', type: 'Line', layer: 'Utility', c3dLayer: 'V-SSWR-PIPE', color: '#16A34A', f2f: true },
  { code: 'WM', desc: 'Water Main', type: 'Line', layer: 'Utility', c3dLayer: 'V-WATR-PIPE', color: '#2563EB', f2f: true },
  { code: 'MH', desc: 'Manhole Rim / Invert', type: 'Point', layer: 'Utility', c3dLayer: 'V-NODE-STRM', color: '#0891B2', f2f: false },
  { code: 'CB', desc: 'Catch Basin Grate', type: 'Point', layer: 'Utility', c3dLayer: 'V-NODE-STRM', color: '#0891B2', f2f: false },
  { code: 'PP', desc: 'Power / Utility Pole', type: 'Point', layer: 'Utility', c3dLayer: 'V-UTIL-POLE', color: '#CA8A04', f2f: false },
  { code: 'TREE', desc: 'Tree Trunk / Drip', type: 'Point', layer: 'Topo', c3dLayer: 'V-NODE-TREE', color: '#15803D', f2f: false },
  { code: 'GS', desc: 'Ground Shot / Spot Elev', type: 'Point', layer: 'Topo', c3dLayer: 'V-TOPO-SHOT', color: '#64748B', f2f: false }
];

function xmlEsc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function csvEsc(str) {
  const s = String(str ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Resolve a base feature code (without trailing string number) to NCS Civil 3D layer & description.
 */
export function resolveCodeEntry(rawCode = '', layerHint = '') {
  const token = String(rawCode || '').trim().split(/\s+/)[0].toUpperCase().replace(/\d+$/, '');
  const exact = DEFAULT_CODE_LIBRARY.find((c) => c.code === token);
  if (exact) return exact;
  const fallbackLayer = layerHint || 'Topo';
  const c3dMap = {
    Control: 'V-NODE-CTRL',
    Boundary: 'V-PROP-BNDY',
    Road: 'V-ROAD-EDGE',
    Utility: 'V-UTIL-MISC',
    Topo: 'V-TOPO-SHOT'
  };
  return {
    code: token || 'SHOT',
    desc: String(rawCode || 'Survey Shot').trim(),
    type: 'Point',
    layer: fallbackLayer,
    c3dLayer: c3dMap[fallbackLayer] || 'V-TOPO-SHOT',
    color: '#4E3BC9',
    f2f: false
  };
}

/**
 * Build merged code library combining DEFAULT_CODE_LIBRARY with codes present in a project.
 */
export function buildProjectCodeLibrary(project = {}) {
  const map = new Map(DEFAULT_CODE_LIBRARY.map((c) => [c.code, { ...c }]));
  for (const p of project.points || []) {
    const token = String(p.code || '').trim().split(/\s+/)[0].toUpperCase().replace(/\d+$/, '');
    if (token && !map.has(token)) {
      map.set(token, resolveCodeEntry(p.code, p.layer));
    }
  }
  for (const lw of project.linework || []) {
    const raw = String(lw.name || lw.layer || 'LINE').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6) || 'LINE';
    if (!map.has(raw)) {
      const base = resolveCodeEntry(raw, lw.layer);
      map.set(raw, { ...base, code: raw, desc: lw.name || base.desc, type: 'Line', f2f: true });
    }
  }
  return Array.from(map.values());
}

// =========================================================
// Topcon MAGNET Field Code Library (.mxl XML)
// =========================================================

export function serializeMagnetCodeLibraryMxl(project = {}, options = {}) {
  const prefix = String(options.layerPrefix || '').trim();
  const libName = String(options.name || project.jobNumber || 'FIELDOPS').replace(/[^a-zA-Z0-9_-]+/g, '');
  const codes = buildProjectCodeLibrary(project);

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<MagnetCodeLibrary version="1.0" name="${xmlEsc(libName)}" source="JSI FieldOps">`,
    `  <Metadata created="${new Date().toISOString()}" units="${xmlEsc(options.units || 'US_SURVEY_FT')}" />`,
    '  <Codes>'
  ];

  for (const c of codes) {
    const fullLayer = prefix ? `${prefix}${c.c3dLayer.replace(/^V-/, '')}` : c.c3dLayer;
    lines.push(
      `    <Code name="${xmlEsc(c.code)}" description="${xmlEsc(c.desc)}" type="${xmlEsc(c.type)}" ` +
      `layer="${xmlEsc(fullLayer)}" color="${xmlEsc(c.color)}" linework="${c.f2f ? 'true' : 'false'}" ` +
      `controlStyle="ST_END_CLOSE" />`
    );
  }

  lines.push('  </Codes>');
  lines.push('</MagnetCodeLibrary>');
  return lines.join('\n');
}

export function parseMagnetCodeLibraryMxl(xmlText = '') {
  const codes = [];
  const errors = [];
  const regex = /<Code\b([^>]*?)\/?>/gi;
  let m;
  while ((m = regex.exec(String(xmlText || ''))) !== null) {
    const attrs = m[1];
    const getAttr = (k) => {
      const am = attrs.match(new RegExp(`\\b${k}\\s*=\\s*["']([^"']*)["']`, 'i'));
      return am ? am[1] : '';
    };
    const code = getAttr('name') || getAttr('code');
    if (!code) continue;
    codes.push({
      code: code.toUpperCase(),
      desc: getAttr('description') || getAttr('desc') || code,
      type: /line/i.test(getAttr('type')) || getAttr('linework') === 'true' ? 'Line' : 'Point',
      layer: getAttr('layer') || 'V-TOPO-SHOT',
      color: getAttr('color') || '#4E3BC9',
      f2f: getAttr('linework') === 'true' || /line/i.test(getAttr('type'))
    });
  }
  if (codes.length === 0) {
    errors.push('No <Code> entries found in code library XML.');
  }
  return { codes, errors };
}

// =========================================================
// Topcon / Carlson / TDS Raw Observation Log (.rw5 / .raw)
// =========================================================

export function serializeMagnetRawRw5(project = {}, fieldBook = null) {
  const h = fieldBook?.header || {};
  const s = fieldBook?.setup || {};
  const jobName = (h.jobFile || project.jobNumber || project.name || 'FIELDOPS').replace(/\.mjf$/i, '');
  const now = new Date();
  const dateStr = h.date || now.toISOString().slice(0, 10);
  const timeStr = now.toTimeString().slice(0, 8);

  const lines = [
    `JB,NM${jobName},DT${dateStr},TM${timeStr}`,
    `MO,AD0,UN2,SF1.00000000,EC1,EO0.0,AU0`,
    `--Generated by JSI FieldOps (Johnstons Surveying Inc)`,
    `--SITE:${h.site || project.location || ''}`,
    `--DATUM:${h.coordSys || project.datum || 'NAD83 / State Plane'}`,
    `--UNITS:${h.units || 'US SURVEY FT'}`
  ];

  if (h.crewInst || h.crewRod) {
    lines.push(`--CREW:INST=${h.crewInst || ''};ROD=${h.crewRod || ''}`);
  }
  if (h.weather) {
    lines.push(`--WEATHER:${h.weather}`);
  }
  if (s.occupyPt) {
    lines.push(`LS,HI${s.hi || '5.00'},HR${s.hr || '5.00'}`);
    lines.push(`OC,OP${s.occupyPt},N 0.000,E 0.000,EL0.000,--OCCUPY ${s.mode || ''}`);
  }

  for (const p of project.points || []) {
    const cleanCode = String(p.code || 'SHOT').replace(/,/g, ' ').trim();
    lines.push(
      `SP,PN${p.number},N ${Number(p.northing).toFixed(4)},E ${Number(p.easting).toFixed(4)},EL${Number(p.elevation || 0).toFixed(4)},--${cleanCode}`
    );
  }

  return lines.join('\r\n');
}

/**
 * Parse Topcon / Carlson / TDS .rw5 / .raw files.
 * Extracts stored points (SP / PT records), job metadata (JB / MO), and auto-links F2F linework.
 */
export function parseMagnetRawRw5(text = '') {
  const lines = String(text || '').split(/\r?\n/);
  const points = [];
  const errors = [];
  const seen = new Set();
  let jobName = '';
  let units = 'US Survey FT';

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw) continue;

    if (raw.startsWith('JB,')) {
      const nm = raw.match(/,NM([^,]*)/i);
      if (nm) jobName = nm[1].trim();
      continue;
    }
    if (raw.startsWith('MO,')) {
      if (/,UN1\b/i.test(raw)) units = 'Meters';
      else if (/,UN2\b/i.test(raw)) units = 'US Survey FT';
      else if (/,UN0\b/i.test(raw)) units = 'Feet';
      continue;
    }

    // SP,PN100,N 5000.000,E 5000.000,EL412.500,--BM1 BRASS DISK
    if (/^(?:SP|PT),/i.test(raw)) {
      const pn = raw.match(/,PN([^,]+)/i);
      const nor = raw.match(/,N\s*([-+]?\d+(?:\.\d+)?)/i);
      const eas = raw.match(/,E\s*([-+]?\d+(?:\.\d+)?)/i);
      const el = raw.match(/,EL\s*([-+]?\d+(?:\.\d+)?)/i);
      const descMatch = raw.match(/,--(.*)$/);

      if (!pn || !nor || !eas) {
        errors.push(`Line ${i + 1}: Incomplete SP/PT record`);
        continue;
      }

      const num = parseInt(pn[1].trim(), 10);
      if (!Number.isFinite(num)) {
        errors.push(`Line ${i + 1}: Invalid point number "${pn[1]}"`);
        continue;
      }
      const code = descMatch ? descMatch[1].trim() : 'SHOT';
      const entry = resolveCodeEntry(code);

      if (!seen.has(num)) {
        seen.add(num);
        points.push({
          number: num,
          northing: parseFloat(nor[1]),
          easting: parseFloat(eas[1]),
          elevation: el ? parseFloat(el[1]) : 0,
          code: code || 'SHOT',
          layer: entry.layer
        });
      }
    }
  }

  const linework = extractF2fLineworkFromPoints(points);
  return {
    kind: 'cad',
    points,
    linework,
    cadEntities: [],
    cadLayers: [],
    metadata: {
      format: 'Topcon / Carlson RAW (.rw5)',
      version: jobName || 'Field Observation Log',
      units
    },
    errors
  };
}

// =========================================================
// Field-to-Finish (F2F) Linework Extraction & Translation
// =========================================================

/**
 * Inspect point descriptions for Topcon MAGNET (ST / END / CLOSE / CL) or
 * Civil 3D (B / BEG / E / END / CLS / CLOSE) control codes and build linework polylines.
 */
export function extractF2fLineworkFromPoints(points = []) {
  const active = new Map(); // figureKey -> { layer, name, pointNumbers: [] }
  const finished = [];

  for (const p of points || []) {
    const rawDesc = String(p.code || '').trim();
    if (!rawDesc) continue;
    const tokens = rawDesc.split(/\s+/);
    if (tokens.length === 0) continue;

    let ctrl = null;
    let figToken = null;

    const first = tokens[0].toUpperCase();
    const last = tokens[tokens.length - 1].toUpperCase();

    // Civil 3D prefix form: "B EOP1", "BEG FL1", "E EOP1", "CLS BNDRY1"
    if (['B', 'BEG', 'START', 'ST'].includes(first) && tokens.length >= 2) {
      ctrl = 'ST';
      figToken = tokens[1].toUpperCase();
    } else if (['E', 'END'].includes(first) && tokens.length >= 2) {
      ctrl = 'END';
      figToken = tokens[1].toUpperCase();
    } else if (['CLS', 'CLOSE', 'CL'].includes(first) && tokens.length >= 2) {
      ctrl = 'CLOSE';
      figToken = tokens[1].toUpperCase();
    } else if (['ST', 'BEG', 'START', 'B'].includes(last) && tokens.length >= 2) {
      // Topcon MAGNET suffix form: "EOP1 ST", "BNDRY1 CLOSE"
      ctrl = 'ST';
      figToken = first;
    } else if (['END', 'E'].includes(last) && tokens.length >= 2) {
      ctrl = 'END';
      figToken = first;
    } else if (['CLOSE', 'CLS', 'CL'].includes(last) && tokens.length >= 2) {
      ctrl = 'CLOSE';
      figToken = first;
    } else if (/[A-Z]+\d+$/i.test(first)) {
      // Implicit string continuation if already active (e.g. "EOP1")
      if (active.has(first)) {
        active.get(first).pointNumbers.push(Number(p.number));
      }
      continue;
    } else {
      continue;
    }

    if (!figToken) continue;

    if (ctrl === 'ST') {
      if (active.has(figToken)) {
        const prev = active.get(figToken);
        if (prev.pointNumbers.length >= 2) finished.push(prev);
      }
      const meta = resolveCodeEntry(figToken, p.layer);
      active.set(figToken, {
        name: figToken,
        layer: meta.layer,
        closed: false,
        pointNumbers: [Number(p.number)]
      });
    } else if (ctrl === 'END') {
      const cur = active.get(figToken);
      if (cur) {
        cur.pointNumbers.push(Number(p.number));
        if (cur.pointNumbers.length >= 2) finished.push(cur);
        active.delete(figToken);
      }
    } else if (ctrl === 'CLOSE') {
      const cur = active.get(figToken);
      if (cur) {
        cur.pointNumbers.push(Number(p.number));
        cur.closed = cur.pointNumbers.length >= 3;
        if (cur.pointNumbers.length >= 2) finished.push(cur);
        active.delete(figToken);
      }
    }
  }

  for (const leftover of active.values()) {
    if (leftover.pointNumbers.length >= 2) finished.push(leftover);
  }

  return finished.map((lw, idx) => ({
    id: `lw_f2f_${idx + 1}_${lw.name}`,
    name: `${lw.name} (F2F)`,
    layer: lw.layer,
    closed: Boolean(lw.closed),
    pointNumbers: lw.pointNumbers
  }));
}

/**
 * Export project points in PNEZD or PENZD order with Topcon MAGNET F2F control codes
 * (ST / END / CLOSE) appended from the project's linework so MAGNET draws lines on import.
 */
export function serializeMagnetF2fPoints(project = {}, options = {}) {
  const order = options.order === 'penzd' ? 'penzd' : 'pnezd';
  const delim = options.delimiter ?? ',';
  const includeHeader = options.includeHeader !== false;

  // Map point number -> control tags from project linework
  const ptTags = new Map();
  const addTag = (num, tag) => {
    const key = Number(num);
    if (!ptTags.has(key)) ptTags.set(key, []);
    ptTags.get(key).push(tag);
  };

  (project.linework || []).forEach((lw, idx) => {
    const base = String(lw.name || lw.layer || 'LN').toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 6) || 'LN';
    const strCode = /\d$/.test(base) ? base : `${base}${idx + 1}`;
    const nums = lw.pointNumbers || [];
    nums.forEach((n, i) => {
      if (i === 0) addTag(n, `${strCode} ST`);
      else if (i === nums.length - 1) addTag(n, lw.closed ? `${strCode} CLOSE` : `${strCode} END`);
      else addTag(n, strCode);
    });
  });

  const rows = [];
  if (includeHeader) {
    rows.push(
      (order === 'penzd'
        ? ['Point', 'Easting', 'Northing', 'Elevation', 'Description']
        : ['Point', 'Northing', 'Easting', 'Elevation', 'Description']
      ).join(delim)
    );
  }

  for (const p of project.points || []) {
    const tags = ptTags.get(Number(p.number));
    const desc = tags?.length ? `${p.code || 'SHOT'} ${tags.join(' ')}` : (p.code || 'SHOT');
    const cleanDesc = delim === ',' ? desc.replace(/,/g, ' ') : desc;
    const cols = order === 'penzd'
      ? [p.number, Number(p.easting).toFixed(4), Number(p.northing).toFixed(4), Number(p.elevation || 0).toFixed(4), cleanDesc]
      : [p.number, Number(p.northing).toFixed(4), Number(p.easting).toFixed(4), Number(p.elevation || 0).toFixed(4), cleanDesc];
    rows.push(cols.join(delim));
  }
  return rows.join('\n');
}

/**
 * Translate F2F control codes in a pasted point file between:
 *  - 'magnet-to-civil3d': "EOP1 ST" -> "B EOP1", "EOP1 END" -> "E EOP1", "EOP1 CLOSE" -> "CLS EOP1"
 *  - 'civil3d-to-magnet': "B EOP1" -> "EOP1 ST", "E EOP1" -> "EOP1 END", "CLS EOP1" -> "EOP1 CLOSE"
 */
export function translateF2fCodes(text = '', direction = 'magnet-to-civil3d') {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => {
      if (!line.trim()) return line;
      const parts = line.split(',');
      if (parts.length < 5) return line;
      const descIdx = 4;
      let desc = parts.slice(descIdx).join(',').trim();
      if (direction === 'magnet-to-civil3d') {
        desc = desc
          .replace(/\b([A-Za-z][A-Za-z0-9]*)\s+(?:ST|START)\b/gi, 'B $1')
          .replace(/\b([A-Za-z][A-Za-z0-9]*)\s+END\b/gi, 'E $1')
          .replace(/\b([A-Za-z][A-Za-z0-9]*)\s+(?:CLOSE|CL)\b/gi, 'CLS $1');
      } else {
        desc = desc
          .replace(/\b(?:BEG|B|START)\s+([A-Za-z][A-Za-z0-9]*)\b/gi, '$1 ST')
          .replace(/\b(?:END|E)\s+([A-Za-z][A-Za-z0-9]*)\b/gi, '$1 END')
          .replace(/\b(?:CLS|CLOSE)\s+([A-Za-z][A-Za-z0-9]*)\b/gi, '$1 CLOSE');
      }
      return [...parts.slice(0, descIdx), desc].join(',');
    })
    .join('\n');
}

// =========================================================
// Autodesk Civil 3D Helpers (Desc Keys, Figure Prefixes, LandXML, FBK)
// =========================================================

export function serializeCivil3dDescKeysCsv(project = {}) {
  const codes = buildProjectCodeLibrary(project);
  const rows = ['Code,Full Description,Point Style,Point Label Style,Layer,Scale Parameter'];
  for (const c of codes) {
    rows.push(
      [c.code, c.desc, c.type === 'Point' ? c.code : 'Basic', 'Point#-Elevation-Description', c.c3dLayer, '1'].map(csvEsc).join(',')
    );
  }
  return rows.join('\n');
}

export function serializeCivil3dFigurePrefixCsv(project = {}) {
  const codes = buildProjectCodeLibrary(project).filter((c) => c.f2f || c.type === 'Line');
  const rows = ['Name,Breakline,Lot Line,Layer,Style,Site'];
  for (const c of codes) {
    const isBreak = ['CL', 'EOP', 'BOC', 'FL'].includes(c.code) ? 'Yes' : 'No';
    const isLot = ['BNDRY', 'BLDG'].includes(c.code) ? 'Yes' : 'No';
    rows.push([c.code, isBreak, isLot, c.c3dLayer, 'Basic', isLot === 'Yes' ? 'Site 1' : ''].map(csvEsc).join(','));
  }
  return rows.join('\n');
}

export function serializeCivil3dLandXmlEnhanced(project = {}, fieldBook = null) {
  const h = fieldBook?.header || {};
  const pts = project.points || [];
  const byNum = new Map(pts.map((p) => [Number(p.number), p]));
  const units = /meter/i.test(h.units || '') ? 'metric' : 'imperial';
  const nowIso = new Date().toISOString();

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2" date="' + nowIso.slice(0, 10) + '" time="' + nowIso.slice(11, 19) + '">',
    '  <Units>',
    units === 'metric'
      ? '    <Metric linearUnit="meter" areaUnit="squareMeter" elevationUnit="meter" />'
      : '    <Imperial linearUnit="USSurveyFoot" areaUnit="squareFoot" elevationUnit="USSurveyFoot" />',
    '  </Units>',
    `  <CoordinateSystem desc="${xmlEsc(h.coordSys || project.datum || 'NAD83 / State Plane')}" />`,
    `  <Project name="${xmlEsc(project.name || 'JSI FieldOps Project')}" desc="${xmlEsc(project.jobNumber || '')}" />`,
    '  <Application name="JSI FieldOps" manufacturer="Johnstons Surveying Inc" version="1.0" />',
    '  <CgPoints>'
  ];

  for (const p of pts) {
    lines.push(
      `    <CgPoint name="${xmlEsc(p.number)}" code="${xmlEsc(p.code || 'SHOT')}" desc="${xmlEsc(p.layer || 'Topo')}">` +
      `${Number(p.northing).toFixed(4)} ${Number(p.easting).toFixed(4)} ${Number(p.elevation || 0).toFixed(4)}</CgPoint>`
    );
  }
  lines.push('  </CgPoints>');

  // PlanFeatures for all linework
  if ((project.linework || []).length > 0) {
    lines.push('  <PlanFeatures>');
    for (const lw of project.linework) {
      const coords = (lw.pointNumbers || [])
        .map((n) => byNum.get(Number(n)))
        .filter(Boolean);
      if (coords.length < 2) continue;
      if (lw.closed) coords.push(coords[0]);
      lines.push(`    <PlanFeature name="${xmlEsc(lw.name || 'Figure')}">`);
      lines.push('      <CoordGeom>');
      for (let i = 0; i < coords.length - 1; i++) {
        const a = coords[i];
        const b = coords[i + 1];
        lines.push(
          `        <Line><Start>${Number(a.northing).toFixed(4)} ${Number(a.easting).toFixed(4)} ${Number(a.elevation || 0).toFixed(4)}</Start>` +
          `<End>${Number(b.northing).toFixed(4)} ${Number(b.easting).toFixed(4)} ${Number(b.elevation || 0).toFixed(4)}</End></Line>`
        );
      }
      lines.push('      </CoordGeom>');
      lines.push('    </PlanFeature>');
    }
    lines.push('  </PlanFeatures>');
  }

  // Parcels for closed Boundary linework
  const closedParcels = (project.linework || []).filter(
    (lw) => lw.closed && (lw.pointNumbers || []).length >= 3 && /bound|parcel|lot/i.test(`${lw.layer} ${lw.name}`)
  );
  if (closedParcels.length > 0) {
    lines.push('  <Parcels name="Site Parcels">');
    for (const lw of closedParcels) {
      const coords = lw.pointNumbers.map((n) => byNum.get(Number(n))).filter(Boolean);
      if (coords.length < 3) continue;
      lines.push(`    <Parcel name="${xmlEsc(lw.name || 'Parcel')}">`);
      lines.push('      <CoordGeom>');
      for (let i = 0; i < coords.length; i++) {
        const a = coords[i];
        const b = coords[(i + 1) % coords.length];
        lines.push(
          `        <Line><Start>${Number(a.northing).toFixed(4)} ${Number(a.easting).toFixed(4)}</Start>` +
          `<End>${Number(b.northing).toFixed(4)} ${Number(b.easting).toFixed(4)}</End></Line>`
        );
      }
      lines.push('      </CoordGeom>');
      lines.push('    </Parcel>');
    }
    lines.push('  </Parcels>');
  }

  lines.push('</LandXML>');
  return lines.join('\n');
}

export function serializeCivil3dFbkEnhanced(project = {}, fieldBook = null) {
  const h = fieldBook?.header || {};
  const s = fieldBook?.setup || {};
  const isMetric = /meter/i.test(h.units || '');
  const lines = [
    `! JSI FieldOps -> Autodesk Civil 3D Survey Field Book`,
    `! JOB: ${h.jobFile || project.jobNumber || ''}  SITE: ${h.site || project.location || ''}`,
    `! CREW: ${h.crewInst || ''} / ${h.crewRod || ''}  DATUM: ${h.coordSys || project.datum || ''}`,
    `UNIT ${isMetric ? 'METER' : 'FOOT'}`,
    `HORIZ ANGLE RIGHT`,
    `VERT ANGLE ZENITH`
  ];

  if (s.occupyPt) {
    lines.push(`! SETUP MODE: ${s.mode || ''}  BS: ${s.bsPts || ''}  HI: ${s.hi || ''}`);
  }

  for (const p of project.points || []) {
    lines.push(
      `NEZ ${p.number} ${Number(p.northing).toFixed(4)} ${Number(p.easting).toFixed(4)} ${Number(p.elevation || 0).toFixed(4)} "${String(p.code || 'SHOT').replace(/"/g, "'")}"`
    );
  }

  for (const lw of project.linework || []) {
    const nums = lw.pointNumbers || [];
    if (nums.length < 2) continue;
    const figName = String(lw.name || lw.layer || 'FIG').toUpperCase().replace(/[^A-Z0-9]+/g, '');
    lines.push(`BEG ${figName}`);
    for (const n of nums) {
      lines.push(`CONT ${n}`);
    }
    if (lw.closed) lines.push('CLOSE');
    lines.push('END');
  }

  return lines.join('\r\n');
}

export const SAMPLE_RW5 = `JB,NM2026-104,DT2026-12-21,TM09:15:00
MO,AD0,UN2,SF1.00000000,EC1,EO0.0,AU0
LS,HI5.18,HR5.00
SP,PN500,N 5080.0000,E 5060.0000,EL413.2000,--EOP1 ST
SP,PN501,N 5082.5000,E 5110.0000,EL413.5000,--EOP1
SP,PN502,N 5085.0000,E 5165.0000,EL413.9000,--EOP1 END
SP,PN503,N 5110.0000,E 5080.0000,EL414.1000,--BM2 BRASS DISK`;

export const SAMPLE_MXL = `<?xml version="1.0" encoding="UTF-8"?>
<MagnetCodeLibrary version="1.0" name="JSI_SURVEY">
  <Codes>
    <Code name="BM" description="Benchmark" type="Point" layer="V-NODE-CTRL" color="#DC2626" linework="false" />
    <Code name="EOP" description="Edge of Pavement" type="Line" layer="V-ROAD-EDGE" color="#EA580C" linework="true" />
    <Code name="BLDG" description="Building Corner" type="Line" layer="V-BLDG-OTLN" color="#181615" linework="true" />
  </Codes>
</MagnetCodeLibrary>`;
