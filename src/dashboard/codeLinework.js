/**
 * Point code separation, isolation, and code-driven linework builder utilities.
 * Pure ESM with zero DOM dependencies so it can be shared across views and unit-tested.
 */

import {
  computeDistance2D,
  computePolygonArea,
  computePolylineLength,
  serializeCsvPoints
} from './geo.js';
import { DEFAULT_CODE_LIBRARY, resolveCodeEntry } from './integrations.js';

export const CODE_GROUP_MODES = [
  { id: 'string', label: 'Code + String (EOP1, EOP2)' },
  { id: 'base', label: 'Base Code (EOP)' },
  { id: 'exact', label: 'Exact Description' }
];

export const LINEWORK_ORDER_MODES = [
  { id: 'point-number', label: 'Point # Ascending (Field Order)' },
  { id: 'point-number-desc', label: 'Point # Descending (Reverse)' },
  { id: 'nearest-neighbor', label: 'Nearest Neighbor (Spatial Path)' },
  { id: 'manual', label: 'Manual Pick Order' }
];

const F2F_PREFIX_TOKENS = new Set([
  'B', 'BEG', 'BEGIN', 'START', 'ST',
  'E', 'END',
  'CLS', 'CLOSE', 'CL',
  'PC', 'PT', 'OC'
]);

const CODE_COLOR_PALETTE = [
  '#4E3BC9', // Indigo
  '#EA580C', // Orange
  '#0891B2', // Cyan
  '#16A34A', // Green
  '#DC2626', // Red
  '#7C3AED', // Violet
  '#D97706', // Amber
  '#2563EB', // Blue
  '#DB2777', // Pink
  '#0D9488', // Teal
  '#65A30D', // Lime
  '#9333EA'  // Purple
];

const KNOWN_CODE_COLORS = new Map(DEFAULT_CODE_LIBRARY.map((c) => [c.code.toUpperCase(), c.color]));

/**
 * Deterministic distinct color for any survey feature code.
 */
export function getCodeColor(codeKey = '') {
  const clean = String(codeKey || '').trim().toUpperCase();
  if (!clean || clean === 'UNCODED') return '#64748B';
  const base = clean.replace(/\d+$/, '') || clean;
  if (KNOWN_CODE_COLORS.has(clean)) return KNOWN_CODE_COLORS.get(clean);
  if (KNOWN_CODE_COLORS.has(base)) return KNOWN_CODE_COLORS.get(base);

  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = ((hash << 5) - hash + clean.charCodeAt(i)) | 0;
  }
  return CODE_COLOR_PALETTE[Math.abs(hash) % CODE_COLOR_PALETTE.length];
}

/**
 * Extract the grouping key from a point's code / description according to `mode`:
 *  - 'string' (default): primary code + string number (e.g. "EOP1 ST" -> "EOP1", "B FNC2" -> "FNC2", "IPF 5/8 REBAR" -> "IPF")
 *  - 'base': base feature code without trailing string digits (e.g. "EOP1 ST" -> "EOP", "EOP2" -> "EOP")
 *  - 'exact': full trimmed description normalized to uppercase
 */
export function extractPointCodeKey(rawCode = '', mode = 'string') {
  const trimmed = String(rawCode ?? '').trim().replace(/\s+/g, ' ');
  if (!trimmed) return 'UNCODED';

  if (mode === 'exact') {
    return trimmed.toUpperCase();
  }

  const tokens = trimmed.split(' ');
  const first = tokens[0].toUpperCase();
  let primary = first;

  // Handle Civil 3D F2F prefix form like "B EOP1" or "CLS BLDG1"
  if (tokens.length >= 2 && F2F_PREFIX_TOKENS.has(first)) {
    const second = tokens[1].toUpperCase();
    if (/[A-Z0-9]/.test(second)) {
      primary = second;
    }
  }

  if (mode === 'base') {
    const stripped = primary.replace(/\d+$/, '');
    return stripped || primary;
  }

  return primary;
}

/**
 * Group survey points by extracted code key.
 * Returns groups sorted naturally by code name.
 */
export function groupPointsByCode(points = [], mode = 'string') {
  const map = new Map();

  for (const p of points || []) {
    if (!p || !Number.isFinite(Number(p.number))) continue;
    const key = extractPointCodeKey(p.code, mode);
    let group = map.get(key);
    if (!group) {
      const baseCode = extractPointCodeKey(p.code, 'base');
      group = {
        key,
        baseCode,
        points: [],
        layerCounts: new Map(),
        color: getCodeColor(key)
      };
      map.set(key, group);
    }
    group.points.push(p);
    const lyr = String(p.layer || '').trim();
    if (lyr) {
      group.layerCounts.set(lyr, (group.layerCounts.get(lyr) || 0) + 1);
    }
  }

  const groups = [];
  for (const g of map.values()) {
    g.points.sort((a, b) => Number(a.number) - Number(b.number));
    let topLayer = '';
    let topCount = -1;
    for (const [lyr, cnt] of g.layerCounts.entries()) {
      if (cnt > topCount) {
        topCount = cnt;
        topLayer = lyr;
      }
    }
    const resolvedMeta = resolveCodeEntry(g.baseCode, topLayer || 'Topo');
    const pointNumbers = g.points.map((p) => Number(p.number));

    groups.push({
      key: g.key,
      baseCode: g.baseCode,
      count: g.points.length,
      points: g.points,
      pointNumbers,
      minPt: pointNumbers[0] ?? null,
      maxPt: pointNumbers[pointNumbers.length - 1] ?? null,
      layer: topLayer || resolvedMeta.layer || 'Topo',
      description: resolvedMeta.desc || g.key,
      color: g.color,
      canConnect: g.points.length >= 2
    });
  }

  groups.sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true, sensitivity: 'base' }));
  return groups;
}

/**
 * Filter points to only those whose code key is in `isolatedCodes`.
 * If `isolatedCodes` is empty/null, returns all points unchanged.
 */
export function filterPointsByCodes(points = [], isolatedCodes = null, mode = 'string') {
  if (!isolatedCodes) return Array.isArray(points) ? [...points] : [];
  const set = new Set(
    (isolatedCodes instanceof Set ? Array.from(isolatedCodes) : isolatedCodes)
      .map((c) => String(c || '').trim().toUpperCase())
      .filter(Boolean)
  );
  if (set.size === 0) return Array.isArray(points) ? [...points] : [];
  return (points || []).filter((p) => set.has(extractPointCodeKey(p.code, mode)));
}

/**
 * Order a set of points for connecting into a polyline.
 */
export function orderPointsForConnection(points = [], orderMode = 'point-number', startPointNumber = null) {
  const list = Array.isArray(points) ? [...points] : [];
  if (list.length <= 1) return list;

  if (orderMode === 'manual' || orderMode === 'custom') {
    return list;
  }

  if (orderMode === 'point-number-desc') {
    return list.sort((a, b) => Number(b.number) - Number(a.number));
  }

  if (orderMode === 'nearest-neighbor') {
    const remaining = [...list].sort((a, b) => Number(a.number) - Number(b.number));
    let startIdx = 0;
    if (startPointNumber !== null && startPointNumber !== undefined) {
      const found = remaining.findIndex((p) => Number(p.number) === Number(startPointNumber));
      if (found >= 0) startIdx = found;
    }
    const ordered = [remaining.splice(startIdx, 1)[0]];
    while (remaining.length > 0) {
      const cur = ordered[ordered.length - 1];
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const d = computeDistance2D(cur, remaining[i]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      ordered.push(remaining.splice(bestIdx, 1)[0]);
    }
    return ordered;
  }

  // Default: point-number ascending
  return list.sort((a, b) => Number(a.number) - Number(b.number));
}

function dedupeSequentialNumbers(nums = []) {
  const out = [];
  for (const n of nums) {
    const num = Number(n);
    if (!Number.isFinite(num)) continue;
    if (out.length === 0 || out[out.length - 1] !== num) {
      out.push(num);
    }
  }
  return out;
}

/**
 * Build linework specifications from selected/isolated point codes.
 *
 * Supports:
 *  - connectMode: 'separate' (one polyline per selected code) | 'combined' (single polyline across selected codes)
 *  - orderMode: 'point-number' | 'point-number-desc' | 'nearest-neighbor' | 'manual'
 *  - Per-code overrides for name, layer, closed, and custom point sequences
 *  - Exclusion list (`excludePointNumbers`) so individual outlier shots can be unchecked
 */
export function buildLineworkSpecsFromCodes(points = [], selectedCodes = [], options = {}) {
  const {
    mode = 'string',
    connectMode = 'separate',
    orderMode = 'point-number',
    closed = false,
    closedByCode = {},
    nameByCode = {},
    layerByCode = {},
    combinedName = '',
    combinedLayer = '',
    excludePointNumbers = [],
    customSequenceByCode = {},
    customCombinedSequence = null
  } = options;

  const excluded = new Set(
    (excludePointNumbers instanceof Set ? Array.from(excludePointNumbers) : excludePointNumbers || [])
      .map((n) => Number(n))
      .filter(Number.isFinite)
  );

  const selectedList = Array.from(
    new Set(
      (selectedCodes instanceof Set ? Array.from(selectedCodes) : selectedCodes || [])
        .map((c) => String(c || '').trim().toUpperCase())
        .filter(Boolean)
    )
  );

  const byNum = new Map((points || []).map((p) => [Number(p.number), p]));
  const allGroups = groupPointsByCode(points, mode);
  const groupMap = new Map(allGroups.map((g) => [g.key, g]));

  const specs = [];
  const skipped = [];

  if (selectedList.length === 0) {
    return { specs, skipped };
  }

  if (connectMode === 'combined') {
    let orderedPts = [];

    if (orderMode === 'manual' && Array.isArray(customCombinedSequence) && customCombinedSequence.length > 0) {
      orderedPts = dedupeSequentialNumbers(customCombinedSequence)
        .filter((n) => !excluded.has(n))
        .map((n) => byNum.get(n))
        .filter(Boolean);
    } else {
      const pool = [];
      for (const codeKey of selectedList) {
        const g = groupMap.get(codeKey);
        if (!g) continue;
        for (const p of g.points) {
          if (!excluded.has(Number(p.number))) pool.push(p);
        }
      }
      orderedPts = orderPointsForConnection(pool, orderMode);
    }

    if (orderedPts.length < 2) {
      skipped.push({
        code: selectedList.join(' + '),
        count: orderedPts.length,
        reason: 'Need at least 2 points to create linework'
      });
      return { specs, skipped };
    }

    const firstGroup = groupMap.get(selectedList[0]);
    const isClosed = Boolean(closed) && orderedPts.length >= 3;
    const defaultName = selectedList.length === 1
      ? `${selectedList[0]} Linework`
      : `${selectedList.slice(0, 3).join(' + ')}${selectedList.length > 3 ? ` (+${selectedList.length - 3})` : ''} Combined`;

    specs.push({
      code: selectedList.join('+'),
      name: String(combinedName || '').trim() || defaultName,
      layer: String(combinedLayer || '').trim() || firstGroup?.layer || 'Boundary',
      closed: isClosed,
      pointNumbers: orderedPts.map((p) => Number(p.number)),
      points: orderedPts,
      length: computePolylineLength(orderedPts, isClosed),
      area: isClosed ? computePolygonArea(orderedPts) : null,
      color: firstGroup?.color || '#4E3BC9'
    });
    return { specs, skipped };
  }

  // Separate linework string per selected code
  for (const codeKey of selectedList) {
    const group = groupMap.get(codeKey);
    if (!group) {
      skipped.push({ code: codeKey, count: 0, reason: 'No matching points' });
      continue;
    }

    let orderedPts = [];
    const customSeq = customSequenceByCode?.[codeKey];
    if (orderMode === 'manual' && Array.isArray(customSeq) && customSeq.length > 0) {
      const allowedNums = new Set(group.pointNumbers);
      orderedPts = dedupeSequentialNumbers(customSeq)
        .filter((n) => allowedNums.has(n) && !excluded.has(n))
        .map((n) => byNum.get(n))
        .filter(Boolean);
    } else {
      const eligible = group.points.filter((p) => !excluded.has(Number(p.number)));
      orderedPts = orderPointsForConnection(eligible, orderMode);
    }

    if (orderedPts.length < 2) {
      skipped.push({
        code: codeKey,
        count: orderedPts.length,
        reason: 'Need at least 2 points to connect'
      });
      continue;
    }

    const wantClosed = closedByCode[codeKey] !== undefined ? Boolean(closedByCode[codeKey]) : Boolean(closed);
    const isClosed = wantClosed && orderedPts.length >= 3;

    specs.push({
      code: codeKey,
      name: String(nameByCode[codeKey] || '').trim() || `${codeKey} Linework`,
      layer: String(layerByCode[codeKey] || '').trim() || group.layer || 'Topo',
      closed: isClosed,
      pointNumbers: orderedPts.map((p) => Number(p.number)),
      points: orderedPts,
      length: computePolylineLength(orderedPts, isClosed),
      area: isClosed ? computePolygonArea(orderedPts) : null,
      color: group.color
    });
  }

  return { specs, skipped };
}

/**
 * Serialize only points belonging to specified code(s) to PNEZD CSV.
 */
export function serializePointsByCodeCsv(points = [], isolatedCodes = null, mode = 'string') {
  const filtered = filterPointsByCodes(points, isolatedCodes, mode);
  return serializeCsvPoints(filtered);
}
