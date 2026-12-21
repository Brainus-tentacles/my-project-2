/**
 * Pure geometry, dimension parsing, cycle detection, leveling math,
 * and ASCII field-book formatting helpers for the Field Notes Sketch & Sheet.
 */

/**
 * Parse a user-entered wall dimension string into a positive number.
 * Supports decimals ("42.5"), feet/inches ("42' 6\"", "42'6", "42-6", "42 ft 6 in"),
 * and strips trailing unit symbols ("m", "ft", "'").
 * Returns null if blank or invalid.
 */
export function parseDimensionInput(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;

  // Feet-and-inches: 42' 6.5", 42'6", 42 ft 6 in, 42-6
  const ftInMatch = s.match(/^(\d+(?:\.\d+)?)\s*(?:'|ft\.?|-)\s*(\d+(?:\.\d+)?)\s*(?:"|in\.?)?$/i);
  if (ftInMatch) {
    const ft = parseFloat(ftInMatch[1]);
    const inches = parseFloat(ftInMatch[2]);
    if (Number.isFinite(ft) && Number.isFinite(inches) && inches >= 0) {
      const total = ft + inches / 12;
      return total > 0 ? total : null;
    }
  }

  // Inches only: 18" or 18 in
  const inOnly = s.match(/^(\d+(?:\.\d+)?)\s*(?:"|in\.?)$/i);
  if (inOnly) {
    const inches = parseFloat(inOnly[1]);
    if (Number.isFinite(inches) && inches > 0) return inches / 12;
  }

  // Plain decimal with optional unit suffix
  const cleaned = s.replace(/[,']+/g, '').replace(/\s*(?:ft|feet|m|meters|cm|in)\.?\s*$/i, '').trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = parseFloat(cleaned);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Format a numeric dimension value according to the active unit ('ft', 'ft-in', 'm').
 */
export function formatDimension(value, unit = 'ft') {
  if (!Number.isFinite(value) || value <= 0) return '';
  if (unit === 'm') {
    return `${value.toFixed(2)} m`;
  }
  if (unit === 'ft-in') {
    const totalInches = Math.round(value * 12);
    const ft = Math.floor(totalInches / 12);
    const inches = totalInches % 12;
    return inches === 0 ? `${ft}'-0"` : `${ft}'-${inches}"`;
  }
  const rounded = Math.round(value * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(rounded * 10 % 1 === 0 ? 1 : 2)}'`;
}

/**
 * Distance between two 2D points.
 */
export function dist2D(a, b) {
  return Math.hypot((b.x || 0) - (a.x || 0), (b.y || 0) - (a.y || 0));
}

/**
 * Shortest distance from point (px, py) to segment (x1, y1)-(x2, y2).
 */
export function distanceToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/**
 * Snap a cursor position to existing vertices, ortho 90° relative to orthoFrom, or grid.
 */
export function snapPoint(x, y, options = {}) {
  const {
    gridSpacing = 20,
    snapToGrid = true,
    vertices = [],
    snapRadius = 14,
    orthoFrom = null,
    orthoMode = false,
    preferredVertexId = null
  } = options;

  // Priority 1: Snap directly to an existing vertex within snapRadius
  let bestV = null;
  let bestD = snapRadius;
  for (const v of vertices) {
    const d = Math.hypot(x - v.x, y - v.y);
    // Slightly prioritize the start vertex when closing a building
    const effective = v.id === preferredVertexId ? d * 0.85 : d;
    if (effective <= bestD) {
      bestD = effective;
      bestV = v;
    }
  }
  if (bestV) {
    return {
      x: bestV.x,
      y: bestV.y,
      snappedVertexId: bestV.id,
      snapType: bestV.id === preferredVertexId ? 'close' : 'vertex'
    };
  }

  let sx = x;
  let sy = y;

  // Priority 2: Ortho 90° lock
  if (orthoMode && orthoFrom) {
    const dx = Math.abs(sx - orthoFrom.x);
    const dy = Math.abs(sy - orthoFrom.y);
    if (dx >= dy) {
      sy = orthoFrom.y;
    } else {
      sx = orthoFrom.x;
    }
  }

  // Priority 3: Grid snap
  if (snapToGrid && gridSpacing > 0) {
    if (orthoMode && orthoFrom) {
      const dx = Math.abs(x - orthoFrom.x);
      const dy = Math.abs(y - orthoFrom.y);
      if (dx >= dy) {
        sx = Math.round(sx / gridSpacing) * gridSpacing;
        sy = orthoFrom.y;
      } else {
        sx = orthoFrom.x;
        sy = Math.round(sy / gridSpacing) * gridSpacing;
      }
    } else {
      sx = Math.round(sx / gridSpacing) * gridSpacing;
      sy = Math.round(sy / gridSpacing) * gridSpacing;
    }
    return { x: sx, y: sy, snappedVertexId: null, snapType: 'grid' };
  }

  return { x: Math.round(sx * 10) / 10, y: Math.round(sy * 10) / 10, snappedVertexId: null, snapType: orthoMode && orthoFrom ? 'ortho' : 'free' };
}

/**
 * Signed polygon area via shoelace formula (px²).
 */
export function signedPolygonArea(points) {
  if (!Array.isArray(points) || points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];
    sum += p1.x * p2.y - p2.x * p1.y;
  }
  return sum / 2;
}

/**
 * Detect simple closed building polygons (faces/cycles) from the vertex & wall graph.
 * Uses planar half-edge face traversal to cleanly isolate individual rooms/buildings
 * even when wings or interior partitions share walls.
 */
export function findClosedBuildings(vertices = [], walls = []) {
  if (vertices.length < 3 || walls.length < 3) return [];

  const vMap = new Map(vertices.map((v) => [v.id, v]));
  const validWalls = walls.filter((w) => w.a !== w.b && vMap.has(w.a) && vMap.has(w.b));
  if (validWalls.length < 3) return [];

  // Build adjacency with wall reference & outgoing angle
  const adj = new Map();
  for (const v of vertices) adj.set(v.id, []);
  for (const w of validWalls) {
    const va = vMap.get(w.a);
    const vb = vMap.get(w.b);
    adj.get(w.a).push({ to: w.b, wallId: w.id, angle: Math.atan2(vb.y - va.y, vb.x - va.x) });
    adj.get(w.b).push({ to: w.a, wallId: w.id, angle: Math.atan2(va.y - vb.y, va.x - vb.x) });
  }

  // Sort outgoing edges counterclockwise (ascending angle in math coords; in SVG y-down this is clockwise visually)
  for (const [, list] of adj) {
    list.sort((e1, e2) => e1.angle - e2.angle);
  }

  const usedDirected = new Set();
  const faces = [];

  for (const w of validWalls) {
    const starts = [
      [w.a, w.b],
      [w.b, w.a]
    ];
    for (const [sFrom, sTo] of starts) {
      const startKey = `${sFrom}->${sTo}`;
      if (usedDirected.has(startKey)) continue;

      const vertexIds = [];
      const wallIds = [];
      let curr = sFrom;
      let next = sTo;
      let steps = 0;
      const maxSteps = validWalls.length * 2 + 2;
      let closed = false;

      while (steps++ < maxSteps) {
        const edgeKey = `${curr}->${next}`;
        if (usedDirected.has(edgeKey)) break;
        usedDirected.add(edgeKey);
        vertexIds.push(curr);

        const nextList = adj.get(next);
        if (!nextList || nextList.length === 0) break;

        // Find the incoming edge (next -> curr) in next's sorted outgoing list
        const inIdx = nextList.findIndex((e) => e.to === curr);
        if (inIdx < 0) break;
        wallIds.push(nextList[inIdx].wallId);

        // Next edge around the face is the previous item in CCW order (right-most turn)
        const outIdx = (inIdx - 1 + nextList.length) % nextList.length;
        const outEdge = nextList[outIdx];
        curr = next;
        next = outEdge.to;

        if (curr === sFrom && next === sTo) {
          closed = true;
          break;
        }
      }

      if (closed && vertexIds.length >= 3) {
        // Deduplicate repeated vertices (e.g., dangling bridge inside a face)
        const uniqueVerts = new Set(vertexIds);
        if (uniqueVerts.size < 3) continue;

        const pts = vertexIds.map((id) => vMap.get(id));
        const sArea = signedPolygonArea(pts);
        // Keep interior bounded faces only (in SVG y-down coords, taking previous angle traces clockwise => sArea > 0)
        // Guard against bridges by ensuring simple polygon area > 10 px²
        if (sArea > 10) {
          let perimeterPx = 0;
          for (let i = 0; i < pts.length; i++) {
            perimeterPx += dist2D(pts[i], pts[(i + 1) % pts.length]);
          }
          const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
          const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
          faces.push({
            vertexIds,
            wallIds: Array.from(new Set(wallIds)),
            points: pts,
            areaPx2: Math.abs(sArea),
            perimeterPx,
            centroid: { x: cx, y: cy }
          });
        }
      }
    }
  }

  return faces;
}

/**
 * Compute human-readable perimeter and area metrics for a closed building face.
 * Uses entered wall dimensions where available.
 */
export function computeBuildingStats(building, walls = [], gridSpacing = 20, unit = 'ft', unitsPerCell = 2) {
  const wMap = new Map(walls.map((w) => [w.id, w]));
  let enteredPerimeter = 0;
  let dimensionedCount = 0;
  let ratioSum = 0;
  let ratioCount = 0;

  // Build lookup of wall lengths from vertex positions
  const pts = building.points || [];
  const wallList = building.wallIds.map((id) => wMap.get(id)).filter(Boolean);

  for (const w of wallList) {
    const val = parseDimensionInput(w.dimension);
    if (val !== null) {
      enteredPerimeter += val;
      dimensionedCount++;
      // Compute corresponding pixel length on canvas
      const aIdx = building.vertexIds.indexOf(w.a);
      const bIdx = building.vertexIds.indexOf(w.b);
      if (aIdx >= 0 && bIdx >= 0) {
        const pxLen = dist2D(pts[aIdx], pts[bIdx]);
        if (pxLen > 1) {
          ratioSum += val / pxLen;
          ratioCount++;
        }
      }
    }
  }

  const defaultScale = unitsPerCell / Math.max(1, gridSpacing); // units per pixel
  const scale = ratioCount > 0 ? ratioSum / ratioCount : defaultScale;

  // Fill in un-dimensioned walls with scaled pixel lengths for total estimate
  let estimatedPerimeter = 0;
  for (let i = 0; i < pts.length; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    const v1 = building.vertexIds[i];
    const v2 = building.vertexIds[(i + 1) % pts.length];
    const matchingWall = wallList.find(
      (w) => (w.a === v1 && w.b === v2) || (w.a === v2 && w.b === v1)
    );
    const parsed = matchingWall ? parseDimensionInput(matchingWall.dimension) : null;
    estimatedPerimeter += parsed !== null ? parsed : dist2D(p1, p2) * scale;
  }

  // Exact area for axis-aligned rectangles with entered dimensions
  let areaUnits2 = building.areaPx2 * scale * scale;
  let areaExact = false;

  if (building.vertexIds.length === 4 && dimensionedCount >= 2) {
    const [p0, p1, p2, p3] = pts;
    const dx01 = Math.abs(p1.x - p0.x);
    const dy01 = Math.abs(p1.y - p0.y);
    const dx12 = Math.abs(p2.x - p1.x);
    const dy12 = Math.abs(p2.y - p1.y);
    const isRect =
      ((dy01 < 2 && dx12 < 2) || (dx01 < 2 && dy12 < 2)) &&
      Math.abs(dist2D(p0, p1) - dist2D(p2, p3)) < 2 &&
      Math.abs(dist2D(p1, p2) - dist2D(p3, p0)) < 2;

    if (isRect) {
      const sideDims = [];
      for (let i = 0; i < 4; i++) {
        const v1 = building.vertexIds[i];
        const v2 = building.vertexIds[(i + 1) % 4];
        const mw = wallList.find((w) => (w.a === v1 && w.b === v2) || (w.a === v2 && w.b === v1));
        sideDims.push(mw ? parseDimensionInput(mw.dimension) : null);
      }
      const horiz = sideDims[0] ?? sideDims[2];
      const vert = sideDims[1] ?? sideDims[3];
      if (horiz !== null && vert !== null) {
        areaUnits2 = horiz * vert;
        areaExact = true;
      }
    }
  }

  return {
    wallCount: wallList.length,
    dimensionedCount,
    allDimensioned: dimensionedCount === wallList.length && wallList.length > 0,
    perimeter: estimatedPerimeter,
    enteredPerimeter,
    area: areaUnits2,
    areaLabel: unit === 'm' ? `${areaUnits2.toFixed(1)} m²` : `${Math.round(areaUnits2).toLocaleString()} sq ft`,
    areaExact,
    scale
  };
}

/**
 * Reshape walls to visually match entered dimensions while keeping the anchor vertex fixed.
 * Handles connected 4-wall rectangles precisely and walks general chains along each wall's unit direction.
 * Returns a new array of vertices (does not mutate input).
 */
export function autoShapeWalls(vertices = [], walls = [], gridSpacing = 20, unitsPerCell = 2) {
  if (vertices.length < 2 || walls.length < 1) return vertices.map((v) => ({ ...v }));

  const vMap = new Map(vertices.map((v) => [v.id, { ...v }]));
  const hasAnyDim = walls.some((w) => parseDimensionInput(w.dimension) !== null);
  if (!hasAnyDim) return vertices.map((v) => ({ ...v }));

  // Compute uniform pixel-per-unit ratio from entered dimensions vs current pixel span (capped cleanly)
  let pxPerUnit = gridSpacing / unitsPerCell;
  const maxDim = Math.max(...walls.map((w) => parseDimensionInput(w.dimension) || 0));
  if (maxDim > 0) {
    // Keep reshaped footprint nicely within ~260-440px across on typical 800x520 canvas
    const targetMaxPx = Math.min(380, Math.max(180, maxDim * (gridSpacing / unitsPerCell)));
    pxPerUnit = targetMaxPx / maxDim;
  }

  // BFS walk along connected components from each component's top-leftmost vertex
  const adj = new Map();
  for (const v of vertices) adj.set(v.id, []);
  for (const w of walls) {
    if (!vMap.has(w.a) || !vMap.has(w.b)) continue;
    const va = vMap.get(w.a);
    const vb = vMap.get(w.b);
    const origLen = dist2D(va, vb);
    if (origLen < 1e-6) continue;
    const ux = (vb.x - va.x) / origLen;
    const uy = (vb.y - va.y) / origLen;
    const entered = parseDimensionInput(w.dimension);
    const targetLen = entered !== null ? entered * pxPerUnit : origLen;
    adj.get(w.a).push({ to: w.b, dx: ux * targetLen, dy: uy * targetLen });
    adj.get(w.b).push({ to: w.a, dx: -ux * targetLen, dy: -uy * targetLen });
  }

  const visited = new Set();
  const sortedIds = [...vertices]
    .sort((a, b) => (a.y - b.y) || (a.x - b.x))
    .map((v) => v.id);

  for (const startId of sortedIds) {
    if (visited.has(startId)) continue;
    visited.add(startId);
    const queue = [startId];
    while (queue.length > 0) {
      const currId = queue.shift();
      const curr = vMap.get(currId);
      for (const edge of adj.get(currId) || []) {
        if (visited.has(edge.to)) continue;
        visited.add(edge.to);
        const nxt = vMap.get(edge.to);
        nxt.x = Math.round((curr.x + edge.dx) * 10) / 10;
        nxt.y = Math.round((curr.y + edge.dy) * 10) / 10;
        queue.push(edge.to);
      }
    }
  }

  // Gently recenter reshaped points if any went off-canvas negative
  let minX = Infinity;
  let minY = Infinity;
  for (const v of vMap.values()) {
    if (v.x < minX) minX = v.x;
    if (v.y < minY) minY = v.y;
  }
  const pad = 60;
  const shiftX = minX < pad ? pad - minX : 0;
  const shiftY = minY < pad ? pad - minY : 0;
  if (shiftX || shiftY) {
    for (const v of vMap.values()) {
      v.x = Math.round((v.x + shiftX) * 10) / 10;
      v.y = Math.round((v.y + shiftY) * 10) / 10;
    }
  }

  return Array.from(vMap.values());
}

/**
 * Compute HI and Elevation for differential leveling rows.
 * Formula: HI = Elev + BS; next Elev = prev HI - FS.
 */
export function computeLevelingRows(rows = []) {
  let activeHi = null;
  return rows.map((row) => {
    const bs = parseFloat(row.bs);
    const fs = parseFloat(row.fs);
    const elevIn = parseFloat(row.elev);
    let elev = Number.isFinite(elevIn) ? elevIn : null;
    let hi = null;

    if (elev === null && activeHi !== null && Number.isFinite(fs)) {
      elev = activeHi - fs;
    }
    if (elev !== null && Number.isFinite(bs)) {
      hi = elev + bs;
      activeHi = hi;
    }

    return {
      ...row,
      hi: hi !== null ? hi.toFixed(2) : (row.hi || ''),
      elev: elev !== null ? elev.toFixed(2) : (row.elev || '')
    };
  });
}

/**
 * Format the structured field book into a printable plain-text sheet
 * matching the layout of the attached MAGNET Field & Standard Field Book templates.
 */
export function formatFieldBookAscii(fieldBook, project = {}) {
  const fb = fieldBook || {};
  const isMagnet = fb.template !== 'standard';
  const h = fb.header || {};
  const s = fb.setup || {};
  const b = fb.boundary || {};
  const lw = fb.lineworkNotes || {};
  const st = fb.staking || {};
  const so = fb.signOff || {};
  const sk = fb.sketch || {};

  const line = '============================================================';
  const rule = '------------------------------------------------------------';
  const out = [];

  out.push(line);
  out.push(isMagnet ? 'HEADER / MAGNET FIELD JOB SETUP' : 'HEADER / JOB INFO');
  out.push(line);

  if (isMagnet) {
    out.push(`JOB FILE (.MJF): ${h.jobFile || project.jobNumber || ''}   DATE: ${h.date || ''}`);
    out.push(`SITE: ${h.site || project.location || ''}   REF: ${h.ref || ''}`);
    out.push(`CREW: ${h.crewInst || ''} (INST) / ${h.crewRod || ''} (ROD)   TABLET/DC: ${h.tabletDc || ''}`);
    out.push(`WEATHER: ${h.weather || ''}   INST/ROVER: ${h.instRover || ''}`);
    out.push(`COORD SYS / GEOID: ${h.coordSys || ''} / ${h.geoid || ''}   UNITS: ${h.units || 'US SURVEY FT'}`);
    out.push(`CODE LIBRARY (.MXL): ${h.codeLib || ''}   ACTIVE LAYER PREFIX: ${h.activeLayerPrefix || ''}`);
  } else {
    out.push(`JOB: ${h.jobFile || project.jobNumber || ''}   SITE: ${h.site || project.location || ''}   DATE: ${h.date || ''}`);
    out.push(`CREW: ${h.crewInst || ''} (INST) / ${h.crewRod || ''} (ROD)   INST: ${h.instRover || ''}`);
    out.push(`WEATHER: ${h.weather || ''}   DATUM: ${h.coordSys || ''} (${h.units || 'US SURVEY FT'})`);
    out.push(`REF: ${h.ref || ''}`);
    out.push(`CODE LIST: ${h.codeLib || ''}   SETUP: ${h.setupSummary || ''}`);
  }

  out.push('');
  out.push(rule);
  out.push(isMagnet ? '1. SETUP, LOCALIZATION & BENCHMARK CHECK' : '1. DIFFERENTIAL LEVELING / BENCHMARK RUN');
  out.push(rule);
  if (isMagnet) {
    out.push(`SETUP MODE: ${s.mode || ''}   BASE / NETWORK: ${s.baseNetwork || ''}`);
    out.push(`OCCUPY PT: ${s.occupyPt || ''}   HI: ${s.hi || ''}'   BS PT(S): ${s.bsPts || ''}   HR: ${s.hr || ''}'`);
    out.push(`CHECK SHOT: PT ${s.checkShotPt || ''}  ΔN: ${s.deltaN || ''}'  ΔE: ${s.deltaE || ''}'  ΔZ: ${s.deltaZ || ''}'  STATUS: ${s.status || ''}`);
  } else {
    out.push(`CLOSURE CHECK: ${s.closureCheck || ''}`);
  }
  out.push('');
  out.push('PT      BS      HI      FS      ELEV      DESC');
  for (const r of s.levelRows || []) {
    out.push(
      `${String(r.pt || '').padEnd(8)}${String(r.bs || '').padEnd(8)}${String(r.hi || '').padEnd(8)}${String(r.fs || '').padEnd(8)}${String(r.elev || '').padEnd(10)}${r.desc || ''}`
    );
  }
  out.push(`SKETCH (RIGHT PAGE): ${s.sketchNote || ''}`);
  out.push('LEGEND: ▲ BENCHMARK   • TURNING POINT   ○ CONTROL');

  out.push('');
  out.push(rule);
  out.push('2. BOUNDARY & MONUMENT RECOVERY NOTES');
  out.push(rule);
  out.push('PT RANGES: [1-99] CONTROL | [100-399] BOUNDARY MONS | [400-499] SEARCH CALCS');
  for (const m of b.monuments || []) {
    out.push(`PT [${m.pt || ''}]: [${m.action || ''}] ${m.sizeType || ''} W/ CAP '${m.cap || ''}', ${m.gradeAmt || ''}' ${m.gradeDir || ''} GRADE.`);
    if (m.tie1Dist || m.tie1To || m.tie2Dist || m.tie2To) {
      out.push(`  TIES: ${m.tie1Dist || ''}' TO ${m.tie1To || ''}, ${m.tie2Dist || ''}' TO ${m.tie2To || ''}`);
    }
    if (m.bearingDiff) out.push(`  MATCHES RECORD BEARING WITHIN: ${m.bearingDiff}`);
    if (m.notFoundAction) out.push(`  NOT FOUND / ACTION: ${m.notFoundAction}`);
    if (m.note) out.push(`  NOTE: ${m.note}`);
  }
  if (b.generalNote) out.push(`NOTE: ${b.generalNote}`);

  out.push('');
  out.push(rule);
  out.push(
    isMagnet
      ? '3. MAGNET FIELD LINEWORK & CODING EXCEPTIONS (TOPO / F2F)'
      : '3. SUPPLEMENTAL TOPO / FIELD-TO-FINISH NOTES'
  );
  out.push(rule);
  if (isMagnet) {
    const flags = lw.controlFlags || {};
    out.push(`QUICK CODES / STR#S: ${lw.quickCodes || ''}`);
    out.push(`CONTROL FLAGS: [${flags.start ? 'X' : ' '}] ST  [${flags.end ? 'X' : ' '}] END  [${flags.arc ? 'X' : ' '}] ARC (PC/PT)  [${flags.close ? 'X' : ' '}] CLOSE`);
  }
  for (const r of lw.rangeEntries || []) {
    out.push(`- PTS [${r.pts || ''}]: CODE [${r.code || ''}] STR#[${r.strNum || ''}] (EVERY -${r.every || ''}', ${r.pcPt || ''})`);
  }
  for (const m of lw.manualEntries || []) {
    out.push(`- PT [${m.pt || ''}]: ${m.desc || ''} (HR: ${m.hr || ''}', CODE: ${m.code || ''}, ROD ON: ${m.rodHeldOn || ''}, OFFSET: ${m.offset || ''}')`);
  }
  for (const o of lw.overrides || []) {
    out.push(`- LINEWORK OVERRIDE: PT ${o.fromPt || ''} TO ${o.toPt || ''} — ${o.reason || ''}`);
  }
  for (const p of lw.photos || []) {
    out.push(`- PHOTO [${p.imgId || ''}]: ${p.description || ''}`);
  }

  out.push('');
  out.push(rule);
  out.push(
    isMagnet
      ? '4. CONSTRUCTION STAKING / DESIGN REPORT LOG'
      : '4. CONSTRUCTION STAKING / OFFSET NOTES'
  );
  out.push(rule);
  if (isMagnet) {
    out.push(`STAKE MODE: ${st.mode || ''}   DESIGN FILE: ${st.designFile || ''}`);
  }
  out.push(`TASK: ${st.task || ''} (STATION ${st.staFrom || ''} TO ${st.staTo || ''})`);
  for (const e of st.entries || []) {
    out.push(`STA ${e.sta || ''} [${e.side || ''}]: SET ${e.setType || ''}, ${e.offsetFt || ''}' OFFSET FROM ${e.offsetFrom || ''} | ${e.cutFill || ''} ${e.cutFillAmt || ''}' TO ${e.toRef || ''}`);
    if (e.exceptionNote || e.notifyWho) {
      out.push(`  EXCEPTION: ${e.exceptionNote || ''} | NOTIFY ${e.notifyWho || ''} BEFORE ${e.notifyBefore || ''}`);
    }
  }

  out.push('');
  out.push(rule);
  out.push(isMagnet ? '5. OFFICE EXPORT & SIGN-OFF (CIVIL 3D HANDOFF)' : 'SIGN-OFF');
  out.push(rule);
  if (isMagnet) {
    out.push(`EXPORTED: [${so.exportedDwg ? 'X' : ' '}] .DWG  [${so.exportedDxf ? 'X' : ' '}] .DXF  [${so.exportedPnezd ? 'X' : ' '}] .PNEZD .CSV/.TXT`);
    out.push(`3D LINEWORK VERIFIED: ${so.linework3dVerified || ''}   JOB BACKED UP / UPLOADED: ${so.backedUp || ''}`);
  }
  out.push(`SIGNED/DATED: ${so.signedBy || ''}  ${so.date || ''}  ${so.time || ''}`);

  if ((sk.walls || []).length > 0) {
    out.push('');
    out.push(rule);
    out.push('FIELD NOTES SKETCH — WALL DIMENSIONS');
    out.push(rule);
    sk.walls.forEach((w, idx) => {
      out.push(`W${idx + 1}: ${w.dimension || '—'} ${sk.unit || 'ft'}${w.label ? ` [${w.label}]` : ''}${w.note ? ` — ${w.note}` : ''}`);
    });
    if (sk.caption) out.push(`SKETCH NOTE: ${sk.caption}`);
  }

  out.push(line);
  return out.join('\n');
}
