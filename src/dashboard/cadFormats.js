/**
 * AutoCAD & Autodesk Civil 3D format parsers, serializers, color tables,
 * and geometry helpers (100% pure ESM, zero external dependencies).
 *
 * Supported formats:
 *  - AutoCAD DXF (.dxf) — full read/write (POINT, LINE, LWPOLYLINE+bulge, POLYLINE/VERTEX,
 *    CIRCLE, ARC, ELLIPSE, SPLINE, TEXT, MTEXT, 3DFACE, INSERT, LAYER ACI colors)
 *  - AutoCAD DWG (.dwg) — binary header inspection, BMP thumbnail extraction,
 *    and LibreDWG WASM database normalizer
 *  - Civil 3D LandXML (.xml) — CgPoints, PlanFeatures, Alignments, Parcels, TIN Surfaces
 *  - Civil 3D Field Book (.fbk) — NE/NEZ points, BEG/CONT/END figures
 *  - AutoCAD Script (.scr) — -LAYER, POINT, LINE, PLINE, CIRCLE, TEXT
 *  - Delimited Point Files (.txt, .csv, .pts, .xyz, .asc, .nez, .pnezd) — PNEZD/PENZD/NEZ/ENZ
 */

import {
  extractF2fLineworkFromPoints,
  parseMagnetCodeLibraryMxl,
  parseMagnetRawRw5
} from './integrations.js';

export const CAD_ACCEPT_ATTR =
  '.dwg,.dxf,.xml,.txt,.csv,.pts,.xyz,.asc,.nez,.fbk,.scr,.rw5,.raw,.tds,.mxl,.geojson,.json';

// AutoCAD Color Index (ACI) -> Readable Hex on light canvas
const ACI_BASIC = {
  0: '#1E1B2E',
  1: '#DC2626', // Red
  2: '#CA8A04', // Yellow (darkened for light background legibility)
  3: '#16A34A', // Green
  4: '#0891B2', // Cyan
  5: '#2563EB', // Blue
  6: '#C026D3', // Magenta
  7: '#1E1B2E', // White/Black adaptive
  8: '#64748B', // Dark Gray
  9: '#94A3B8', // Light Gray
  10: '#EF4444',
  20: '#EA580C',
  30: '#F97316', // Orange
  40: '#D97706', // Amber
  50: '#CA8A04',
  60: '#65A30D',
  70: '#16A34A',
  80: '#059669',
  90: '#0D9488',
  100: '#0891B2',
  110: '#0284C7',
  120: '#2563EB',
  130: '#4F46E5',
  140: '#4E3BC9',
  150: '#6D28D9',
  160: '#7C3AED',
  170: '#9333EA',
  180: '#A21CAF',
  190: '#C026D3',
  200: '#DB2777',
  210: '#E11D48',
  220: '#BE123C',
  230: '#9F1239',
  240: '#881337',
  250: '#334155',
  251: '#475569',
  252: '#64748B',
  253: '#94A3B8',
  254: '#CBD5E1',
  255: '#64748B'
};

export function aciToHex(index) {
  const n = Math.abs(Math.round(Number(index) || 0));
  if (ACI_BASIC[n]) return ACI_BASIC[n];
  if (n >= 10 && n <= 249) {
    const hue = Math.round(((n - 10) / 240) * 360);
    const sat = n % 2 === 0 ? 72 : 52;
    const light = n % 10 >= 6 ? 34 : 42;
    return hslToHex(hue, sat, light);
  }
  return '#4E3BC9';
}

function hslToHex(h, s, l) {
  const sat = s / 100;
  const lig = l / 100;
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    const color = lig - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

const LAYER_HEX_TO_ACI = {
  control: 1,
  boundary: 5,
  road: 8,
  utility: 4,
  topo: 30,
  surface: 3,
  tin: 3
};

function layerToAci(layerName = '') {
  const key = String(layerName).toLowerCase();
  for (const [k, aci] of Object.entries(LAYER_HEX_TO_ACI)) {
    if (key.includes(k)) return aci;
  }
  return 7;
}

const DEFAULT_LAYER_COLORS = {
  Control: '#DC2626',
  Boundary: '#4E3BC9',
  Road: '#374151',
  Utility: '#0D9488',
  Topo: '#D97706',
  Surface: '#16A34A',
  TIN: '#16A34A'
};

export function inferLayerFromCode(code = '') {
  const c = String(code).toUpperCase();
  if (/\b(BM|CP|CONTROL|TBM|GPS|MON\s?CTRL)\b/.test(c)) return 'Control';
  if (/\b(IP|IPF|MON|COR|BNDY|BOUNDARY|PIN|FND|PL|PROP)\b/.test(c)) return 'Boundary';
  if (/\b(CL|EP|BOC|CURB|RD|ROAD|SW|ASPH|GUT|FL|DWY)\b/.test(c)) return 'Road';
  if (/\b(MH|SD|STM|SS|WM|UTIL|CB|INV|VALVE|HYD|FH|POLE|UP|OHW|GAS|ELEC|TEL)\b/.test(c)) return 'Utility';
  return 'Topo';
}

const DWG_VERSIONS = {
  AC1032: 'AutoCAD 2018–2026',
  AC1027: 'AutoCAD 2013–2017',
  AC1024: 'AutoCAD 2010–2012',
  AC1021: 'AutoCAD 2007–2009',
  AC1018: 'AutoCAD 2004–2006',
  AC1015: 'AutoCAD 2000–2002',
  AC1014: 'AutoCAD R14',
  AC1012: 'AutoCAD R13',
  AC1009: 'AutoCAD R11 / R12',
  AC1006: 'AutoCAD R10',
  AC1004: 'AutoCAD R9'
};

const INSUNITS_MAP = {
  0: 'Unitless',
  1: 'Inches',
  2: 'Feet',
  3: 'Miles',
  4: 'Millimeters',
  5: 'Centimeters',
  6: 'Meters',
  7: 'Kilometers',
  21: 'US Survey Feet'
};

function sanitizeDxfLayer(layer = '0') {
  return String(layer).replace(/[^A-Za-z0-9_-]/g, '_').toUpperCase() || '0';
}

function stripMtextFormatting(raw = '') {
  let s = String(raw);
  s = s.replace(/\\P/gi, ' ');
  s = s.replace(/\\~/g, ' ');
  s = s.replace(/\\(?:[LlOoKk])/g, '');
  s = s.replace(/\\[ACFHQSTWacfhqstw][^;\\]*;/g, '');
  s = s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  s = s.replace(/[{}]/g, '');
  return s.replace(/\s+/g, ' ').trim();
}

function num(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function makeEntityColorResolver(layerMap) {
  return (layerName, entityAci) => {
    if (entityAci !== undefined && entityAci !== null && entityAci !== 256 && entityAci !== 0) {
      return aciToHex(entityAci);
    }
    const info = layerMap.get(layerName);
    if (info && info.color) return info.color;
    return DEFAULT_LAYER_COLORS[layerName] || '#4E3BC9';
  };
}

function ensureLayer(layerMap, name, color = null) {
  const clean = String(name || '0').trim() || '0';
  if (!layerMap.has(clean)) {
    layerMap.set(clean, {
      name: clean,
      color: color || DEFAULT_LAYER_COLORS[clean] || aciToHex(layerToAci(clean)),
      visible: true
    });
  } else if (color && !layerMap.get(clean).color) {
    layerMap.get(clean).color = color;
  }
  return clean;
}

// =========================================================
// Geometry Helpers for CAD Entities
// =========================================================

/**
 * Tessellates an AutoCAD polyline segment with bulge between p1 and p2.
 * Bulge = tan(includedAngle / 4); positive = CCW, negative = CW.
 */
export function bulgeToArcPoints(p1, p2, bulge, segments = 16) {
  const b = Number(bulge) || 0;
  if (Math.abs(b) < 1e-6) return [p1, p2];

  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-9) return [p1, p2];

  const theta = 4 * Math.atan(b); // signed included angle (CCW+)
  const sinHalf = Math.sin(theta / 2);
  if (Math.abs(sinHalf) < 1e-9) return [p1, p2];

  const radius = Math.abs(chord / (2 * sinHalf));
  // Signed offset from midpoint along left normal
  const cotHalf = Math.cos(theta / 2) / sinHalf;
  const midX = (p1.x + p2.x) / 2;
  const midY = (p1.y + p2.y) / 2;
  const offsetX = (-dy * cotHalf) / 2;
  const offsetY = (dx * cotHalf) / 2;
  const cx = midX + offsetX;
  const cy = midY + offsetY;

  const startAng = Math.atan2(p1.y - cy, p1.x - cx);
  const steps = Math.max(4, Math.min(64, Math.round(segments * Math.max(0.5, Math.abs(theta) / Math.PI))));
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ang = startAng + theta * t;
    out.push({
      x: cx + Math.cos(ang) * radius,
      y: cy + Math.sin(ang) * radius,
      z: (p1.z || 0) + ((p2.z || 0) - (p1.z || 0)) * t
    });
  }
  return out;
}

export function expandPolylineVertices(vertices = [], closed = false, segments = 14) {
  if (!Array.isArray(vertices) || vertices.length === 0) return [];
  const out = [];
  const count = closed ? vertices.length : vertices.length - 1;
  for (let i = 0; i < count; i++) {
    const p1 = vertices[i];
    const p2 = vertices[(i + 1) % vertices.length];
    if (Math.abs(Number(p1.bulge) || 0) > 1e-6) {
      const arcPts = bulgeToArcPoints(p1, p2, p1.bulge, segments);
      for (let j = 0; j < arcPts.length - 1; j++) out.push(arcPts[j]);
    } else {
      out.push(p1);
    }
  }
  if (!closed && vertices.length > 0) {
    out.push(vertices[vertices.length - 1]);
  }
  return out;
}

function sampleEllipsePoints(ent, segments = 32) {
  const cx = num(ent.cx);
  const cy = num(ent.cy);
  const cz = num(ent.cz);
  const mx = num(ent.mx, 1);
  const my = num(ent.my, 0);
  const ratio = num(ent.ratio, 0.5);
  const start = num(ent.startParam, 0);
  const end = num(ent.endParam, Math.PI * 2);
  const minorX = -my * ratio;
  const minorY = mx * ratio;
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const t = start + ((end - start) * i) / segments;
    pts.push({
      x: cx + mx * Math.cos(t) + minorX * Math.sin(t),
      y: cy + my * Math.cos(t) + minorY * Math.sin(t),
      z: cz
    });
  }
  return pts;
}

export function computeEntityBounds(entities = []) {
  let minE = Infinity;
  let maxE = -Infinity;
  let minN = Infinity;
  let maxN = -Infinity;

  const grow = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minE) minE = x;
    if (x > maxE) maxE = x;
    if (y < minN) minN = y;
    if (y > maxN) maxN = y;
  };

  for (const ent of entities) {
    if (!ent) continue;
    switch (ent.type) {
      case 'LINE':
        grow(ent.x1, ent.y1);
        grow(ent.x2, ent.y2);
        break;
      case 'POLYLINE':
      case '3DFACE':
        for (const v of ent.vertices || []) {
          grow(v.x, v.y);
        }
        break;
      case 'CIRCLE':
      case 'ARC': {
        const r = Math.abs(num(ent.radius));
        grow(ent.cx - r, ent.cy - r);
        grow(ent.cx + r, ent.cy + r);
        break;
      }
      case 'TEXT':
      case 'INSERT':
        grow(ent.x, ent.y);
        break;
      default:
        break;
    }
  }

  if (!Number.isFinite(minE)) return null;
  return { minE, maxE, minN, maxN };
}

export function summarizeEntityCounts(entities = []) {
  const counts = {};
  for (const e of entities) {
    const t = e?.type || 'OTHER';
    counts[t] = (counts[t] || 0) + 1;
  }
  return counts;
}

// =========================================================
// DXF Parser & Serializer
// =========================================================

export function parseDxf(text) {
  const rawLines = String(text || '').split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const code = Number(rawLines[i].trim());
    const val = rawLines[i + 1].trim();
    if (!Number.isNaN(code)) {
      pairs.push([code, val]);
    }
  }

  const layerMap = new Map();
  const resolveColor = makeEntityColorResolver(layerMap);
  const metadata = {
    format: 'AutoCAD DXF',
    version: 'Unknown',
    units: 'Unitless'
  };

  const points = [];
  const cadEntities = [];
  const warnings = [];
  let autoPt = 1000;

  let section = null;
  let i = 0;

  // First pass: HEADER + TABLES
  while (i < pairs.length) {
    const [code, val] = pairs[i];
    if (code === 0 && val === 'SECTION') {
      const next = pairs[i + 1];
      if (next && next[0] === 2) {
        section = next[1].toUpperCase();
        i += 2;
        continue;
      }
    }
    if (code === 0 && val === 'ENDSEC') {
      section = null;
      i++;
      continue;
    }

    if (section === 'HEADER' && code === 9) {
      const varName = val.toUpperCase();
      const next = pairs[i + 1];
      if (varName === '$ACADVER' && next) {
        metadata.version = `${next[1]} (${DWG_VERSIONS[next[1]] || 'DXF'})`;
      } else if (varName === '$INSUNITS' && next) {
        metadata.units = INSUNITS_MAP[Number(next[1])] || `Code ${next[1]}`;
      }
    } else if (section === 'TABLES' && code === 0 && val === 'LAYER') {
      let layerName = '';
      let aci = 7;
      let j = i + 1;
      while (j < pairs.length && pairs[j][0] !== 0) {
        const [lc, lv] = pairs[j];
        if (lc === 2) layerName = lv;
        if (lc === 62) aci = Number(lv);
        j++;
      }
      if (layerName) {
        const color = aciToHex(Math.abs(aci));
        const info = { name: layerName, color, visible: aci >= 0 };
        layerMap.set(layerName, info);
      }
      i = j;
      continue;
    }
    i++;
  }

  // Second pass: ENTITIES
  section = null;
  i = 0;
  let activePoly = null;

  while (i < pairs.length) {
    const [code, val] = pairs[i];
    if (code === 0 && val === 'SECTION') {
      const next = pairs[i + 1];
      if (next && next[0] === 2) {
        section = next[1].toUpperCase();
        i += 2;
        continue;
      }
    }
    if (code === 0 && val === 'ENDSEC') {
      if (activePoly && activePoly.vertices.length >= 2) {
        cadEntities.push(activePoly);
      }
      activePoly = null;
      section = null;
      i++;
      continue;
    }

    if (section === 'ENTITIES' && code === 0) {
      const entType = val.toUpperCase();
      const props = [];
      let j = i + 1;
      while (j < pairs.length && pairs[j][0] !== 0) {
        props.push(pairs[j]);
        j++;
      }

      const getFirst = (c, def = undefined) => {
        const f = props.find((p) => p[0] === c);
        return f ? f[1] : def;
      };

      if (entType === 'SEQEND' && activePoly) {
        if (activePoly.vertices.length >= 2) {
          cadEntities.push(activePoly);
        }
        activePoly = null;
        i = j;
        continue;
      }

      const layer = ensureLayer(layerMap, getFirst(8, '0'));
      const aciRaw = getFirst(62);
      const aciVal = aciRaw !== undefined ? Number(aciRaw) : undefined;
      const color = resolveColor(layer, aciVal);

      if (entType === 'POINT') {
        points.push({
          number: autoPt++,
          easting: num(getFirst(10)),
          northing: num(getFirst(20)),
          elevation: num(getFirst(30)),
          code: layer !== '0' ? layer : 'DXF_PT',
          layer
        });
      } else if (entType === 'LINE') {
        cadEntities.push({
          type: 'LINE',
          x1: num(getFirst(10)),
          y1: num(getFirst(20)),
          z1: num(getFirst(30)),
          x2: num(getFirst(11)),
          y2: num(getFirst(21)),
          z2: num(getFirst(31)),
          layer,
          color
        });
      } else if (entType === 'LWPOLYLINE') {
        const flags = num(getFirst(70), 0);
        const closed = (flags & 1) === 1;
        const elev = num(getFirst(38), 0);
        const vertices = [];
        let current = null;
        for (const [pc, pv] of props) {
          if (pc === 10) {
            if (current) vertices.push(current);
            current = { x: num(pv), y: 0, z: elev, bulge: 0 };
          } else if (pc === 20 && current) {
            current.y = num(pv);
          } else if (pc === 42 && current) {
            current.bulge = num(pv);
          }
        }
        if (current) vertices.push(current);
        if (vertices.length >= 2) {
          cadEntities.push({ type: 'POLYLINE', closed, vertices, layer, color });
        }
      } else if (entType === 'POLYLINE') {
        const flags = num(getFirst(70), 0);
        activePoly = {
          type: 'POLYLINE',
          closed: (flags & 1) === 1,
          vertices: [],
          layer,
          color
        };
      } else if (entType === 'VERTEX' && activePoly) {
        activePoly.vertices.push({
          x: num(getFirst(10)),
          y: num(getFirst(20)),
          z: num(getFirst(30)),
          bulge: num(getFirst(42), 0)
        });
      } else if (entType === 'CIRCLE') {
        cadEntities.push({
          type: 'CIRCLE',
          cx: num(getFirst(10)),
          cy: num(getFirst(20)),
          cz: num(getFirst(30)),
          radius: num(getFirst(40)),
          layer,
          color
        });
      } else if (entType === 'ARC') {
        cadEntities.push({
          type: 'ARC',
          cx: num(getFirst(10)),
          cy: num(getFirst(20)),
          cz: num(getFirst(30)),
          radius: num(getFirst(40)),
          startAngle: num(getFirst(50), 0),
          endAngle: num(getFirst(51), 180),
          layer,
          color
        });
      } else if (entType === 'ELLIPSE') {
        const sampled = sampleEllipsePoints({
          cx: num(getFirst(10)),
          cy: num(getFirst(20)),
          cz: num(getFirst(30)),
          mx: num(getFirst(11), 1),
          my: num(getFirst(21), 0),
          ratio: num(getFirst(40), 0.5),
          startParam: num(getFirst(41), 0),
          endParam: num(getFirst(42), Math.PI * 2)
        });
        cadEntities.push({
          type: 'POLYLINE',
          closed: Math.abs(num(getFirst(42), Math.PI * 2) - num(getFirst(41), 0)) >= Math.PI * 1.99,
          vertices: sampled,
          layer,
          color
        });
      } else if (entType === 'SPLINE') {
        // Prefer fit points (11/21/31), fall back to control points (10/20/30)
        const fitPts = [];
        const ctrlPts = [];
        let fCur = null;
        let cCur = null;
        for (const [pc, pv] of props) {
          if (pc === 11) {
            if (fCur) fitPts.push(fCur);
            fCur = { x: num(pv), y: 0, z: 0 };
          } else if (pc === 21 && fCur) fCur.y = num(pv);
          else if (pc === 31 && fCur) fCur.z = num(pv);
          else if (pc === 10) {
            if (cCur) ctrlPts.push(cCur);
            cCur = { x: num(pv), y: 0, z: 0 };
          } else if (pc === 20 && cCur) cCur.y = num(pv);
          else if (pc === 30 && cCur) cCur.z = num(pv);
        }
        if (fCur) fitPts.push(fCur);
        if (cCur) ctrlPts.push(cCur);
        const verts = fitPts.length >= 2 ? fitPts : ctrlPts;
        if (verts.length >= 2) {
          cadEntities.push({
            type: 'POLYLINE',
            closed: (num(getFirst(70), 0) & 1) === 1,
            vertices: verts,
            layer,
            color
          });
        }
      } else if (entType === 'TEXT' || entType === 'MTEXT') {
        const textParts = props.filter((p) => p[0] === 1 || p[0] === 3).map((p) => p[1]).join('');
        const cleanText = entType === 'MTEXT' ? stripMtextFormatting(textParts) : textParts.trim();
        if (cleanText) {
          cadEntities.push({
            type: 'TEXT',
            x: num(getFirst(10)),
            y: num(getFirst(20)),
            z: num(getFirst(30)),
            text: cleanText,
            height: num(getFirst(40), 2.5),
            rotation: num(getFirst(50), 0),
            layer,
            color
          });
        }
      } else if (entType === '3DFACE') {
        const v1 = { x: num(getFirst(10)), y: num(getFirst(20)), z: num(getFirst(30)) };
        const v2 = { x: num(getFirst(11)), y: num(getFirst(21)), z: num(getFirst(31)) };
        const v3 = { x: num(getFirst(12)), y: num(getFirst(22)), z: num(getFirst(32)) };
        const v4 = { x: num(getFirst(13), v3.x), y: num(getFirst(23), v3.y), z: num(getFirst(33), v3.z) };
        const verts = [v1, v2, v3];
        if (Math.hypot(v4.x - v3.x, v4.y - v3.y) > 1e-6) {
          verts.push(v4);
        }
        cadEntities.push({ type: '3DFACE', vertices: verts, layer, color });
      } else if (entType === 'INSERT') {
        cadEntities.push({
          type: 'INSERT',
          x: num(getFirst(10)),
          y: num(getFirst(20)),
          z: num(getFirst(30)),
          blockName: getFirst(2, 'BLOCK'),
          layer,
          color
        });
      }

      i = j;
      continue;
    }
    i++;
  }

  return {
    kind: 'cad',
    points,
    linework: [],
    cadEntities,
    cadLayers: Array.from(layerMap.values()),
    metadata,
    errors: warnings
  };
}

/**
 * Generates a full valid ASCII AutoCAD DXF (AC1015 / AutoCAD 2000+)
 * with HEADER, TABLES/LAYER, and ENTITIES for points, linework, and CAD overlays.
 */
export function serializeDxf(project) {
  const points = Array.isArray(project?.points) ? project.points : [];
  const linework = Array.isArray(project?.linework) ? project.linework : [];
  const cadEntities = Array.isArray(project?.cadEntities) ? project.cadEntities : [];
  const byNumber = new Map(points.map((p) => [Number(p.number), p]));

  // Collect all unique layer names
  const layerNames = new Set(['0']);
  for (const p of points) layerNames.add(sanitizeDxfLayer(p.layer || 'POINTS'));
  for (const lw of linework) layerNames.add(sanitizeDxfLayer(lw.layer || 'LINEWORK'));
  for (const e of cadEntities) layerNames.add(sanitizeDxfLayer(e.layer || '0'));

  const lines = [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$ACADVER', '1', 'AC1015',
    '9', '$INSUNITS', '70', '2',
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'TABLES',
    '0', 'TABLE',
    '2', 'LAYER',
    '70', String(layerNames.size)
  ];

  for (const lname of layerNames) {
    lines.push(
      '0', 'LAYER',
      '2', lname,
      '70', '0',
      '62', String(layerToAci(lname)),
      '6', 'CONTINUOUS'
    );
  }

  lines.push(
    '0', 'ENDTAB',
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'ENTITIES'
  );

  // Survey points + text labels
  for (const p of points) {
    const layer = sanitizeDxfLayer(p.layer || 'POINTS');
    lines.push(
      '0', 'POINT',
      '8', layer,
      '10', Number(p.easting).toFixed(4),
      '20', Number(p.northing).toFixed(4),
      '30', Number(p.elevation || 0).toFixed(4)
    );
    lines.push(
      '0', 'TEXT',
      '8', `${layer}_TEXT`,
      '10', (Number(p.easting) + 1.5).toFixed(4),
      '20', (Number(p.northing) + 1.5).toFixed(4),
      '30', Number(p.elevation || 0).toFixed(4),
      '40', '2.5',
      '1', `${p.number} ${p.code || ''}`.trim()
    );
  }

  // Project linework strings
  for (const lw of linework) {
    const resolved = (lw.pointNumbers || []).map((n) => byNumber.get(Number(n))).filter(Boolean);
    if (resolved.length < 2) continue;
    const layer = sanitizeDxfLayer(lw.layer || 'LINEWORK');
    lines.push(
      '0', 'LWPOLYLINE',
      '8', layer,
      '90', String(resolved.length),
      '70', lw.closed ? '1' : '0'
    );
    for (const p of resolved) {
      lines.push('10', Number(p.easting).toFixed(4), '20', Number(p.northing).toFixed(4));
    }
  }

  // Imported CAD entities
  for (const ent of cadEntities) {
    const layer = sanitizeDxfLayer(ent.layer || '0');
    if (ent.type === 'LINE') {
      lines.push(
        '0', 'LINE', '8', layer,
        '10', num(ent.x1).toFixed(4), '20', num(ent.y1).toFixed(4), '30', num(ent.z1).toFixed(4),
        '11', num(ent.x2).toFixed(4), '21', num(ent.y2).toFixed(4), '31', num(ent.z2).toFixed(4)
      );
    } else if (ent.type === 'POLYLINE' && (ent.vertices || []).length >= 2) {
      lines.push(
        '0', 'LWPOLYLINE', '8', layer,
        '90', String(ent.vertices.length),
        '70', ent.closed ? '1' : '0'
      );
      for (const v of ent.vertices) {
        lines.push('10', num(v.x).toFixed(4), '20', num(v.y).toFixed(4));
        if (Math.abs(num(v.bulge)) > 1e-6) {
          lines.push('42', num(v.bulge).toFixed(6));
        }
      }
    } else if (ent.type === 'CIRCLE') {
      lines.push(
        '0', 'CIRCLE', '8', layer,
        '10', num(ent.cx).toFixed(4), '20', num(ent.cy).toFixed(4), '30', num(ent.cz).toFixed(4),
        '40', num(ent.radius).toFixed(4)
      );
    } else if (ent.type === 'ARC') {
      lines.push(
        '0', 'ARC', '8', layer,
        '10', num(ent.cx).toFixed(4), '20', num(ent.cy).toFixed(4), '30', num(ent.cz).toFixed(4),
        '40', num(ent.radius).toFixed(4),
        '50', num(ent.startAngle).toFixed(4),
        '51', num(ent.endAngle).toFixed(4)
      );
    } else if (ent.type === 'TEXT') {
      lines.push(
        '0', 'TEXT', '8', layer,
        '10', num(ent.x).toFixed(4), '20', num(ent.y).toFixed(4), '30', num(ent.z).toFixed(4),
        '40', num(ent.height, 2.5).toFixed(3),
        '50', num(ent.rotation, 0).toFixed(3),
        '1', String(ent.text || '')
      );
    } else if (ent.type === '3DFACE' && (ent.vertices || []).length >= 3) {
      const v1 = ent.vertices[0];
      const v2 = ent.vertices[1];
      const v3 = ent.vertices[2];
      const v4 = ent.vertices[3] || v3;
      lines.push(
        '0', '3DFACE', '8', layer,
        '10', num(v1.x).toFixed(4), '20', num(v1.y).toFixed(4), '30', num(v1.z).toFixed(4),
        '11', num(v2.x).toFixed(4), '21', num(v2.y).toFixed(4), '31', num(v2.z).toFixed(4),
        '12', num(v3.x).toFixed(4), '22', num(v3.y).toFixed(4), '32', num(v3.z).toFixed(4),
        '13', num(v4.x).toFixed(4), '23', num(v4.y).toFixed(4), '33', num(v4.z).toFixed(4)
      );
    } else if (ent.type === 'INSERT') {
      lines.push(
        '0', 'INSERT', '8', layer,
        '2', String(ent.blockName || 'BLOCK'),
        '10', num(ent.x).toFixed(4), '20', num(ent.y).toFixed(4), '30', num(ent.z).toFixed(4)
      );
    }
  }

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n') + '\n';
}

// =========================================================
// Civil 3D LandXML (.xml) Parser & Serializer (DOM-free)
// =========================================================

function getXmlAttr(attrStr, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i');
  const m = re.exec(attrStr || '');
  return m ? m[1] : '';
}

function parseNEZCoordPair(text) {
  const parts = String(text || '').trim().split(/\s+/).map(Number);
  if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
    return null;
  }
  return {
    n: parts[0],
    e: parts[1],
    z: Number.isFinite(parts[2]) ? parts[2] : 0
  };
}

export function parseLandXml(text) {
  const src = String(text || '');
  const points = [];
  const cadEntities = [];
  const layerMap = new Map();
  const metadata = {
    format: 'Civil 3D LandXML',
    version: getXmlAttr(src.match(/<LandXML([^>]*)>/i)?.[1] || '', 'version') || '1.2',
    units: /<Imperial\b/i.test(src) ? 'Feet (Imperial)' : /<Metric\b/i.test(src) ? 'Meters (Metric)' : 'Unknown'
  };

  let autoPt = 1000;

  // 1. <CgPoint>
  const cgRe = /<CgPoint\b([^>]*)>([\s\S]*?)<\/CgPoint>/gi;
  let m;
  while ((m = cgRe.exec(src))) {
    const attrs = m[1];
    const body = m[2];
    const coord = parseNEZCoordPair(body);
    if (!coord) continue;
    const rawName = getXmlAttr(attrs, 'name');
    const code = getXmlAttr(attrs, 'code') || getXmlAttr(attrs, 'desc') || 'CGPT';
    const parsedNum = Number(rawName);
    const ptNum = Number.isFinite(parsedNum) && rawName !== '' ? Math.round(parsedNum) : autoPt++;
    if (ptNum >= autoPt) autoPt = ptNum + 1;
    const layer = inferLayerFromCode(code);
    ensureLayer(layerMap, layer);
    points.push({
      number: ptNum,
      northing: coord.n,
      easting: coord.e,
      elevation: coord.z,
      code,
      layer
    });
  }

  // 2. <PlanFeature>, <Alignment>, <Parcel> -> CoordGeom (<Line>, <IrregularLine>, <Curve>)
  const geomContainerRe = /<(PlanFeature|Alignment|Parcel)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  while ((m = geomContainerRe.exec(src))) {
    const tag = m[1];
    const attrs = m[2];
    const body = m[3];
    const name = getXmlAttr(attrs, 'name') || tag;
    const layer = tag === 'Alignment' ? 'Road' : tag === 'Parcel' ? 'Boundary' : 'Topo';
    const color = ensureLayer(layerMap, layer) ? layerMap.get(layer).color : '#4E3BC9';

    // <Line><Start>N E</Start><End>N E</End></Line>
    const lineRe = /<Line\b[^>]*>([\s\S]*?)<\/Line>/gi;
    let lm;
    while ((lm = lineRe.exec(body))) {
      const sText = lm[1].match(/<Start[^>]*>([\s\S]*?)<\/Start>/i)?.[1];
      const eText = lm[1].match(/<End[^>]*>([\s\S]*?)<\/End>/i)?.[1];
      const p1 = parseNEZCoordPair(sText);
      const p2 = parseNEZCoordPair(eText);
      if (p1 && p2) {
        cadEntities.push({
          type: 'LINE',
          x1: p1.e, y1: p1.n, z1: p1.z,
          x2: p2.e, y2: p2.n, z2: p2.z,
          layer, color, label: name
        });
      }
    }

    // <IrregularLine><PntList2D> or <PntList3D>
    const irrRe = /<IrregularLine\b[^>]*>([\s\S]*?)<\/IrregularLine>/gi;
    while ((lm = irrRe.exec(body))) {
      const p3 = lm[1].match(/<PntList3D[^>]*>([\s\S]*?)<\/PntList3D>/i)?.[1];
      const p2 = lm[1].match(/<PntList2D[^>]*>([\s\S]*?)<\/PntList2D>/i)?.[1];
      const vals = String(p3 || p2 || '').trim().split(/\s+/).map(Number).filter(Number.isFinite);
      const stride = p3 ? 3 : 2;
      const verts = [];
      for (let k = 0; k + stride - 1 < vals.length; k += stride) {
        verts.push({ x: vals[k + 1], y: vals[k], z: stride === 3 ? vals[k + 2] : 0 });
      }
      if (verts.length >= 2) {
        cadEntities.push({ type: 'POLYLINE', closed: false, vertices: verts, layer, color, label: name });
      }
    }

    // <Curve><Start>N E</Start><Center>N E</Center><End>N E</End></Curve>
    const curveRe = /<Curve\b([^>]*)>([\s\S]*?)<\/Curve>/gi;
    while ((lm = curveRe.exec(body))) {
      const rot = getXmlAttr(lm[1], 'rot').toLowerCase();
      const sText = lm[2].match(/<Start[^>]*>([\s\S]*?)<\/Start>/i)?.[1];
      const cText = lm[2].match(/<Center[^>]*>([\s\S]*?)<\/Center>/i)?.[1];
      const eText = lm[2].match(/<End[^>]*>([\s\S]*?)<\/End>/i)?.[1];
      const ps = parseNEZCoordPair(sText);
      const pc = parseNEZCoordPair(cText);
      const pe = parseNEZCoordPair(eText);
      if (ps && pc && pe) {
        const radius = Math.hypot(ps.e - pc.e, ps.n - pc.n);
        const startAng = (Math.atan2(ps.n - pc.n, ps.e - pc.e) * 180) / Math.PI;
        const endAng = (Math.atan2(pe.n - pc.n, pe.e - pc.e) * 180) / Math.PI;
        cadEntities.push({
          type: 'ARC',
          cx: pc.e, cy: pc.n, cz: pc.z,
          radius,
          startAngle: rot === 'cw' ? endAng : startAng,
          endAngle: rot === 'cw' ? startAng : endAng,
          layer, color, label: name
        });
      }
    }
  }

  // 3. <Surface> TIN Triangles
  const surfRe = /<Surface\b([^>]*)>([\s\S]*?)<\/Surface>/gi;
  while ((m = surfRe.exec(src))) {
    const surfName = getXmlAttr(m[1], 'name') || 'Surface';
    const body = m[2];
    const pntMap = new Map();
    const pRe = /<P\b([^>]*)>([\s\S]*?)<\/P>/gi;
    let pm;
    while ((pm = pRe.exec(body))) {
      const id = getXmlAttr(pm[1], 'id');
      const coord = parseNEZCoordPair(pm[2]);
      if (id && coord) pntMap.set(id, coord);
    }

    if (pntMap.size > 0) {
      const layer = ensureLayer(layerMap, 'TIN Surface', '#16A34A');
      const color = layerMap.get(layer).color;
      const fRe = /<F\b[^>]*>([\s\S]*?)<\/F>/gi;
      let fm;
      while ((fm = fRe.exec(body))) {
        const ids = fm[1].trim().split(/\s+/);
        if (ids.length >= 3) {
          const verts = ids
            .slice(0, 3)
            .map((id) => pntMap.get(id))
            .filter(Boolean)
            .map((c) => ({ x: c.e, y: c.n, z: c.z }));
          if (verts.length === 3) {
            cadEntities.push({ type: '3DFACE', vertices: verts, layer, color, label: surfName });
          }
        }
      }
    }
  }

  return {
    kind: 'cad',
    points,
    linework: [],
    cadEntities,
    cadLayers: Array.from(layerMap.values()),
    metadata,
    errors: points.length === 0 && cadEntities.length === 0
      ? ['No CgPoints, PlanFeatures, Alignments, or Surface faces found in LandXML']
      : []
  };
}

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function serializeLandXml(project) {
  const points = Array.isArray(project?.points) ? project.points : [];
  const linework = Array.isArray(project?.linework) ? project.linework : [];
  const cadEntities = Array.isArray(project?.cadEntities) ? project.cadEntities : [];
  const byNum = new Map(points.map((p) => [Number(p.number), p]));

  const cgPointsXml = points
    .map(
      (p) =>
        `    <CgPoint name="${escapeXml(p.number)}" code="${escapeXml(p.code || 'PT')}">${Number(p.northing).toFixed(4)} ${Number(p.easting).toFixed(4)} ${Number(p.elevation || 0).toFixed(4)}</CgPoint>`
    )
    .join('\n');

  const planFeaturesXml = linework
    .map((lw) => {
      const resolved = (lw.pointNumbers || []).map((n) => byNum.get(Number(n))).filter(Boolean);
      if (resolved.length < 2) return '';
      const ptsList = resolved.slice();
      if (lw.closed && resolved.length >= 3) ptsList.push(resolved[0]);
      const pntListStr = ptsList
        .map((p) => `${Number(p.northing).toFixed(4)} ${Number(p.easting).toFixed(4)} ${Number(p.elevation || 0).toFixed(4)}`)
        .join(' ');
      return `    <PlanFeature name="${escapeXml(lw.name)}" desc="${escapeXml(lw.layer)}">\n      <CoordGeom>\n        <IrregularLine>\n          <PntList3D>${pntListStr}</PntList3D>\n        </IrregularLine>\n      </CoordGeom>\n    </PlanFeature>`;
    })
    .filter(Boolean)
    .join('\n');

  const faces = cadEntities.filter((e) => e.type === '3DFACE' && (e.vertices || []).length >= 3);
  let surfacesXml = '';
  if (faces.length > 0) {
    const pntKeyMap = new Map();
    const pntLines = [];
    const faceLines = [];
    const getPntId = (v) => {
      const key = `${num(v.y).toFixed(3)},${num(v.x).toFixed(3)},${num(v.z).toFixed(3)}`;
      if (pntKeyMap.has(key)) return pntKeyMap.get(key);
      const id = pntLines.length + 1;
      pntKeyMap.set(key, id);
      pntLines.push(`          <P id="${id}">${num(v.y).toFixed(4)} ${num(v.x).toFixed(4)} ${num(v.z).toFixed(4)}</P>`);
      return id;
    };
    for (const f of faces) {
      const ids = f.vertices.slice(0, 3).map(getPntId);
      faceLines.push(`          <F>${ids.join(' ')}</F>`);
    }
    surfacesXml = `  <Surfaces>\n    <Surface name="${escapeXml(project?.name || 'TIN Surface')}">\n      <Definition surfType="TIN">\n        <Pnts>\n${pntLines.join('\n')}\n        </Pnts>\n        <Faces>\n${faceLines.join('\n')}\n        </Faces>\n      </Definition>\n    </Surface>\n  </Surfaces>\n`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2" date="${new Date().toISOString().slice(0, 10)}">
  <Units>
    <Imperial areaUnit="squareFoot" linearUnit="USSurveyFoot" volumeUnit="cubicYard" temperatureUnit="fahrenheit" pressureUnit="inHG" />
  </Units>
  <Project name="${escapeXml(project?.name || 'FieldOps Project')}" desc="${escapeXml(project?.jobNumber || '')}" />
  <CgPoints>
${cgPointsXml}
  </CgPoints>
  <PlanFeatures>
${planFeaturesXml}
  </PlanFeatures>
${surfacesXml}</LandXML>
`;
}

// =========================================================
// Civil 3D Field Book (.fbk) Parser & Serializer
// =========================================================

export function parseFbk(text) {
  const lines = String(text || '').split(/\r?\n/);
  const points = [];
  const linework = [];
  const layerMap = new Map();
  const byNum = new Map();
  const metadata = { format: 'Civil 3D Field Book (.fbk)', version: 'FBK', units: 'Feet' };
  const errors = [];

  let currentFig = null;

  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (!line || line.startsWith('!') || line.startsWith(';') || line.startsWith('//')) return;

    const unitMatch = line.match(/^UNIT\s+(FOOT|FEET|METER|METERS)/i);
    if (unitMatch) {
      metadata.units = /METER/i.test(unitMatch[1]) ? 'Meters' : 'Feet';
      return;
    }

    // NEZ pt N E Z "desc"  or  NE pt N E "desc"
    const nezMatch = line.match(/^(NEZ|NE)\s+(\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)(?:\s+([+-]?\d*\.?\d+))?(?:\s+"([^"]*)"|\s+(.+))?$/i);
    if (nezMatch) {
      const kind = nezMatch[1].toUpperCase();
      const ptNum = Number(nezMatch[2]);
      const n = Number(nezMatch[3]);
      const e = Number(nezMatch[4]);
      const z = kind === 'NEZ' && nezMatch[5] !== undefined ? Number(nezMatch[5]) : 0;
      const code = (nezMatch[6] || nezMatch[7] || (kind === 'NE' ? nezMatch[5] : '') || 'FBK').trim();
      const layer = inferLayerFromCode(code);
      ensureLayer(layerMap, layer);
      const pt = { number: ptNum, northing: n, easting: e, elevation: Number.isFinite(z) ? z : 0, code, layer };
      points.push(pt);
      byNum.set(ptNum, pt);
      return;
    }

    // BEG figName  /  CONT pt  /  END
    const begMatch = line.match(/^BEG\s+(.+)$/i);
    if (begMatch) {
      if (currentFig && currentFig.pointNumbers.length >= 2) linework.push(currentFig);
      currentFig = {
        name: begMatch[1].trim(),
        layer: inferLayerFromCode(begMatch[1]),
        closed: false,
        pointNumbers: []
      };
      return;
    }

    const contMatch = line.match(/^(?:CONT|C)\s+(\d+)/i);
    if (contMatch && currentFig) {
      currentFig.pointNumbers.push(Number(contMatch[1]));
      return;
    }

    if (/^CLOSE\b/i.test(line) && currentFig) {
      currentFig.closed = true;
      if (currentFig.pointNumbers.length >= 2) linework.push(currentFig);
      currentFig = null;
      return;
    }

    if (/^END\b/i.test(line) && currentFig) {
      if (currentFig.pointNumbers.length >= 2) linework.push(currentFig);
      currentFig = null;
    }
  });

  if (currentFig && currentFig.pointNumbers.length >= 2) {
    linework.push(currentFig);
  }

  if (points.length === 0 && linework.length === 0) {
    errors.push('No NE/NEZ point records found in Field Book file');
  }

  return {
    kind: 'cad',
    points,
    linework,
    cadEntities: [],
    cadLayers: Array.from(layerMap.values()),
    metadata,
    errors
  };
}

export function serializeFbk(project) {
  const points = Array.isArray(project?.points) ? project.points : [];
  const linework = Array.isArray(project?.linework) ? project.linework : [];
  const out = [
    `! Civil 3D Field Book exported by FieldOps Dashboard`,
    `! Project: ${project?.name || 'Untitled'} (${project?.jobNumber || ''})`,
    'UNIT FOOT US',
    ''
  ];

  for (const p of points.slice().sort((a, b) => a.number - b.number)) {
    const desc = String(p.code || 'PT').replace(/"/g, "'");
    out.push(
      `NEZ ${p.number} ${Number(p.northing).toFixed(4)} ${Number(p.easting).toFixed(4)} ${Number(p.elevation || 0).toFixed(4)} "${desc}"`
    );
  }

  if (linework.length > 0) {
    out.push('');
    for (const lw of linework) {
      const figName = String(lw.name || 'FIG').replace(/\s+/g, '_');
      out.push(`BEG ${figName}`);
      for (const n of lw.pointNumbers || []) {
        out.push(`CONT ${n}`);
      }
      out.push(lw.closed ? 'CLOSE' : 'END');
    }
  }

  return out.join('\n') + '\n';
}

// =========================================================
// AutoCAD Script (.scr) Parser & Serializer
// =========================================================

function parseScrCoord(token) {
  if (!token) return null;
  const parts = token.split(',').map(Number);
  if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return null;
  return { x: parts[0], y: parts[1], z: Number.isFinite(parts[2]) ? parts[2] : 0 };
}

export function parseAutoCadScript(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const points = [];
  const cadEntities = [];
  const layerMap = new Map();
  let activeLayer = '0';
  let autoPt = 1000;
  let i = 0;

  ensureLayer(layerMap, '0');

  while (i < lines.length) {
    const cmd = lines[i].toUpperCase().replace(/^_/, '');
    if (cmd === '-LAYER' || cmd === 'LAYER') {
      const next = lines[i + 1]?.toUpperCase();
      if ((next === 'M' || next === 'MAKE' || next === 'S' || next === 'SET') && lines[i + 2]) {
        activeLayer = ensureLayer(layerMap, lines[i + 2]);
        i += 3;
        continue;
      }
      i++;
      continue;
    }

    if (cmd === 'POINT') {
      const c = parseScrCoord(lines[i + 1]);
      if (c) {
        points.push({
          number: autoPt++,
          easting: c.x,
          northing: c.y,
          elevation: c.z,
          code: activeLayer !== '0' ? activeLayer : 'SCR_PT',
          layer: activeLayer
        });
        i += 2;
        continue;
      }
    }

    if (cmd === 'LINE') {
      const verts = [];
      let j = i + 1;
      while (j < lines.length) {
        const c = parseScrCoord(lines[j]);
        if (!c) break;
        verts.push(c);
        j++;
      }
      for (let k = 0; k + 1 < verts.length; k++) {
        cadEntities.push({
          type: 'LINE',
          x1: verts[k].x, y1: verts[k].y, z1: verts[k].z,
          x2: verts[k + 1].x, y2: verts[k + 1].y, z2: verts[k + 1].z,
          layer: activeLayer,
          color: layerMap.get(activeLayer)?.color || '#4E3BC9'
        });
      }
      i = j;
      continue;
    }

    if (cmd === 'PLINE') {
      const verts = [];
      let closed = false;
      let j = i + 1;
      while (j < lines.length) {
        if (lines[j].toUpperCase() === 'C' || lines[j].toUpperCase() === 'CLOSE') {
          closed = true;
          j++;
          break;
        }
        const c = parseScrCoord(lines[j]);
        if (!c) break;
        verts.push(c);
        j++;
      }
      if (verts.length >= 2) {
        cadEntities.push({
          type: 'POLYLINE',
          closed,
          vertices: verts,
          layer: activeLayer,
          color: layerMap.get(activeLayer)?.color || '#4E3BC9'
        });
      }
      i = j;
      continue;
    }

    if (cmd === 'CIRCLE') {
      const c = parseScrCoord(lines[i + 1]);
      const r = Number(lines[i + 2]);
      if (c && Number.isFinite(r)) {
        cadEntities.push({
          type: 'CIRCLE',
          cx: c.x, cy: c.y, cz: c.z, radius: r,
          layer: activeLayer,
          color: layerMap.get(activeLayer)?.color || '#4E3BC9'
        });
        i += 3;
        continue;
      }
    }

    i++;
  }

  return {
    kind: 'cad',
    points,
    linework: [],
    cadEntities,
    cadLayers: Array.from(layerMap.values()),
    metadata: { format: 'AutoCAD Script (.scr)', version: 'SCR', units: 'Drawing Units' },
    errors: points.length === 0 && cadEntities.length === 0
      ? ['No POINT, LINE, PLINE, or CIRCLE commands found in script']
      : []
  };
}

export function serializeAutoCadScript(project) {
  const points = Array.isArray(project?.points) ? project.points : [];
  const linework = Array.isArray(project?.linework) ? project.linework : [];
  const byNum = new Map(points.map((p) => [Number(p.number), p]));
  const out = [`; AutoCAD Script exported by FieldOps Dashboard (${project?.name || 'Project'})`];

  const byLayer = new Map();
  for (const p of points) {
    const l = sanitizeDxfLayer(p.layer || 'POINTS');
    if (!byLayer.has(l)) byLayer.set(l, []);
    byLayer.get(l).push(p);
  }
  for (const [layer, pts] of byLayer.entries()) {
    out.push('-LAYER', 'M', layer, '');
    for (const p of pts) {
      out.push('POINT', `${Number(p.easting).toFixed(4)},${Number(p.northing).toFixed(4)},${Number(p.elevation || 0).toFixed(4)}`);
    }
  }

  for (const lw of linework) {
    const resolved = (lw.pointNumbers || []).map((n) => byNum.get(Number(n))).filter(Boolean);
    if (resolved.length < 2) continue;
    const layer = sanitizeDxfLayer(lw.layer || 'LINEWORK');
    out.push('-LAYER', 'M', layer, '');
    out.push('PLINE');
    for (const p of resolved) {
      out.push(`${Number(p.easting).toFixed(4)},${Number(p.northing).toFixed(4)}`);
    }
    out.push(lw.closed ? 'C' : '');
  }

  out.push('ZOOM', 'E');
  return out.join('\n') + '\n';
}

// =========================================================
// Flexible Delimited Survey Point Files (.txt, .csv, .pts, .xyz, .asc, .nez)
// =========================================================

function splitDelimitedLine(line, sep) {
  if (sep === 'whitespace') {
    return line.trim().split(/\s+/);
  }
  const result = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function detectDelimiter(lines) {
  const sample = lines.find((l) => l.trim() && !/^[#!;/]/.test(l.trim())) || '';
  if (sample.includes('\t')) return '\t';
  if (sample.includes(',')) return ',';
  if (sample.includes(';')) return ';';
  return 'whitespace';
}

export function parseDelimitedPoints(text, format = 'auto') {
  const rawLines = String(text || '').split(/\r?\n/);
  const sep = detectDelimiter(rawLines);
  const points = [];
  const errors = [];
  let detectedFormat = format;
  let autoPt = 1000;

  rawLines.forEach((rawLine, idx) => {
    const lineNum = idx + 1;
    const trimmed = rawLine.trim();
    if (!trimmed || /^[#!;/]/.test(trimmed)) return;

    const cols = splitDelimitedLine(trimmed, sep);
    if (cols.length < 2) {
      errors.push(`Line ${lineNum}: expected at least 2 numeric columns`);
      return;
    }

    // Check header row
    const c0 = Number(cols[0]);
    const c1 = Number(cols[1]);
    if (idx === 0 && (Number.isNaN(c0) || Number.isNaN(c1))) {
      const hdr = trimmed.toLowerCase();
      if (format === 'auto') {
        if (hdr.includes('east') && hdr.includes('north') && hdr.indexOf('east') < hdr.indexOf('north')) {
          detectedFormat = hdr.includes('pt') || hdr.includes('point') ? 'penzd' : 'enz';
        } else if (hdr.includes('pt') || hdr.includes('point')) {
          detectedFormat = 'pnezd';
        } else {
          detectedFormat = 'nez';
        }
      }
      return;
    }

    // Auto-pick format when no header row is present
    let fmt = detectedFormat;
    if (fmt === 'auto') {
      if (cols.length >= 4 && Number.isFinite(Number(cols[0])) && Number.isFinite(Number(cols[1])) && Number.isFinite(Number(cols[2]))) {
        fmt = 'pnezd';
      } else {
        fmt = 'nez';
      }
    }

    let number = autoPt;
    let northing = 0;
    let easting = 0;
    let elevation = 0;
    let code = 'SHOT';
    let layer = '';

    if (fmt === 'pnezd' || fmt === 'penzd') {
      if (cols.length < 3) {
        errors.push(`Line ${lineNum}: expected Pt,N,E[,Z,Desc]`);
        return;
      }
      number = Math.round(Number(cols[0]));
      northing = Number(fmt === 'pnezd' ? cols[1] : cols[2]);
      easting = Number(fmt === 'pnezd' ? cols[2] : cols[1]);
      elevation = cols[3] !== undefined && cols[3] !== '' && Number.isFinite(Number(cols[3])) ? Number(cols[3]) : 0;
      const descIdx = cols[3] !== undefined && Number.isFinite(Number(cols[3])) ? 4 : 3;
      code = (cols[descIdx] || 'SHOT').trim();
      layer = (cols[descIdx + 1] || '').trim();
      if (number >= autoPt) autoPt = number + 1;
    } else {
      // nez or enz (no point number column)
      number = autoPt++;
      northing = Number(fmt === 'nez' ? cols[0] : cols[1]);
      easting = Number(fmt === 'nez' ? cols[1] : cols[0]);
      elevation = cols[2] !== undefined && cols[2] !== '' && Number.isFinite(Number(cols[2])) ? Number(cols[2]) : 0;
      const descIdx = cols[2] !== undefined && Number.isFinite(Number(cols[2])) ? 3 : 2;
      code = (cols[descIdx] || 'SHOT').trim();
      layer = (cols[descIdx + 1] || '').trim();
    }

    if (!Number.isFinite(number) || !Number.isFinite(northing) || !Number.isFinite(easting)) {
      errors.push(`Line ${lineNum}: invalid numeric coordinates`);
      return;
    }

    points.push({
      number,
      northing,
      easting,
      elevation,
      code: code || 'SHOT',
      layer: layer || inferLayerFromCode(code)
    });
  });

  return {
    kind: 'points',
    points,
    linework: [],
    cadEntities: [],
    cadLayers: [],
    metadata: {
      format: `Survey Point File (${detectedFormat.toUpperCase()})`,
      version: sep === '\t' ? 'Tab-delimited' : sep === ',' ? 'CSV' : sep === ';' ? 'Semicolon' : 'Whitespace',
      units: 'Drawing Units'
    },
    errors
  };
}

export function serializeTxtPoints(points, { delimiter = ',', order = 'pnezd', includeHeader = true } = {}) {
  const isPen = order === 'penzd';
  const hdr = isPen
    ? ['Point', 'Easting', 'Northing', 'Elevation', 'Description', 'Layer']
    : ['Point', 'Northing', 'Easting', 'Elevation', 'Description', 'Layer'];
  const rows = (points || [])
    .slice()
    .sort((a, b) => Number(a.number) - Number(b.number))
    .map((p) => {
      const n = Number(p.northing).toFixed(3);
      const e = Number(p.easting).toFixed(3);
      const z = Number(p.elevation || 0).toFixed(3);
      const desc = String(p.code || '').trim();
      const layer = String(p.layer || 'Topo').trim();
      const cols = isPen
        ? [p.number, e, n, z, desc, layer]
        : [p.number, n, e, z, desc, layer];
      return delimiter === ','
        ? cols.map((c) => (/[",\r\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(',')
        : cols.join(delimiter);
    });
  return includeHeader ? [hdr.join(delimiter), ...rows].join('\n') : rows.join('\n');
}

// =========================================================
// Binary .DWG Inspector & LibreDWG Database Normalizer
// =========================================================

function bytesToBase64(uint8) {
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < uint8.length; i += chunkSize) {
    bin += String.fromCharCode(...uint8.subarray(i, i + chunkSize));
  }
  if (typeof globalThis.btoa === 'function') {
    return globalThis.btoa(bin);
  }
  if (typeof globalThis.Buffer !== 'undefined') {
    return globalThis.Buffer.from(uint8).toString('base64');
  }
  return '';
}

function readUint32LE(bytes, offset) {
  return (
    (bytes[offset]) |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  ) >>> 0;
}

/**
 * Extracts an embedded BMP thumbnail (if present) from a binary .DWG file.
 */
function extractEmbeddedBmp(bytes) {
  const maxScan = Math.min(bytes.length - 54, 1024 * 1024);
  for (let i = 0; i < maxScan; i++) {
    if (bytes[i] === 0x42 && bytes[i + 1] === 0x4d) { // 'BM'
      const fileSize = readUint32LE(bytes, i + 2);
      const pixelOffset = readUint32LE(bytes, i + 10);
      const dibSize = readUint32LE(bytes, i + 14);
      if (
        dibSize >= 40 &&
        pixelOffset >= 54 &&
        fileSize >= 100 &&
        fileSize <= 512 * 1024 &&
        i + fileSize <= bytes.length
      ) {
        const b64 = bytesToBase64(bytes.subarray(i, i + fileSize));
        if (b64) return `data:image/bmp;base64,${b64}`;
      }
    }
  }
  return null;
}

export function inspectDwgBinary(uint8Input) {
  const bytes = uint8Input instanceof Uint8Array ? uint8Input : new Uint8Array(uint8Input || 0);
  if (bytes.length < 6) {
    return {
      isValidDwg: false,
      versionCode: '',
      versionName: 'Invalid / too small',
      fileSize: bytes.length,
      thumbnailDataUrl: null
    };
  }
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
  const isValidDwg = /^AC10\d{2}$/.test(magic);
  const thumbnailDataUrl = isValidDwg ? extractEmbeddedBmp(bytes) : null;

  return {
    isValidDwg,
    versionCode: magic,
    versionName: DWG_VERSIONS[magic] || (isValidDwg ? `AutoCAD DWG (${magic})` : 'Unknown binary format'),
    fileSize: bytes.length,
    thumbnailDataUrl
  };
}

/**
 * Normalizes a converted `@mlightcad/libredwg-web` DwgDatabase into FieldOps entities.
 */
export function convertLibreDwgDatabase(db, filename = 'drawing.dwg') {
  const layerMap = new Map();
  const resolveColor = makeEntityColorResolver(layerMap);
  const points = [];
  const cadEntities = [];
  let autoPt = 1000;

  const layersArr = Array.isArray(db?.tables?.layer)
    ? db.tables.layer
    : Array.isArray(db?.tables?.LAYER?.entries)
      ? db.tables.LAYER.entries
      : [];

  for (const l of layersArr) {
    const name = l?.name;
    if (!name) continue;
    const aci = typeof l.colorIndex === 'number' ? l.colorIndex : typeof l.color === 'number' ? l.color : 7;
    layerMap.set(name, {
      name,
      color: aciToHex(Math.abs(aci)),
      visible: !l.isOff && !l.isFrozen && aci >= 0
    });
  }

  const entities = Array.isArray(db?.entities) ? db.entities : [];
  for (const e of entities) {
    if (!e || !e.type) continue;
    const type = String(e.type).toUpperCase();
    const layer = ensureLayer(layerMap, e.layer || '0');
    const color = resolveColor(layer, typeof e.colorIndex === 'number' ? e.colorIndex : e.color);

    if (type === 'POINT') {
      const pt = e.position || e.point || e;
      points.push({
        number: autoPt++,
        easting: num(pt.x),
        northing: num(pt.y),
        elevation: num(pt.z),
        code: layer !== '0' ? layer : 'DWG_PT',
        layer
      });
    } else if (type === 'LINE') {
      const s = e.startPoint || e.start || (e.vertices && e.vertices[0]) || {};
      const en = e.endPoint || e.end || (e.vertices && e.vertices[1]) || {};
      cadEntities.push({
        type: 'LINE',
        x1: num(s.x), y1: num(s.y), z1: num(s.z),
        x2: num(en.x), y2: num(en.y), z2: num(en.z),
        layer, color
      });
    } else if (type === 'LWPOLYLINE' || type === 'POLYLINE' || type === 'POLYLINE2D' || type === 'POLYLINE3D') {
      const verts = (e.vertices || []).map((v) => ({
        x: num(v.x ?? v.point?.x),
        y: num(v.y ?? v.point?.y),
        z: num(v.z ?? v.point?.z ?? e.elevation),
        bulge: num(v.bulge, 0)
      }));
      if (verts.length >= 2) {
        const closed = Boolean(e.closed || e.isClosed || ((Number(e.flag) || 0) & 1) === 1);
        cadEntities.push({ type: 'POLYLINE', closed, vertices: verts, layer, color });
      }
    } else if (type === 'CIRCLE') {
      const c = e.center || e;
      cadEntities.push({
        type: 'CIRCLE',
        cx: num(c.x), cy: num(c.y), cz: num(c.z),
        radius: num(e.radius),
        layer, color
      });
    } else if (type === 'ARC') {
      const c = e.center || e;
      // LibreDWG returns angles in radians on some builds and degrees on others
      const rawStart = num(e.startAngle);
      const rawEnd = num(e.endAngle);
      const looksRadians = Math.abs(rawStart) <= Math.PI * 2.05 && Math.abs(rawEnd) <= Math.PI * 2.05 && (e.angleUnits === 'rad' || (rawStart % 1 !== 0 || rawEnd % 1 !== 0));
      cadEntities.push({
        type: 'ARC',
        cx: num(c.x), cy: num(c.y), cz: num(c.z),
        radius: num(e.radius),
        startAngle: looksRadians ? (rawStart * 180) / Math.PI : rawStart,
        endAngle: looksRadians ? (rawEnd * 180) / Math.PI : rawEnd,
        layer, color
      });
    } else if (type === 'ELLIPSE') {
      const c = e.center || {};
      const maj = e.majorAxisEndPoint || { x: 1, y: 0 };
      const sampled = sampleEllipsePoints({
        cx: num(c.x), cy: num(c.y), cz: num(c.z),
        mx: num(maj.x, 1), my: num(maj.y, 0),
        ratio: num(e.axisRatio, 0.5),
        startParam: num(e.startAngle, 0),
        endParam: num(e.endAngle, Math.PI * 2)
      });
      cadEntities.push({ type: 'POLYLINE', closed: true, vertices: sampled, layer, color });
    } else if (type === 'TEXT' || type === 'MTEXT') {
      const pos = e.startPoint || e.position || e.insertionPoint || {};
      const txt = stripMtextFormatting(e.text || e.contents || '');
      if (txt) {
        cadEntities.push({
          type: 'TEXT',
          x: num(pos.x), y: num(pos.y), z: num(pos.z),
          text: txt,
          height: num(e.textHeight ?? e.height, 2.5),
          rotation: num(e.rotation, 0),
          layer, color
        });
      }
    } else if (type === '3DFACE') {
      const rawVerts = [e.corner1, e.corner2, e.corner3, e.corner4].filter(Boolean);
      if (rawVerts.length >= 3) {
        cadEntities.push({
          type: '3DFACE',
          vertices: rawVerts.map((v) => ({ x: num(v.x), y: num(v.y), z: num(v.z) })),
          layer, color
        });
      }
    } else if (type === 'INSERT') {
      const pos = e.insertionPoint || e.position || {};
      cadEntities.push({
        type: 'INSERT',
        x: num(pos.x), y: num(pos.y), z: num(pos.z),
        blockName: e.name || e.blockName || 'BLOCK',
        layer, color
      });
    }
  }

  return {
    kind: 'cad',
    points,
    linework: [],
    cadEntities,
    cadLayers: Array.from(layerMap.values()),
    metadata: {
      format: 'AutoCAD DWG',
      version: db?.header?.$ACADVER || 'DWG',
      units: INSUNITS_MAP[Number(db?.header?.$INSUNITS)] || 'Drawing Units',
      filename
    },
    errors: []
  };
}

// =========================================================
// Unified Dispatcher & Built-in Samples
// =========================================================

export function parseCadOrSurveyFile({ name = '', text = '', bytes = null, pointFormat = 'auto' }) {
  const lower = String(name || '').toLowerCase();
  const trimmed = String(text || '').trim();

  if (lower.endsWith('.dxf') || (/\bSECTION\b[\s\S]{0,60}\bHEADER\b|\bENTITIES\b/i.test(trimmed) && /\n0\r?\n/.test(trimmed))) {
    return parseDxf(text);
  }
  if (lower.endsWith('.xml') || /<LandXML\b/i.test(trimmed)) {
    return parseLandXml(text);
  }
  if (lower.endsWith('.mxl') || /<MagnetCodeLibrary\b|<CodeList\b/i.test(trimmed)) {
    const lib = parseMagnetCodeLibraryMxl(text);
    return {
      kind: 'code-library',
      points: [],
      linework: [],
      cadEntities: [],
      cadLayers: [],
      codes: lib.codes,
      metadata: {
        format: 'Topcon MAGNET Code Library (.mxl)',
        version: `${lib.codes.length} codes`,
        units: ''
      },
      errors: lib.errors
    };
  }
  if (lower.endsWith('.rw5') || lower.endsWith('.raw') || lower.endsWith('.tds') || /^(?:JB|MO|SP|PT),/m.test(trimmed)) {
    return parseMagnetRawRw5(text);
  }
  if (lower.endsWith('.fbk') || /^\s*(?:!.*\n)*\s*(?:UNIT\b|NEZ\b|BEG\b)/im.test(trimmed)) {
    return parseFbk(text);
  }
  if (lower.endsWith('.scr')) {
    return parseAutoCadScript(text);
  }
  if (lower.endsWith('.dwg') && bytes) {
    const info = inspectDwgBinary(bytes);
    return {
      kind: 'cad',
      points: [],
      linework: [],
      cadEntities: [],
      cadLayers: [],
      thumbnailDataUrl: info.thumbnailDataUrl,
      metadata: {
        format: 'AutoCAD DWG',
        version: `${info.versionCode} (${info.versionName})`,
        units: 'Drawing Units'
      },
      errors: ['Full binary DWG vector decoding requires the browser LibreDWG WASM bridge']
    };
  }
  const parsedPts = parseDelimitedPoints(text, pointFormat);
  if (parsedPts.points?.length > 0 && (!parsedPts.linework || parsedPts.linework.length === 0)) {
    const autoLines = extractF2fLineworkFromPoints(parsedPts.points);
    if (autoLines.length > 0) {
      return { ...parsedPts, linework: autoLines };
    }
  }
  return parsedPts;
}

export const SAMPLE_CSV = `Point,Northing,Easting,Elevation,Description,Layer
120,5095.000,5260.000,415.200,FH HYDRANT,Utility
121,5140.500,5264.200,416.800,UP POLE #44,Utility
122,5210.000,5162.500,419.100,OAK TREE 24IN,Topo
123,5122.400,5018.000,414.400,FENCE POST,Boundary`;

export const SAMPLE_DXF = `0
SECTION
2
HEADER
9
$ACADVER
1
AC1015
9
$INSUNITS
70
2
0
ENDSEC
0
SECTION
2
TABLES
0
TABLE
2
LAYER
70
4
0
LAYER
2
PROPOSED_BLDG
70
0
62
1
0
LAYER
2
UTILITY_MAIN
70
0
62
4
0
LAYER
2
SETBACK
70
0
62
30
0
LAYER
2
ANNOTATION
70
0
62
5
0
ENDTAB
0
ENDSEC
0
SECTION
2
ENTITIES
0
LWPOLYLINE
8
PROPOSED_BLDG
90
4
70
1
10
5072
20
5082
10
5162
20
5082
10
5162
20
5145
10
5072
20
5145
0
CIRCLE
8
UTILITY_MAIN
10
5190
20
5118
30
414
40
12
0
LWPOLYLINE
8
SETBACK
90
3
70
0
10
5055
20
5065
42
0.25
10
5182
20
5065
10
5182
20
5162
0
TEXT
8
ANNOTATION
10
5084
20
5112
30
415
40
5
1
PROPOSED PAD (FF 416.0)
0
ENDSEC
0
EOF`;

export const SAMPLE_LANDXML = `<?xml version="1.0" encoding="UTF-8"?>
<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">
  <Units><Imperial areaUnit="squareFoot" linearUnit="USSurveyFoot" /></Units>
  <CgPoints>
    <CgPoint name="130" code="GS TOP">5150.00 5080.00 419.50</CgPoint>
    <CgPoint name="131" code="GS MID">5150.00 5150.00 417.20</CgPoint>
    <CgPoint name="132" code="GS TOE">5105.00 5115.00 413.40</CgPoint>
  </CgPoints>
  <PlanFeatures>
    <PlanFeature name="Drainage Swale">
      <CoordGeom>
        <Line>
          <Start>5155.00 5075.00</Start>
          <End>5095.00 5165.00</End>
        </Line>
      </CoordGeom>
    </PlanFeature>
  </PlanFeatures>
  <Surfaces>
    <Surface name="Existing Ground">
      <Definition surfType="TIN">
        <Pnts>
          <P id="1">5150.00 5080.00 419.50</P>
          <P id="2">5150.00 5150.00 417.20</P>
          <P id="3">5105.00 5115.00 413.40</P>
          <P id="4">5110.00 5175.00 412.80</P>
        </Pnts>
        <Faces>
          <F>1 2 3</F>
          <F>2 4 3</F>
        </Faces>
      </Definition>
    </Surface>
  </Surfaces>
</LandXML>`;
