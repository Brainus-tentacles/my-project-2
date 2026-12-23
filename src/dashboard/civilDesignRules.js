/**
 * Civil engineering & surveying design rules for roads, sidewalks, crosswalks,
 * curbing, and fencing. Pure ESM with zero DOM or external dependencies.
 *
 * Used by lineworkReasoner.js to associate related survey features into real
 * engineering assemblies (road cross-sections, curb & gutter profiles, attached
 * vs. detached sidewalks, crosswalk-to-ramp crossings, intersections/curb returns,
 * driveway breaks, fence-to-boundary/building/gate relationships) and make more
 * sensible linework decisions (splitting, gap preservation, warnings, confidence).
 */

import { computeDistance2D } from './geo.js';

// =========================================================
// Engineering Standards & Design Tolerances (US Survey Feet)
// =========================================================

export const CIVIL_DESIGN_STANDARDS = {
  road: {
    widthBands: [
      { maxFt: 7, id: 'narrow-strip', label: 'Narrow Strip / Single Track' },
      { maxFt: 11.5, id: 'single-lane', label: 'Single-Lane Alley / Drive' },
      { maxFt: 17, id: 'wide-drive', label: 'Wide Driveway / One-Way Lane' },
      { maxFt: 23, id: 'narrow-local', label: 'Narrow Local Street' },
      { maxFt: 30, id: 'residential-2lane', label: '2-Lane Residential Street' },
      { maxFt: 40, id: 'collector', label: 'Collector Street' },
      { maxFt: 54, id: 'minor-arterial', label: 'Multi-Lane Collector / Minor Arterial' },
      { maxFt: 78, id: 'major-arterial', label: 'Major Arterial / Divided Corridor' },
      { maxFt: Infinity, id: 'highway', label: 'Highway / Wide Boulevard' }
    ],
    normalCrownMinPct: 1.0,
    normalCrownMaxPct: 3.5,
    maxCrossSlopeWarnPct: 5.5,
    shoulderOffsetMinFt: 1.5,
    shoulderOffsetMaxFt: 14.0
  },
  curb: {
    topWidthMinFt: 0.25,
    topWidthMaxFt: 0.9,
    faceHorizMaxFt: 0.45,
    gutterPanMinFt: 0.85,
    gutterPanMaxFt: 2.75,
    assemblyWidthMinFt: 0.3,
    assemblyWidthMaxFt: 3.1,
    barrierRevealMinFt: 0.38,
    barrierRevealMaxFt: 0.85,
    rolledRevealMinFt: 0.18,
    flushRevealMaxFt: 0.15
  },
  sidewalk: {
    widthBands: [
      { maxFt: 3.5, id: 'narrow-below-ada', label: 'Narrow Walk (< 3.5 ft ADA min)', warn: true },
      { maxFt: 4.5, id: 'residential-4ft', label: 'Residential Sidewalk (~4 ft)' },
      { maxFt: 6.5, id: 'standard-ada', label: 'Standard Municipal / ADA Sidewalk (5–6 ft)' },
      { maxFt: 10.5, id: 'commercial-wide', label: 'Wide Commercial / Streetscape Walk' },
      { maxFt: 15.5, id: 'shared-use-path', label: 'Shared-Use / Multi-Use Path' },
      { maxFt: Infinity, id: 'plaza-path', label: 'Wide Promenade / Plaza' }
    ],
    attachedOffsetMaxFt: 0.95,
    narrowBufferMaxFt: 2.2,
    parkwayMaxFt: 14.0,
    adaMaxCrossSlopePct: 2.5,
    adaMaxRunningSlopePct: 8.33,
    rampThresholdPct: 5.0
  },
  crosswalk: {
    widthBands: [
      { maxFt: 5.5, id: 'sub-min', label: 'Narrow Striping (< 6 ft MUTCD min)', warn: true },
      { maxFt: 7.5, id: 'minimum', label: 'Minimum Crosswalk (~6 ft)' },
      { maxFt: 11.5, id: 'standard', label: 'Standard Crosswalk (8–10 ft)' },
      { maxFt: 18.5, id: 'high-visibility', label: 'High-Vis / Continental Crosswalk' },
      { maxFt: Infinity, id: 'wide-crossing', label: 'Wide Crossing Zone' }
    ],
    perpendicularMinDeg: 55,
    perpendicularMaxDeg: 125,
    rampConnectMaxFt: 18.0
  },
  fence: {
    onBoundaryMaxFt: 0.5,
    nearBoundaryMaxFt: 3.5,
    doubleFenceMaxFt: 4.5,
    alleyFenceMinFt: 7.5,
    alleyFenceMaxFt: 22.0,
    buildingTieInMaxFt: 4.5,
    gateAlignMaxFt: 18.0,
    guardrailRoadOffsetMaxFt: 10.0
  }
};

// =========================================================
// Civil Role Sub-Classification Rules
// =========================================================

const CIVIL_ROLE_DEFS = [
  // Curbing (classified under domain 'curb', categoryId 'road' for compatibility)
  { domain: 'curb', role: 'curb-back', label: 'Back of Curb', rx: /^(BOC|BC|BCURB|BKCURB)$/ },
  { domain: 'curb', role: 'curb-top', label: 'Top of Curb', rx: /^(TC|TOC|TOPCURB|TCURB|VC|VCURB|BARR|BARRIERCRB)$/ },
  { domain: 'curb', role: 'curb-face', label: 'Face of Curb', rx: /^(FC|FOC|FACECURB|CURBFACE)$/ },
  { domain: 'curb', role: 'curb-flowline', label: 'Flowline / Gutter', rx: /^(FL|GUT|GUTR|GUTTER|INVGUT)$/ },
  { domain: 'curb', role: 'curb-lip', label: 'Lip of Gutter / Rolled Curb', rx: /^(LIP|LOG|LIPGUT|ELIP|RC|ROLLED|MOUNT|MNTCRB|VALLEY|VGUT)$/ },
  { domain: 'curb', role: 'curb-gutter', label: 'Curb & Gutter', rx: /^(CG|CURB|CRB|CRBGUT|CURBGUT|HDRCURB|HEADER)$/ },
  { domain: 'curb', role: 'curb-drop', label: 'Dropped Curb / Cut', rx: /^(DROP|DCURB|DROPCURB|CURBCUT|CCUT|DEPR|DEPCRB)$/ },
  { domain: 'curb', role: 'curb-return', label: 'Curb Return / Radius', rx: /^(CR|CURBRET|RETURN|RETCRB|FILLET|RADIUS)$/ },

  // Roads & Pavement
  { domain: 'road', role: 'road-centerline', label: 'Road Centerline', rx: /^(CL|CNTR|CENTER|CENT|CNTRLN)$/ },
  { domain: 'road', role: 'road-edge', label: 'Edge of Pavement', rx: /^(EOP|EP|EA|EOA|AC|ASPH|ASPHALT|PAV|PVMT|PAVED|PVD|EDGE|ROAD|RD)$/ },
  { domain: 'road', role: 'road-shoulder', label: 'Shoulder / Edge of Gravel', rx: /^(SHLD|SHLDR|SHOULDER|EOG|EG|GRVL|GRAVEL)$/ },
  { domain: 'road', role: 'road-lane', label: 'Lane Line / Striping', rx: /^(LANE|STRP|STRIPE|FOG|FOGLN|DY|DBL|YELLOW|WHITE|STOPBAR|STLN|STOPLINE|SBAR)$/ },
  { domain: 'road', role: 'road-median', label: 'Median / Island', rx: /^(MED|MEDIAN|ISLAND|ISL|GORE|SPLITTER)$/ },
  { domain: 'road', role: 'driveway', label: 'Driveway / Apron', rx: /^(DW|DWY|DRWY|DRIVE|DRIVEWAY|APRN|APRON|ALLEY|FLR|FLARE)$/ },

  // Crosswalks
  { domain: 'crosswalk', role: 'crosswalk', label: 'Crosswalk', rx: /^(CROSSWALK|XWALK|XWLK|XW|CWK|CWLK|CWALK|ZEBRA|LADDER|CONTXWK|PEDXING|XING)$/ },

  // Sidewalks & Pedestrian
  { domain: 'sidewalk', role: 'curb-ramp', label: 'ADA Curb Ramp / DWS', rx: /^(ADA|RAMP|CRAMP|CURBRAMP|DWS|DOME|DTR|TRUNC|TACTILE|LANDING|LDG)$/ },
  { domain: 'sidewalk', role: 'sidewalk', label: 'Sidewalk / Path', rx: /^(SW|SDWK|SWK|SIDEWALK|WALK|WLK|WALKWAY|CONCWALK|MUP|SHAREDPATH|GREENWAY)$/ },
  { domain: 'sidewalk', role: 'sidewalk-edge', label: 'Concrete Edge', rx: /^(EC|EOC|EOCONC|CONC|CONCRETE|CONCPAD)$/ },
  { domain: 'sidewalk', role: 'trail', label: 'Trail / Bike Path', rx: /^(PATH|TRL|TRAIL|BIKE|BIKELN|BIKEPATH|BOARDWALK)$/ },
  { domain: 'sidewalk', role: 'steps', label: 'Steps / Stairs', rx: /^(STEP|STEPS|STAIR|STAIRS)$/ },

  // Fencing, Gates, Guardrails & Walls
  { domain: 'fence', role: 'fence-gate', label: 'Gate', rx: /^(GATE|GT|DGT|DGATE|PGATE|PEDGATE|SWGATE|SGATE|SLGATE|DRIVEGATE)$/ },
  { domain: 'fence', role: 'fence-chainlink', label: 'Chain-Link Fence', rx: /^(CLF|CF|CHAINLINK|CHAIN|CHLK)$/ },
  { domain: 'fence', role: 'fence-wood', label: 'Wood / Privacy Fence', rx: /^(WF|BF|PF|WOODFNC|BOARD|PRIVACY|PICKET|SPLITRAIL|SRF|POSTRAIL|PR)$/ },
  { domain: 'fence', role: 'fence-metal', label: 'Metal / Wire Fence', rx: /^(WI|WIF|IRON|IRONFNC|ALUM|STEEL|ORNAMENTAL|BARBED|BWF|BARB|WIRE|FIELD|FF|SF|SILT|SILTFNC)$/ },
  { domain: 'fence', role: 'fence-vinyl', label: 'Vinyl Fence', rx: /^(VF|VINYL|PVCFNC)$/ },
  { domain: 'fence', role: 'guardrail', label: 'Guardrail / Barrier', rx: /^(GR|GUARD|GUARDRAIL|GRD|GBAR|BARRIER|KRAIL|JERSEY|MBBR|CABLEBAR|RAIL|RAILING|HANDRAIL|HR|HRAIL|PARAPET)$/ },
  { domain: 'fence', role: 'wall-retaining', label: 'Retaining / Masonry Wall', rx: /^(WALL|RW|RET|RETWALL|RETAIN|BLK|BLOCK|CMU|BRICK|STONE|SEA|SEAWALL|BW|WINGWALL|WW|HEADWALL|HW)$/ },
  { domain: 'fence', role: 'hedge', label: 'Hedge / Screen Row', rx: /^(HEDGE|HDG)$/ },
  { domain: 'fence', role: 'fence-general', label: 'Fence', rx: /^(FNC|FENCE|FNCLN|FENCELN)$/ }
];

export function classifyCivilRole(baseCode = '') {
  const key = String(baseCode || '').trim().toUpperCase().replace(/\d+$/, '') || String(baseCode || '').trim().toUpperCase();
  if (!key) return null;
  for (const def of CIVIL_ROLE_DEFS) {
    if (def.rx.test(key)) {
      return { domain: def.domain, role: def.role, label: def.label };
    }
  }
  return null;
}

export function classifyRoadWidth(widthFt) {
  if (!Number.isFinite(widthFt) || widthFt <= 0) return null;
  return CIVIL_DESIGN_STANDARDS.road.widthBands.find((b) => widthFt <= b.maxFt) || null;
}

export function classifySidewalkWidth(widthFt) {
  if (!Number.isFinite(widthFt) || widthFt <= 0) return null;
  return CIVIL_DESIGN_STANDARDS.sidewalk.widthBands.find((b) => widthFt <= b.maxFt) || null;
}

export function classifyCrosswalkWidth(widthFt) {
  if (!Number.isFinite(widthFt) || widthFt <= 0) return null;
  return CIVIL_DESIGN_STANDARDS.crosswalk.widthBands.find((b) => widthFt <= b.maxFt) || null;
}

export function isCurbRole(role = '') {
  return typeof role === 'string' && role.startsWith('curb-') && role !== 'curb-ramp';
}

export function isGateRole(role = '') {
  return role === 'fence-gate';
}

// =========================================================
// Geometry Utilities
// =========================================================

function median(values = []) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function hasValidElevations(pts = []) {
  const zs = pts.map((p) => Number(p?.elevation || 0));
  return zs.some((z) => Math.abs(z) > 1e-4);
}

function medianElevation(pts = []) {
  const valid = pts.map((p) => Number(p?.elevation || 0)).filter((z) => Number.isFinite(z));
  return valid.length ? median(valid) : 0;
}

function nearestPointOnPolyline(pt, poly = []) {
  const plen = poly.length;
  if (!plen) return null;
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
      dist: Math.sqrt((px - ex) * (px - ex) + (py - ny) * (py - ny)),
      segIdx: 0,
      t: 0
    };
  }
  let bestDistSq = Infinity;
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
    const distSq = ddx * ddx + ddy * ddy;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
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
  return {
    e: bestEx,
    n: bestNy,
    z: z1 + bestT * (z2 - z1),
    dist: Math.sqrt(bestDistSq),
    segIdx: bestSeg,
    t: bestT
  };
}

function computeAxis(points = []) {
  const n = points.length;
  if (n === 0) return { meanE: 0, meanN: 0, ux: 1, uy: 0, nx: 0, ny: 1, linearity: 1 };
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
  const l1 = Math.max(0, (trace + disc) / 2);
  const l2 = Math.max(0, (trace - disc) / 2);
  let ux = 1;
  let uy = 0;
  if (Math.abs(cxy) > 1e-9 || Math.abs(cxx - cyy) > 1e-9) {
    ux = l1 - cyy;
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
  if (ux < -1e-6 || (Math.abs(ux) <= 1e-6 && uy < 0)) {
    ux = -ux;
    uy = -uy;
  }
  const linearity = l2 > 1e-6 ? Math.sqrt(l1 / l2) : l1 > 0 ? 100 : 1;
  return { meanE, meanN, ux, uy, nx: -uy, ny: ux, linearity };
}

function angleBetweenAxesDeg(a, b) {
  const cos = Math.max(-1, Math.min(1, Math.abs(a.ux * b.ux + a.uy * b.uy)));
  return (Math.acos(cos) * 180) / Math.PI;
}

function longitudinalOverlap(ptsA, ptsB, axis) {
  let minA = Infinity, maxA = -Infinity;
  for (let i = 0; i < ptsA.length; i++) {
    const u = (Number(ptsA[i].easting) - axis.meanE) * axis.ux + (Number(ptsA[i].northing) - axis.meanN) * axis.uy;
    if (u < minA) minA = u;
    if (u > maxA) maxA = u;
  }
  let minB = Infinity, maxB = -Infinity;
  for (let i = 0; i < ptsB.length; i++) {
    const u = (Number(ptsB[i].easting) - axis.meanE) * axis.ux + (Number(ptsB[i].northing) - axis.meanN) * axis.uy;
    if (u < minB) minB = u;
    if (u > maxB) maxB = u;
  }
  const overlap = Math.max(0, Math.min(maxA, maxB) - Math.max(minA, minB));
  const minSpan = Math.max(1e-3, Math.min(maxA - minA, maxB - minB));
  return { overlap, ratio: overlap / minSpan, minA, maxA, minB, maxB };
}

function pairOffsetStats(ptsA, ptsB) {
  const dists = [];
  const dzs = [];
  const bothZ = hasValidElevations(ptsA) && hasValidElevations(ptsB);
  let minD = Infinity;
  let maxD = -Infinity;
  for (let i = 0; i < ptsA.length; i++) {
    const np = nearestPointOnPolyline(ptsA[i], ptsB);
    if (!np) continue;
    dists.push(np.dist);
    if (np.dist < minD) minD = np.dist;
    if (np.dist > maxD) maxD = np.dist;
    if (bothZ) dzs.push(Number(ptsA[i].elevation || 0) - np.z);
  }
  for (let i = 0; i < ptsB.length; i++) {
    const np = nearestPointOnPolyline(ptsB[i], ptsA);
    if (!np) continue;
    dists.push(np.dist);
    if (np.dist < minD) minD = np.dist;
    if (np.dist > maxD) maxD = np.dist;
  }
  if (!dists.length) return null;
  const medDist = median(dists);
  const spread = maxD - minD;
  const medDz = bothZ && dzs.length ? median(dzs) : null;
  return { medDist, spread, medDz, bothZ };
}

function lineIntersection2D(a, b) {
  const det = a.ux * b.uy - a.uy * b.ux;
  if (Math.abs(det) < 0.25) return null; // nearly parallel
  const dx = b.meanE - a.meanE;
  const dy = b.meanN - a.meanN;
  const t = (dx * b.uy - dy * b.ux) / det;
  return {
    easting: a.meanE + t * a.ux,
    northing: a.meanN + t * a.uy
  };
}

function minDistToPolylineBounds(pt, poly = []) {
  const np = nearestPointOnPolyline(pt, poly);
  return np ? np.dist : Infinity;
}

function polylineEndpoints(pts = []) {
  if (!pts.length) return [];
  if (pts.length === 1) return [pts[0]];
  return [pts[0], pts[pts.length - 1]];
}

function computeRunningSlopeStats(pts = []) {
  if (pts.length < 2 || !hasValidElevations(pts)) return null;
  let maxSlopePct = 0;
  let steepSeg = null;
  let totalDrop = 0;
  let totalLen = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const hd = computeDistance2D(pts[i], pts[i + 1]);
    if (hd < 1.0) continue;
    const dz = Math.abs(Number(pts[i + 1].elevation || 0) - Number(pts[i].elevation || 0));
    const pct = (dz / hd) * 100;
    totalDrop += dz;
    totalLen += hd;
    if (pct > maxSlopePct) {
      maxSlopePct = pct;
      steepSeg = { p1: pts[i].number, p2: pts[i + 1].number, pct, dz, hd };
    }
  }
  return {
    maxSlopePct,
    avgSlopePct: totalLen > 0 ? (totalDrop / totalLen) * 100 : 0,
    steepSeg
  };
}

function estimateSegmentRadius(pts = []) {
  if (pts.length < 3) return null;
  // Estimate circumradius from first, middle, and last points
  const a = pts[0];
  const b = pts[Math.floor(pts.length / 2)];
  const c = pts[pts.length - 1];
  const ax = Number(a.easting); const ay = Number(a.northing);
  const bx = Number(b.easting); const by = Number(b.northing);
  const cx = Number(c.easting); const cy = Number(c.northing);
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-3) return null;
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
  const r = Math.hypot(ax - ux, ay - uy);
  return Number.isFinite(r) && r > 1 && r < 500 ? r : null;
}

function isCollinearStraight(pts = []) {
  if (pts.length < 3) return true;
  const p0 = pts[0];
  const pN = pts[pts.length - 1];
  const chord = computeDistance2D(p0, pN);
  if (chord < 2) return false;
  let maxDev = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const np = nearestPointOnPolyline(pts[i], [p0, pN]);
    if (np && np.dist > maxDev) maxDev = np.dist;
  }
  return maxDev <= Math.max(0.6, chord * 0.025);
}

// =========================================================
// Contextual Gap Verification (Driveways, Crosswalks, Gates)
// =========================================================

/**
 * Check if a gap between `ptA` and `ptB` on a curb, sidewalk, or fence run
 * is physically explained by a nearby Driveway/Apron, Crosswalk, ADA Ramp, or Gate.
 */
export function explainGapWithContext(ptA, ptB, category, civilRole, contextFeatures = {}) {
  const gapLen = computeDistance2D(ptA, ptB);
  const mid = {
    easting: (Number(ptA.easting) + Number(ptB.easting)) / 2,
    northing: (Number(ptA.northing) + Number(ptB.northing)) / 2
  };
  const searchRadius = Math.max(8, Math.min(28, gapLen * 0.75));
  const seg = [ptA, ptB];

  // 1. Fence gap explained by Gate point/line
  if (category?.id === 'fence') {
    for (const g of contextFeatures.gates || []) {
      const dMid = computeDistance2D(g, mid);
      const dSeg = minDistToPolylineBounds(g, seg);
      if (dMid <= searchRadius || dSeg <= 6) {
        return {
          type: 'gate-break',
          label: `Gate (${g.code || 'GATE'} Pt ${g.number})`,
          reason: `Gap (~${gapLen.toFixed(1)} ft) aligns with Gate ${g.code || 'GATE'} (Pt ${g.number}) — kept open instead of bridging across gate`
        };
      }
    }
    for (const dwy of contextFeatures.driveways || []) {
      const dSeg = minDistToPolylineBounds(mid, dwy.points);
      if (dSeg <= searchRadius * 0.85) {
        return {
          type: 'driveway-break',
          label: `Driveway (${dwy.key})`,
          reason: `Gap (~${gapLen.toFixed(1)} ft) crosses Driveway (${dwy.key}) — fence kept open across vehicle access`
        };
      }
    }
  }

  // 2. Curb or Sidewalk gap explained by Driveway / Apron, Crosswalk, or ADA Ramp
  if (isCurbRole(civilRole) || category?.id === 'sidewalk' || civilRole === 'road-edge') {
    for (const dwy of contextFeatures.driveways || []) {
      const d = minDistToPolylineBounds(mid, dwy.points);
      if (d <= Math.max(10, Math.min(24, gapLen * 0.65))) {
        return {
          type: 'driveway-break',
          label: `Driveway / Apron (${dwy.key})`,
          reason: `Gap (~${gapLen.toFixed(1)} ft) aligns with Driveway / Apron (${dwy.key}) — curb/walk cut preserved`
        };
      }
    }
    for (const xw of contextFeatures.crosswalks || []) {
      const d = minDistToPolylineBounds(mid, xw.points);
      if (d <= Math.max(10, Math.min(24, gapLen * 0.65))) {
        return {
          type: 'crosswalk-break',
          label: `Crosswalk (${xw.key})`,
          reason: `Gap (~${gapLen.toFixed(1)} ft) aligns with Crosswalk (${xw.key}) — crossing kept open`
        };
      }
    }
    for (const rp of contextFeatures.ramps || []) {
      const d = computeDistance2D(rp, mid);
      if (d <= searchRadius) {
        return {
          type: 'ramp-break',
          label: `ADA Ramp (${rp.code || 'RAMP'} Pt ${rp.number})`,
          reason: `Gap (~${gapLen.toFixed(1)} ft) aligns with ADA Curb Ramp (Pt ${rp.number}) — curb drop preserved`
        };
      }
    }
  }

  return null;
}

/**
 * Split a fence chain at any standalone GATE shot sitting squarely inside a fence segment
 * (so a single fence string doesn't draw straight through a gate opening).
 */
export function splitFenceAtGates(orderedPts = [], gatePoints = []) {
  if (orderedPts.length < 2 || !gatePoints.length) {
    return { runs: [orderedPts], gateSplits: [] };
  }
  const runs = [];
  const gateSplits = [];
  let current = [orderedPts[0]];

  for (let i = 0; i < orderedPts.length - 1; i++) {
    const a = orderedPts[i];
    const b = orderedPts[i + 1];
    const segLen = computeDistance2D(a, b);
    let matchedGate = null;

    if (segLen >= 3.0) {
      for (const g of gatePoints) {
        const gNum = Number(g.number);
        if (gNum === Number(a.number) || gNum === Number(b.number)) continue;
        const np = nearestPointOnPolyline(g, [a, b]);
        // Gate sits squarely between endpoints (10%-90% along segment) and within 3.5 ft of line
        if (np && np.t >= 0.08 && np.t <= 0.92 && np.dist <= 3.5) {
          matchedGate = g;
          break;
        }
      }
    }

    if (matchedGate) {
      gateSplits.push({
        ptA: a,
        ptB: b,
        gate: matchedGate,
        gapFt: segLen
      });
      runs.push(current);
      current = [b];
    } else {
      current.push(b);
    }
  }
  runs.push(current);
  return {
    runs: runs.filter((r) => r.length >= 2),
    orphans: runs.filter((r) => r.length === 1).flat(),
    gateSplits
  };
}

// =========================================================
// Contextual Guessing for Unfamiliar Codes
// =========================================================

export function guessUnknownCodeFromContext(points = [], baseCode = '', knownFeatures = []) {
  if (!points || points.length < 2 || !knownFeatures.length) return null;
  const unkAxis = computeAxis(points);

  // Check if perpendicular to a road edge at crosswalk width (6-18 ft)
  const roads = knownFeatures.filter((f) => f.categoryId === 'road' && f.points.length >= 2);
  for (const r of roads) {
    const rAxis = computeAxis(r.points);
    const ang = angleBetweenAxesDeg(unkAxis, rAxis);
    const dMin = Math.min(...points.map((p) => minDistToPolylineBounds(p, r.points)));
    if (ang >= 55 && ang <= 125 && dMin <= 18) {
      return {
        categoryId: 'crosswalk',
        reason: `Shots cross ${r.key} at ~${Math.round(ang)}° — resembles a crosswalk bar, stop bar, or transverse striping.`
      };
    }
    if (ang <= 22) {
      const stats = pairOffsetStats(points, r.points);
      const ov = longitudinalOverlap(points, r.points, rAxis);
      if (stats && stats.medDist >= 0.3 && stats.medDist <= 3.0 && ov.ratio >= 0.35) {
        return {
          categoryId: 'road',
          reason: `Runs parallel ~${stats.medDist.toFixed(1)} ft from ${r.key} — resembles curb, gutter, or edge-of-pavement linework.`
        };
      }
    }
  }

  // Check if parallel to a boundary line (likely fence)
  const boundaries = knownFeatures.filter((f) => f.categoryId === 'boundary' && f.points.length >= 2);
  for (const b of boundaries) {
    const bAxis = computeAxis(b.points);
    const ang = angleBetweenAxesDeg(unkAxis, bAxis);
    if (ang <= 20) {
      const stats = pairOffsetStats(points, b.points);
      if (stats && stats.medDist <= 4.0) {
        return {
          categoryId: 'fence',
          reason: `Straight run ~${stats.medDist.toFixed(1)} ft parallel to Boundary (${b.key}) — resembles a fence or retaining wall.`
        };
      }
    }
  }

  return null;
}

// =========================================================
// Main Civil Engineering & Design Association Analyzer
// =========================================================

function addPropNote(prop, note) {
  if (!prop || !note) return;
  if (!prop.engineeringNotes) prop.engineeringNotes = [];
  if (!prop.engineeringNotes.includes(note)) prop.engineeringNotes.push(note);
  if (!prop.reasons.includes(note)) prop.reasons.push(note);
}

function addPropWarning(prop, warning) {
  if (!prop || !warning) return;
  if (!prop.engineeringWarnings) prop.engineeringWarnings = [];
  if (!prop.engineeringWarnings.includes(warning)) prop.engineeringWarnings.push(warning);
  prop.hasWarning = true;
  if (!prop.reasons.includes(warning)) prop.reasons.push(warning);
}

function setPropProfile(prop, profileLabel) {
  if (!prop || !profileLabel) return;
  if (!prop.designProfile) prop.designProfile = profileLabel;
}

/**
 * Analyze all generated linework proposals + context points using common civil
 * engineering & design standards for roads, sidewalks, crosswalks, curbing, and fencing.
 *
 * Returns an array of structured `designAssociations` insights and annotates
 * proposals in-place with `designProfile`, `engineeringNotes`, `engineeringWarnings`.
 */
export function analyzeCivilDesignAssociations(proposals = [], existingInsights = [], context = {}) {
  const newInsights = [];
  const seenKeys = new Set(existingInsights.map((i) => i.pairKey));

  const pushInsight = (ins) => {
    if (!ins || (ins.pairKey && seenKeys.has(ins.pairKey))) return;
    if (ins.pairKey) seenKeys.add(ins.pairKey);
    newInsights.push(ins);
  };

  // Precompute axis for every linear proposal
  const metaMap = new Map();
  for (const p of proposals) {
    if (!p.points || p.points.length < 2) continue;
    metaMap.set(p.id, {
      axis: computeAxis(p.points),
      endpoints: polylineEndpoints(p.points),
      hasZ: hasValidElevations(p.points),
      medZ: medianElevation(p.points)
    });
  }

  const getProps = (pred) => proposals.filter((p) => metaMap.has(p.id) && pred(p));

  const roadEdges = getProps((p) => p.civilRole === 'road-edge' || p.categoryId === 'road' && !isCurbRole(p.civilRole) && p.civilRole !== 'road-centerline' && p.civilRole !== 'road-shoulder' && p.civilRole !== 'driveway');
  const roadCLs = getProps((p) => p.civilRole === 'road-centerline');
  const shoulders = getProps((p) => p.civilRole === 'road-shoulder');
  const curbs = getProps((p) => isCurbRole(p.civilRole));
  const curbReturns = getProps((p) => p.civilRole === 'curb-return');
  const sidewalks = getProps((p) => p.categoryId === 'sidewalk' && p.civilRole !== 'curb-ramp' && p.civilRole !== 'steps');
  const crosswalks = getProps((p) => p.categoryId === 'crosswalk' || p.civilRole === 'crosswalk');
  const ramps = getProps((p) => p.civilRole === 'curb-ramp');
  const fences = getProps((p) => p.categoryId === 'fence' && p.civilRole !== 'guardrail' && p.civilRole !== 'wall-retaining' && p.civilRole !== 'hedge');
  const guardrails = getProps((p) => p.civilRole === 'guardrail');
  const retainingWalls = getProps((p) => p.civilRole === 'wall-retaining');
  const boundaries = getProps((p) => p.categoryId === 'boundary');
  const buildings = getProps((p) => p.categoryId === 'building');
  const driveways = getProps((p) => p.civilRole === 'driveway');

  const rawRamps = context.ramps || [];
  const rawGates = context.gates || [];

  // ---------------------------------------------------------
  // 1. ROAD CORRIDORS: Classification, Width Band & Crown %
  // ---------------------------------------------------------
  for (const ins of existingInsights) {
    if (ins.type !== 'corridor' || !Number.isFinite(ins.widthFt)) continue;
    const src = (ins.sourceIds || []).map((id) => proposals.find((p) => p.id === id)).filter(Boolean);
    if (src.length < 2) continue;

    if (ins.categoryId === 'road') {
      const band = classifyRoadWidth(ins.widthFt);
      if (band) {
        ins.designClass = band.label;
        const crownNote = checkRoadCrownBetweenEdges(src[0], src[1], roadCLs, metaMap);
        for (const p of src) {
          setPropProfile(p, `${band.label} (${ins.widthFt.toFixed(1)} ft)`);
          if (crownNote) {
            if (crownNote.warning) addPropWarning(p, crownNote.text);
            else addPropNote(p, crownNote.text);
          }
        }
        pushInsight({
          pairKey: `roadsec_${ins.pairKey}`,
          type: 'road-section',
          categoryId: 'road',
          title: `Road Design: ${band.label}`,
          detail: `${src[0].name} ↔ ${src[1].name} • ${ins.widthFt.toFixed(1)} ft pavement width${crownNote ? ` • ${crownNote.short}` : ''}`,
          widthFt: ins.widthFt,
          designClass: band.id,
          sourceIds: src.map((s) => s.id),
          centerlinePoints: null
        });
      }
    } else if (ins.categoryId === 'sidewalk') {
      const band = classifySidewalkWidth(ins.widthFt);
      if (band) {
        ins.designClass = band.label;
        const slopeInfo = checkSidewalkCrossSlope(src[0], src[1], metaMap);
        for (const p of src) {
          setPropProfile(p, `${band.label} (${ins.widthFt.toFixed(1)} ft)`);
          if (band.warn) addPropWarning(p, `Sidewalk width ~${ins.widthFt.toFixed(1)} ft is narrower than ADA 36–42 in. preferred minimum`);
          if (slopeInfo) {
            if (slopeInfo.warning) addPropWarning(p, slopeInfo.text);
            else addPropNote(p, slopeInfo.text);
          }
        }
        pushInsight({
          pairKey: `swdes_${ins.pairKey}`,
          type: 'sidewalk-design',
          categoryId: 'sidewalk',
          title: `Sidewalk Design: ${band.label}`,
          detail: `${src[0].name} ↔ ${src[1].name} • ${ins.widthFt.toFixed(1)} ft wide${slopeInfo ? ` • ${slopeInfo.short}` : ''}`,
          widthFt: ins.widthFt,
          designClass: band.id,
          sourceIds: src.map((s) => s.id),
          centerlinePoints: null
        });
      }
    } else if (ins.categoryId === 'crosswalk') {
      const band = classifyCrosswalkWidth(ins.widthFt);
      if (band) {
        ins.designClass = band.label;
        for (const p of src) {
          setPropProfile(p, `${band.label} (${ins.widthFt.toFixed(1)} ft)`);
          if (band.warn) addPropWarning(p, `Crosswalk width ~${ins.widthFt.toFixed(1)} ft is below MUTCD 6 ft minimum`);
        }
        pushInsight({
          pairKey: `xwdes_${ins.pairKey}`,
          type: 'crosswalk-design',
          categoryId: 'crosswalk',
          title: `Crosswalk Design: ${band.label}`,
          detail: `${src[0].name} ↔ ${src[1].name} • ${ins.widthFt.toFixed(1)} ft crossing width`,
          widthFt: ins.widthFt,
          designClass: band.id,
          sourceIds: src.map((s) => s.id),
          centerlinePoints: null
        });
      }
    }
  }

  // Also check running slope (ADA) for every sidewalk & curb ramp proposal
  for (const sw of sidewalks) {
    const rs = computeRunningSlopeStats(sw.points);
    if (!rs) continue;
    if (rs.maxSlopePct > CIVIL_DESIGN_STANDARDS.sidewalk.adaMaxRunningSlopePct && rs.steepSeg) {
      addPropWarning(
        sw,
        `ADA running slope warning: ${rs.maxSlopePct.toFixed(1)}% between Pt ${rs.steepSeg.p1} & Pt ${rs.steepSeg.p2} (exceeds 8.33% max ramp slope)`
      );
    } else if (rs.maxSlopePct > CIVIL_DESIGN_STANDARDS.sidewalk.rampThresholdPct && rs.steepSeg) {
      addPropNote(
        sw,
        `Ramp-grade running slope (${rs.maxSlopePct.toFixed(1)}%) between Pt ${rs.steepSeg.p1} & Pt ${rs.steepSeg.p2} (ADA ramp zone 5.0–8.33%)`
      );
    }
  }

  // ---------------------------------------------------------
  // 2. CURB & GUTTER ASSEMBLIES (BOC / TC / FC / FL / EOP)
  // ---------------------------------------------------------
  const curbCandidates = [...curbs, ...roadEdges];
  for (let i = 0; i < curbCandidates.length; i++) {
    const a = curbCandidates[i];
    const ma = metaMap.get(a.id);
    for (let j = i + 1; j < curbCandidates.length; j++) {
      const b = curbCandidates[j];
      const mb = metaMap.get(b.id);
      const aIsCurb = isCurbRole(a.civilRole);
      const bIsCurb = isCurbRole(b.civilRole);
      if (!aIsCurb && !bIsCurb) continue;
      if (a.civilRole === b.civilRole && a.baseCode === b.baseCode) continue;

      const ang = angleBetweenAxesDeg(ma.axis, mb.axis);
      if (ang > 22) continue;

      const ov = longitudinalOverlap(a.points, b.points, ma.axis);
      if (ov.ratio < 0.3 && ov.overlap < 12) continue;

      const stats = pairOffsetStats(a.points, b.points);
      if (!stats || stats.medDist > CIVIL_DESIGN_STANDARDS.curb.assemblyWidthMaxFt) continue;
      if (stats.spread > Math.max(1.2, stats.medDist * 0.65)) continue;

      // Identify upper (back/top/face) vs lower (flowline/lip/eop)
      const rank = (r) => ({
        'curb-back': 4,
        'curb-top': 3,
        'curb-face': 2,
        'curb-gutter': 2,
        'curb-drop': 1,
        'curb-lip': 1,
        'curb-flowline': 0,
        'road-edge': 0
      }[r] ?? 1);

      const upper = rank(a.civilRole) >= rank(b.civilRole) ? a : b;
      const lower = upper === a ? b : a;
      const pairKey = `curb_${[upper.id, lower.id].sort().join('|')}`;
      if (seenKeys.has(pairKey)) continue;

      let asmType = 'Curb & Gutter Assembly';
      if (upper.civilRole === 'curb-back' && lower.civilRole === 'curb-top') asmType = 'Curb Head (BOC ↔ TC)';
      else if (upper.civilRole === 'curb-top' && lower.civilRole === 'curb-face') asmType = 'Curb Face (TC ↔ FC)';
      else if ((upper.civilRole === 'curb-face' || upper.civilRole === 'curb-back') && lower.civilRole === 'curb-flowline') asmType = 'Curb & Gutter (Pan + Face)';
      else if (lower.civilRole === 'road-edge' && upper.civilRole === 'curb-flowline') asmType = 'Gutter Pan (FL ↔ EOP)';
      else if (lower.civilRole === 'road-edge') asmType = 'Curb & Pavement Edge';

      let revealStr = '';
      let warningText = null;
      if (stats.bothZ) {
        const dzUpperMinusLower = upper === a ? stats.medDz : -stats.medDz;
        revealStr = ` • ΔZ ${dzUpperMinusLower >= 0 ? '+' : ''}${dzUpperMinusLower.toFixed(2)} ft`;
        if (dzUpperMinusLower < -0.08 && upper.civilRole !== lower.civilRole && rank(upper.civilRole) > rank(lower.civilRole)) {
          warningText = `Curb elevation check: ${upper.codeKey} appears ${Math.abs(dzUpperMinusLower).toFixed(2)} ft LOWER than ${lower.codeKey} (verify curb reveal vs. shot codes)`;
        } else if (dzUpperMinusLower >= CIVIL_DESIGN_STANDARDS.curb.barrierRevealMinFt && dzUpperMinusLower <= CIVIL_DESIGN_STANDARDS.curb.barrierRevealMaxFt) {
          revealStr += ' (barrier curb)';
          setPropProfile(upper, `Barrier Curb (+${dzUpperMinusLower.toFixed(2)} ft reveal)`);
        } else if (dzUpperMinusLower >= CIVIL_DESIGN_STANDARDS.curb.rolledRevealMinFt && dzUpperMinusLower < CIVIL_DESIGN_STANDARDS.curb.barrierRevealMinFt) {
          revealStr += ' (rolled/mountable)';
          setPropProfile(upper, `Rolled Curb (+${dzUpperMinusLower.toFixed(2)} ft reveal)`);
        } else if (Math.abs(dzUpperMinusLower) <= CIVIL_DESIGN_STANDARDS.curb.flushRevealMaxFt && (upper.civilRole === 'curb-back' || upper.civilRole === 'curb-top')) {
          revealStr += ' (flush / curb cut)';
        }
      }

      const detail = `${upper.name} ↔ ${lower.name} • ~${stats.medDist.toFixed(2)} ft offset${revealStr}`;
      addPropNote(upper, `Associated in ${asmType} with ${lower.name} (~${stats.medDist.toFixed(2)} ft${revealStr ? `, ${revealStr.replace(/^\s*•\s*/, '')}` : ''})`);
      addPropNote(lower, `Associated in ${asmType} with ${upper.name} (~${stats.medDist.toFixed(2)} ft)`);
      if (warningText) {
        addPropWarning(upper, warningText);
        addPropWarning(lower, warningText);
      }

      pushInsight({
        pairKey,
        type: 'curb-assembly',
        categoryId: 'road',
        title: asmType,
        detail,
        widthFt: stats.medDist,
        sourceIds: [upper.id, lower.id],
        centerlinePoints: null
      });
    }
  }

  // ---------------------------------------------------------
  // 3. ROAD SHOULDER (SHLD/EOG) ↔ EOP ASSOCIATION
  // ---------------------------------------------------------
  for (const sh of shoulders) {
    const ms = metaMap.get(sh.id);
    for (const re of roadEdges) {
      const mr = metaMap.get(re.id);
      if (angleBetweenAxesDeg(ms.axis, mr.axis) > 20) continue;
      const ov = longitudinalOverlap(sh.points, re.points, mr.axis);
      if (ov.ratio < 0.3 && ov.overlap < 15) continue;
      const stats = pairOffsetStats(sh.points, re.points);
      if (!stats || stats.medDist < 0.5 || stats.medDist > CIVIL_DESIGN_STANDARDS.road.shoulderOffsetMaxFt) continue;
      setPropProfile(sh, `Road Shoulder (${stats.medDist.toFixed(1)} ft wide)`);
      addPropNote(sh, `Runs along ${re.name} as ~${stats.medDist.toFixed(1)} ft shoulder`);
      pushInsight({
        pairKey: `shld_${[sh.id, re.id].sort().join('|')}`,
        type: 'road-section',
        categoryId: 'road',
        title: `Road Shoulder: ${sh.name}`,
        detail: `~${stats.medDist.toFixed(1)} ft offset from ${re.name}`,
        widthFt: stats.medDist,
        sourceIds: [sh.id, re.id],
        centerlinePoints: null
      });
      break;
    }
  }

  // ---------------------------------------------------------
  // 4. SIDEWALK ↔ CURB / ROAD (Attached vs Detached Parkway)
  // ---------------------------------------------------------
  const curbAndEdgeRefs = [...curbs.filter((c) => c.civilRole === 'curb-back' || c.civilRole === 'curb-top' || c.civilRole === 'curb-gutter'), ...roadEdges];
  for (const sw of sidewalks) {
    const msw = metaMap.get(sw.id);
    let bestRef = null;
    let bestDist = Infinity;
    for (const ref of curbAndEdgeRefs) {
      const mref = metaMap.get(ref.id);
      if (angleBetweenAxesDeg(msw.axis, mref.axis) > 22) continue;
      const ov = longitudinalOverlap(sw.points, ref.points, mref.axis);
      if (ov.ratio < 0.25 && ov.overlap < 12) continue;
      const stats = pairOffsetStats(sw.points, ref.points);
      if (!stats || stats.medDist > CIVIL_DESIGN_STANDARDS.sidewalk.parkwayMaxFt) continue;
      if (stats.medDist < bestDist) {
        bestDist = stats.medDist;
        bestRef = { ref, stats };
      }
    }
    if (bestRef) {
      const { ref, stats } = bestRef;
      const isBoc = ref.civilRole === 'curb-back' || ref.civilRole === 'curb-top' || ref.civilRole === 'curb-gutter';
      let styleLabel = '';
      if (isBoc && stats.medDist <= CIVIL_DESIGN_STANDARDS.sidewalk.attachedOffsetMaxFt) {
        styleLabel = 'Attached (Monolithic) Sidewalk';
      } else if (stats.medDist <= CIVIL_DESIGN_STANDARDS.sidewalk.narrowBufferMaxFt) {
        styleLabel = `Narrow-Buffer Sidewalk (${stats.medDist.toFixed(1)} ft strip)`;
      } else {
        styleLabel = `Detached Sidewalk (${stats.medDist.toFixed(1)} ft parkway)`;
      }
      if (!sw.designProfile) setPropProfile(sw, styleLabel);
      addPropNote(sw, `${styleLabel} relative to ${ref.name} (~${stats.medDist.toFixed(1)} ft offset)`);
      pushInsight({
        pairKey: `swcurb_${[sw.id, ref.id].sort().join('|')}`,
        type: 'sidewalk-design',
        categoryId: 'sidewalk',
        title: styleLabel,
        detail: `${sw.name} parallels ${ref.name} (~${stats.medDist.toFixed(1)} ft ${isBoc ? 'behind curb' : 'from pavement edge'})`,
        widthFt: stats.medDist,
        sourceIds: [sw.id, ref.id],
        centerlinePoints: null
      });
    }
  }

  // ---------------------------------------------------------
  // 5. CROSSWALK ↔ ROAD ↔ CURB RAMP / SIDEWALK
  // ---------------------------------------------------------
  const roadLike = [...roadEdges, ...curbs, ...roadCLs];
  for (const xw of crosswalks) {
    const mxw = metaMap.get(xw.id);
    let crossedRoad = null;
    for (const r of roadLike) {
      const mr = metaMap.get(r.id);
      const ang = angleBetweenAxesDeg(mxw.axis, mr.axis);
      const ov = minDistToPolylineBounds(xw.points[Math.floor(xw.points.length / 2)], r.points);
      if (ang >= CIVIL_DESIGN_STANDARDS.crosswalk.perpendicularMinDeg &&
          ang <= CIVIL_DESIGN_STANDARDS.crosswalk.perpendicularMaxDeg &&
          ov <= 35) {
        crossedRoad = { r, ang };
        break;
      }
      // Flag if a crosswalk runs parallel to a road edge (possible lane striping / shot mix-up)
      if (ang <= 20 && ov <= 15 && r.civilRole !== 'road-centerline') {
        addPropWarning(
          xw,
          `Crosswalk "${xw.name}" runs parallel to ${r.name} (~${Math.round(ang)}°) — verify shots aren't mixed with lane striping or connected longitudinally`
        );
      }
    }

    // Check pedestrian ramp / sidewalk connections at both ends of the crosswalk
    const ends = mxw.endpoints;
    let connectedEnds = 0;
    const endLinks = [];
    for (const endPt of ends) {
      const nearSw = sidewalks.find((s) => minDistToPolylineBounds(endPt, s.points) <= CIVIL_DESIGN_STANDARDS.crosswalk.rampConnectMaxFt);
      const nearRampProp = ramps.find((rp) => minDistToPolylineBounds(endPt, rp.points) <= CIVIL_DESIGN_STANDARDS.crosswalk.rampConnectMaxFt);
      const nearRampPt = rawRamps.find((rp) => computeDistance2D(endPt, rp) <= CIVIL_DESIGN_STANDARDS.crosswalk.rampConnectMaxFt);
      if (nearRampProp) {
        connectedEnds++;
        endLinks.push(nearRampProp.name);
      } else if (nearRampPt) {
        connectedEnds++;
        endLinks.push(`${nearRampPt.code || 'RAMP'} Pt ${nearRampPt.number}`);
      } else if (nearSw) {
        connectedEnds++;
        endLinks.push(nearSw.name);
      }
    }

    if (crossedRoad) {
      const linkNote = connectedEnds > 0
        ? `links ${Array.from(new Set(endLinks)).join(' ↔ ')} (${connectedEnds}/2 ends)`
        : 'no nearby sidewalk/ramp tied yet';
      addPropNote(
        xw,
        `Spans ${crossedRoad.r.name} at ~${Math.round(crossedRoad.ang)}° (standard transverse crossing) • ${linkNote}`
      );
      if (!xw.designProfile) setPropProfile(xw, `Transverse Crossing (~${Math.round(crossedRoad.ang)}°)`);
      pushInsight({
        pairKey: `xwr_${xw.id}_${crossedRoad.r.id}`,
        type: 'crosswalk-design',
        categoryId: 'crosswalk',
        title: `Crosswalk Crossing: ${xw.name}`,
        detail: `Crosses ${crossedRoad.r.name} at ~${Math.round(crossedRoad.ang)}° • ${linkNote}`,
        sourceIds: [xw.id, crossedRoad.r.id],
        centerlinePoints: null
      });
    } else if (connectedEnds > 0) {
      addPropNote(xw, `Crosswalk end connects to ${Array.from(new Set(endLinks)).join(', ')}`);
    }
  }

  // ---------------------------------------------------------
  // 6. INTERSECTIONS & CURB RETURNS (Corner Radii)
  // ---------------------------------------------------------
  // Use road centerlines first if available; otherwise unique road/curb edges from different codes/runs
  const corrSources = roadCLs.length >= 2 ? roadCLs : roadEdges.length >= 2 ? roadEdges : curbs;
  const reportedIntersections = [];
  for (let i = 0; i < corrSources.length; i++) {
    const a = corrSources[i];
    const ma = metaMap.get(a.id);
    for (let j = i + 1; j < corrSources.length; j++) {
      const b = corrSources[j];
      if (a.codeKey === b.codeKey && a.categoryId === b.categoryId) {
        // Two parallel edges of the same road won't meet perpendicularly anyway
      }
      const mb = metaMap.get(b.id);
      const ang = angleBetweenAxesDeg(ma.axis, mb.axis);
      if (ang < 55 || ang > 125) continue;
      const ix = lineIntersection2D(ma.axis, mb.axis);
      if (!ix) continue;
      const dA = minDistToPolylineBounds(ix, a.points);
      const dB = minDistToPolylineBounds(ix, b.points);
      if (dA > 45 || dB > 45) continue;

      // Deduplicate nearby intersection reports
      if (reportedIntersections.some((prev) => computeDistance2D(prev, ix) < 55)) continue;
      reportedIntersections.push(ix);

      const ixType = dA < 5 && dB < 5 ? 'Cross / 4-Way Intersection' : 'T-Intersection / Cross Street';
      pushInsight({
        pairKey: `ix_${[a.id, b.id].sort().join('|')}`,
        type: 'intersection',
        categoryId: 'road',
        title: `${ixType} (~${Math.round(ang)}°)`,
        detail: `${a.name} meets ${b.name} near N ${Math.round(ix.northing)}, E ${Math.round(ix.easting)}`,
        sourceIds: [a.id, b.id],
        centerlinePoints: null
      });
    }
  }

  for (const cr of curbReturns) {
    const r = estimateSegmentRadius(cr.points);
    if (r) {
      setPropProfile(cr, `Curb Return (~R${r.toFixed(1)} ft)`);
      addPropNote(cr, `Estimated corner curb return radius ~${r.toFixed(1)} ft`);
    }
  }

  // ---------------------------------------------------------
  // 7. DRIVEWAYS / APRONS ↔ CURB / SIDEWALK CUTS
  // ---------------------------------------------------------
  for (const dwy of driveways) {
    const md = metaMap.get(dwy.id);
    for (const target of [...curbs, ...sidewalks]) {
      const mt = metaMap.get(target.id);
      const ang = angleBetweenAxesDeg(md.axis, mt.axis);
      if (ang < 45 || ang > 135) continue;
      const d = Math.min(
        ...md.endpoints.map((ep) => minDistToPolylineBounds(ep, target.points))
      );
      if (d <= 12) {
        addPropNote(dwy, `Meets ${target.name} (~${Math.round(ang)}°) — typical driveway curb cut / apron transition`);
        pushInsight({
          pairKey: `dwy_${dwy.id}_${target.id}`,
          type: 'driveway-break',
          categoryId: 'road',
          title: `Driveway Apron Tie-In: ${dwy.name}`,
          detail: `Meets ${target.name} at ~${Math.round(ang)}° (do not bridge curb across apron)`,
          sourceIds: [dwy.id, target.id],
          centerlinePoints: null
        });
        break;
      }
    }
  }

  // ---------------------------------------------------------
  // 8. FENCING, GATES, GUARDRAILS & RETAINING WALLS
  // ---------------------------------------------------------
  for (const f of fences) {
    const mf = metaMap.get(f.id);

    // Straightness check (typical fence line runs taut between posts)
    if (f.points.length >= 3 && isCollinearStraight(f.points) && !f.designProfile) {
      setPropProfile(f, `${f.civilRoleLabel || 'Fence'} (Straight Run)`);
    }

    // Fence ↔ Boundary / Property Line offset & encroachment check
    for (const bnd of boundaries) {
      const mb = metaMap.get(bnd.id);
      if (angleBetweenAxesDeg(mf.axis, mb.axis) > 18) continue;
      const ov = longitudinalOverlap(f.points, bnd.points, mb.axis);
      if (ov.ratio < 0.25 && ov.overlap < 12) continue;
      const stats = pairOffsetStats(f.points, bnd.points);
      if (!stats || stats.medDist > CIVIL_DESIGN_STANDARDS.fence.nearBoundaryMaxFt) continue;

      if (stats.medDist <= CIVIL_DESIGN_STANDARDS.fence.onBoundaryMaxFt) {
        addPropNote(f, `Runs essentially ON Boundary line (${bnd.name}, ~${stats.medDist.toFixed(2)} ft offset)`);
        pushInsight({
          pairKey: `fbnd_${f.id}_${bnd.id}`,
          type: 'fence-design',
          categoryId: 'fence',
          title: `Fence on Property Line`,
          detail: `${f.name} tracks ${bnd.name} within ~${stats.medDist.toFixed(2)} ft`,
          widthFt: stats.medDist,
          sourceIds: [f.id, bnd.id],
          centerlinePoints: null
        });
      } else {
        addPropNote(f, `Parallels Boundary (${bnd.name}) at ~${stats.medDist.toFixed(2)} ft offset — check setback / encroachment`);
        pushInsight({
          pairKey: `fbnd_${f.id}_${bnd.id}`,
          type: 'fence-design',
          categoryId: 'fence',
          title: `Fence Parallel to Boundary`,
          detail: `${f.name} sits ~${stats.medDist.toFixed(2)} ft from ${bnd.name}`,
          widthFt: stats.medDist,
          sourceIds: [f.id, bnd.id],
          centerlinePoints: null
        });
      }
      break;
    }

    // Fence ↔ Building corner tie-in check
    for (const bldg of buildings) {
      for (const ep of mf.endpoints) {
        const d = minDistToPolylineBounds(ep, bldg.points);
        if (d <= CIVIL_DESIGN_STANDARDS.fence.buildingTieInMaxFt) {
          addPropNote(
            f,
            `Endpoint Pt ${ep.number} terminates ${d.toFixed(1)} ft from ${bldg.name} (likely return fence tying into structure)`
          );
          break;
        }
      }
    }

    // Gate points sitting near this fence (if not already split inside segment)
    for (const g of rawGates) {
      const dEnd = Math.min(...mf.endpoints.map((ep) => computeDistance2D(ep, g)));
      if (dEnd <= 6.0) {
        addPropNote(f, `Fence ends near Gate (${g.code || 'GATE'} Pt ${g.number}, ~${dEnd.toFixed(1)} ft away)`);
      }
    }
  }

  // Parallel double-fence / fenced alley check
  for (let i = 0; i < fences.length; i++) {
    const a = fences[i];
    const ma = metaMap.get(a.id);
    for (let j = i + 1; j < fences.length; j++) {
      const b = fences[j];
      const mb = metaMap.get(b.id);
      if (angleBetweenAxesDeg(ma.axis, mb.axis) > 15) continue;
      const ov = longitudinalOverlap(a.points, b.points, ma.axis);
      if (ov.ratio < 0.35 && ov.overlap < 15) continue;
      const stats = pairOffsetStats(a.points, b.points);
      if (!stats) continue;
      if (stats.medDist >= 0.4 && stats.medDist <= CIVIL_DESIGN_STANDARDS.fence.doubleFenceMaxFt) {
        pushInsight({
          pairKey: `dfnc_${[a.id, b.id].sort().join('|')}`,
          type: 'fence-design',
          categoryId: 'fence',
          title: `Parallel Double Fence`,
          detail: `${a.name} & ${b.name} run ~${stats.medDist.toFixed(1)} ft apart (possible shared boundary / neighbor fences)`,
          widthFt: stats.medDist,
          sourceIds: [a.id, b.id],
          centerlinePoints: null
        });
      } else if (stats.medDist >= CIVIL_DESIGN_STANDARDS.fence.alleyFenceMinFt && stats.medDist <= CIVIL_DESIGN_STANDARDS.fence.alleyFenceMaxFt) {
        pushInsight({
          pairKey: `afnc_${[a.id, b.id].sort().join('|')}`,
          type: 'fence-design',
          categoryId: 'fence',
          title: `Fenced Corridor / Alley`,
          detail: `${a.name} & ${b.name} form a ~${stats.medDist.toFixed(1)} ft fenced corridor/easement`,
          widthFt: stats.medDist,
          sourceIds: [a.id, b.id],
          centerlinePoints: null
        });
      }
    }
  }

  // Guardrail ↔ Road / Shoulder association
  for (const gr of guardrails) {
    const mgr = metaMap.get(gr.id);
    for (const r of [...shoulders, ...roadEdges, ...curbs]) {
      const mr = metaMap.get(r.id);
      if (angleBetweenAxesDeg(mgr.axis, mr.axis) > 20) continue;
      const ov = longitudinalOverlap(gr.points, r.points, mr.axis);
      if (ov.ratio < 0.25 && ov.overlap < 15) continue;
      const stats = pairOffsetStats(gr.points, r.points);
      if (!stats || stats.medDist > CIVIL_DESIGN_STANDARDS.fence.guardrailRoadOffsetMaxFt) continue;
      setPropProfile(gr, `Roadside Guardrail (~${stats.medDist.toFixed(1)} ft offset)`);
      addPropNote(gr, `Parallels ${r.name} (~${stats.medDist.toFixed(1)} ft offset)`);
      pushInsight({
        pairKey: `gr_${gr.id}_${r.id}`,
        type: 'fence-design',
        categoryId: 'fence',
        title: `Guardrail Alignment`,
        detail: `${gr.name} runs ~${stats.medDist.toFixed(1)} ft off ${r.name}`,
        widthFt: stats.medDist,
        sourceIds: [gr.id, r.id],
        centerlinePoints: null
      });
      break;
    }
  }

  // Retaining wall elevation check
  for (const rw of retainingWalls) {
    const rs = computeRunningSlopeStats(rw.points);
    if (rs && rs.maxSlopePct >= 15 && rs.steepSeg) {
      addPropNote(
        rw,
        `Grade step detected along wall (${rs.steepSeg.dz.toFixed(1)} ft ΔZ between Pt ${rs.steepSeg.p1} & Pt ${rs.steepSeg.p2}) — verify top-of-wall vs. bottom-of-wall shots`
      );
    }
  }

  return newInsights;
}

// =========================================================
// Elevation Engineering Checks (Crown & ADA Cross-Slope)
// =========================================================

function checkRoadCrownBetweenEdges(edgeA, edgeB, roadCLs, metaMap) {
  const ma = metaMap.get(edgeA.id);
  const mb = metaMap.get(edgeB.id);
  if (!ma?.hasZ || !mb?.hasZ) return null;

  // Find a centerline running between the two edges
  for (const cl of roadCLs) {
    const mc = metaMap.get(cl.id);
    if (!mc?.hasZ) continue;
    if (angleBetweenAxesDeg(ma.axis, mc.axis) > 20) continue;
    const statsA = pairOffsetStats(cl.points, edgeA.points);
    const statsB = pairOffsetStats(cl.points, edgeB.points);
    if (!statsA || !statsB || statsA.medDist < 2 || statsB.medDist < 2) continue;

    const avgEdgeZ = (ma.medZ + mb.medZ) / 2;
    const halfWidth = (statsA.medDist + statsB.medDist) / 2;
    const crownDrop = mc.medZ - avgEdgeZ;
    const crownPct = (crownDrop / halfWidth) * 100;

    if (crownDrop < -0.05) {
      return {
        warning: true,
        short: `inverted crown ${crownPct.toFixed(1)}%`,
        text: `Road crown check: Centerline ${cl.name} sits ${Math.abs(crownDrop).toFixed(2)} ft LOWER than edges (${crownPct.toFixed(1)}%) — verify inverted/valley section`
      };
    }
    if (crownPct > CIVIL_DESIGN_STANDARDS.road.maxCrossSlopeWarnPct) {
      return {
        warning: true,
        short: `steep crown ${crownPct.toFixed(1)}%`,
        text: `Road crown check: ${crownPct.toFixed(1)}% cross-slope exceeds typical 1.5–3.0% crown`
      };
    }
    if (crownPct < 0.5) {
      return {
        warning: false,
        short: `flat ${crownPct.toFixed(1)}%`,
        text: `Road crown check: Nearly flat cross-slope (${crownPct.toFixed(1)}%) — typical design crown is 2.0%`
      };
    }
    return {
      warning: false,
      short: `crown ${crownPct.toFixed(1)}%`,
      text: `Normal road crown verified: ${crownPct.toFixed(1)}% from ${cl.name} down to edges`
    };
  }
  return null;
}

function checkSidewalkCrossSlope(edgeA, edgeB, metaMap) {
  const ma = metaMap.get(edgeA.id);
  const mb = metaMap.get(edgeB.id);
  if (!ma?.hasZ || !mb?.hasZ) return null;
  const stats = pairOffsetStats(edgeA.points, edgeB.points);
  if (!stats || stats.medDist < 1.5 || !Number.isFinite(stats.medDz)) return null;
  const pct = (Math.abs(stats.medDz) / stats.medDist) * 100;
  if (pct > CIVIL_DESIGN_STANDARDS.sidewalk.adaMaxCrossSlopePct) {
    return {
      warning: true,
      short: `cross-slope ${pct.toFixed(1)}% ⚠️`,
      text: `ADA cross-slope warning: ~${pct.toFixed(1)}% across sidewalk exceeds 2.0% ADA standard (2.5% tolerance)`
    };
  }
  return {
    warning: false,
    short: `cross-slope ${pct.toFixed(1)}% ✓`,
    text: `ADA cross-slope verified: ~${pct.toFixed(1)}% (within 2.0% standard)`
  };
}
