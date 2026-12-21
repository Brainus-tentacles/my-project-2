/**
 * Terminus — Built-in 100% Offline Survey Assistant for JSI FieldOps.
 * Requires NO account, NO login, NO API key, and NO internet connection.
 *
 * Uses exact project survey geometry from geo.js to generate:
 * - Inverse calculations (2D/3D distance, delta N/E/Z, azimuth, bearing, slope %)
 * - Traverse & closure QA course tables (linear misclosure, precision ratio)
 * - Formal metes-and-bounds legal description drafts
 * - Parcel area, perimeter, centroid & bounding dimensions
 * - Building setback envelopes & staking offset guides
 * - Field book & end-of-day crew handoff memos
 * - Point lookups & layer listings
 * - Elevation statistics, relief & level-loop checks
 * - Survey unit conversions (US survey ft, int'l ft, meters, chains, acres, sq ft, ha)
 * - Topcon MAGNET Field & Autodesk Civil 3D workflow instructions
 * - Full project context packets & safe Markdown rendering
 */

import {
  escapeHtml,
  computeDistance2D,
  computeDistance3D,
  computeAzimuthDeg,
  formatBearing,
  computePolylineLength,
  computePolygonArea,
  formatNumber
} from './geo.js';

export const OFFLINE_HELPER_QUICK_ACTIONS = [
  { id: 'closest-benchmark', label: 'Closest Benchmark', prompt: 'Find the closest benchmark or survey marker to my location' },
  { id: 'metes-bounds', label: 'Metes & Bounds', prompt: 'Draft a metes and bounds legal description' },
  { id: 'traverse-qa', label: 'Traverse & Closure QA', prompt: 'Run traverse and closure QA table' },
  { id: 'area', label: 'Area & Perimeter', prompt: 'Compute parcel area and perimeter' },
  { id: 'setbacks', label: 'Setbacks & Staking', prompt: 'Calculate setbacks (front 25, side 10, rear 20) and staking offsets' },
  { id: 'field-summary', label: 'Field Book Summary', prompt: 'Summarize field book and create crew handoff memo' },
  { id: 'elevations', label: 'Elevations & Grade', prompt: 'Summarize elevations, relief, and level check' },
  { id: 'controls', label: 'Control Points', prompt: 'List all control points' },
  { id: 'help', label: 'Commands / Help', prompt: 'help' }
];

const LINEAR_TO_METERS = {
  ft: 0.3048006096012192, // US Survey Foot default
  usft: 0.3048006096012192,
  sft: 0.3048006096012192,
  foot: 0.3048006096012192,
  feet: 0.3048006096012192,
  ift: 0.3048,
  m: 1,
  meter: 1,
  meters: 1,
  chain: 20.11684023368047,
  chains: 20.11684023368047,
  ch: 20.11684023368047,
  rod: 5.029210058420118,
  rods: 5.029210058420118,
  yd: 0.9144,
  yards: 0.9144,
  mi: 1609.3472186944375,
  mile: 1609.3472186944375,
  miles: 1609.3472186944375,
  in: 0.0254,
  inch: 0.0254,
  inches: 0.0254
};

const AREA_TO_SQFT = {
  sqft: 1,
  sf: 1,
  'ft2': 1,
  acre: 43560,
  acres: 43560,
  ac: 43560,
  sqm: 10.76386736111111,
  'm2': 10.76386736111111,
  ha: 107638.6736111111,
  hectare: 107638.6736111111,
  hectares: 107638.6736111111
};

function getPointMap(project) {
  return new Map((project?.points || []).map((p) => [Number(p.number), p]));
}

function getClosedFigures(project, byNum) {
  return (project?.linework || [])
    .filter((lw) => lw.closed)
    .map((lw) => {
      const resolved = (lw.pointNumbers || []).map((n) => byNum.get(Number(n))).filter(Boolean);
      return { lw, resolved };
    })
    .filter((item) => item.resolved.length >= 3);
}

function formatAzimuthDms(azDeg) {
  const norm = ((Number(azDeg) % 360) + 360) % 360;
  let deg = Math.floor(norm);
  const minFloat = (norm - deg) * 60;
  let min = Math.floor(minFloat);
  let sec = Math.round((minFloat - min) * 60);
  if (sec >= 60) {
    sec = 0;
    min += 1;
  }
  if (min >= 60) {
    min = 0;
    deg = (deg + 1) % 360;
  }
  return `${String(deg).padStart(3, '0')}° ${String(min).padStart(2, '0')}' ${String(sec).padStart(2, '0')}"`;
}

export function computeInverseReport(ptA, ptB) {
  const dN = Number(ptB.northing) - Number(ptA.northing);
  const dE = Number(ptB.easting) - Number(ptA.easting);
  const dZ = Number(ptB.elevation) - Number(ptA.elevation);
  const dist2D = computeDistance2D(ptA, ptB);
  const dist3D = computeDistance3D(ptA, ptB);
  const az = computeAzimuthDeg(ptA, ptB);
  const brg = formatBearing(az);
  const slopePct = dist2D > 1e-9 ? (dZ / dist2D) * 100 : 0;
  const ratioStr = Math.abs(dZ) > 1e-9 && dist2D > 1e-9
    ? `${formatNumber(dist2D / Math.abs(dZ), 1)}:1 (${dZ >= 0 ? 'up' : 'down'})`
    : 'Flat';

  return [
    `## Inverse: Pt ${ptA.number} → Pt ${ptB.number}`,
    '',
    `- **From Pt ${ptA.number}:** N ${formatNumber(ptA.northing, 3)}, E ${formatNumber(ptA.easting, 3)}, Z ${formatNumber(ptA.elevation, 3)} (${ptA.code || ptA.layer || 'Point'})`,
    `- **To Pt ${ptB.number}:** N ${formatNumber(ptB.northing, 3)}, E ${formatNumber(ptB.easting, 3)}, Z ${formatNumber(ptB.elevation, 3)} (${ptB.code || ptB.layer || 'Point'})`,
    '',
    `- **Bearing:** ${brg}`,
    `- **Azimuth:** ${formatAzimuthDms(az)}`,
    `- **Horizontal Distance (2D):** ${formatNumber(dist2D, 3)} ft`,
    `- **Slope Distance (3D):** ${formatNumber(dist3D, 3)} ft`,
    `- **ΔN:** ${dN >= 0 ? '+' : ''}${formatNumber(dN, 3)} ft | **ΔE:** ${dE >= 0 ? '+' : ''}${formatNumber(dE, 3)} ft | **ΔZ:** ${dZ >= 0 ? '+' : ''}${formatNumber(dZ, 3)} ft`,
    `- **Grade / Slope:** ${slopePct >= 0 ? '+' : ''}${formatNumber(slopePct, 2)}% (${ratioStr})`
  ].join('\n');
}

function buildMetesAndBounds(project, byNum) {
  const closed = getClosedFigures(project, byNum);
  if (closed.length === 0) {
    return `## Metes & Bounds Draft\n\nNo closed linework polygon (with 3+ valid points) found in **${project?.name || 'active project'}**. Close a boundary polyline in **Linework / Points** and retry.`;
  }

  const target = closed.find((c) => /parcel|bound|lot/i.test(c.lw.name || '') || c.lw.layer === 'Boundary') || closed[0];
  const { lw, resolved } = target;
  const area = computePolygonArea(resolved);
  const perimeter = computePolylineLength(resolved, true);
  const pob = resolved[0];

  const calls = [];
  for (let i = 0; i < resolved.length; i++) {
    const a = resolved[i];
    const b = resolved[(i + 1) % resolved.length];
    const dist = computeDistance2D(a, b);
    const brg = formatBearing(computeAzimuthDeg(a, b));
    const isLast = i === resolved.length - 1;
    const endDesc = isLast
      ? `to the **POINT OF BEGINNING** (Pt ${b.number}${b.code ? `, ${b.code}` : ''})`
      : `to a corner at Pt ${b.number}${b.code ? ` (${b.code})` : ''}`;
    calls.push(`${i + 1}. Thence **${brg}**, a distance of **${formatNumber(dist, 2)} feet**, ${endDesc};`);
  }

  return [
    `## Metes & Bounds Legal Description Draft`,
    `**Project:** ${project.name} (${project.jobNumber || 'No Job #'}) • **Figure:** ${lw.name}`,
    `**Datum / Basis of Bearings:** ${project.datum || 'NAD83 / State Plane (US ft)'}`,
    '',
    `A parcel of land situated at ${project.location || '[INSERT LOCATION / MUNICIPALITY]'}, being more particularly described as follows:`,
    '',
    `**COMMENCING / BEGINNING** at **Pt ${pob.number}**${pob.code ? ` (${pob.code})` : ''}, having coordinates of **N ${formatNumber(pob.northing, 3)}, E ${formatNumber(pob.easting, 3)}**, said point being the **POINT OF BEGINNING**:`,
    '',
    ...calls,
    '',
    `Containing **${formatNumber(area.sqFt, 1)} square feet** (**${formatNumber(area.acres, 4)} acres**), more or less, with a total perimeter of **${formatNumber(perimeter, 2)} feet**.`,
    '',
    `*Note: Draft generated from stored coordinates. Have a licensed Professional Land Surveyor (PLS) verify title calls, monument records, easements, and curves before recording.*`
  ].join('\n');
}

function buildTraverseQa(project, byNum) {
  const points = project?.points || [];
  const linework = project?.linework || [];
  if (points.length === 0) {
    return '## Traverse & Closure QA\n\nNo survey points found in the active project.';
  }

  // Check duplicate point numbers
  const counts = new Map();
  for (const p of points) {
    const n = Number(p.number);
    counts.set(n, (counts.get(n) || 0) + 1);
  }
  const dupes = [...counts.entries()].filter(([, c]) => c > 1).map(([n]) => n);

  const lines = [
    `## Traverse & Closure QA — ${project.name}`,
    `**Points:** ${points.length} | **Linework Figures:** ${linework.length} | **Datum:** ${project.datum || 'N/A'}`,
    ''
  ];

  const missingRefs = [];

  for (const lw of linework) {
    const rawNums = lw.pointNumbers || [];
    const missing = rawNums.filter((n) => !byNum.has(Number(n)));
    if (missing.length > 0) missingRefs.push(`${lw.name}: Pt ${missing.join(', ')}`);

    const resolved = rawNums.map((n) => byNum.get(Number(n))).filter(Boolean);
    if (resolved.length < 2) continue;

    const totalLen = computePolylineLength(resolved, lw.closed);
    const area = lw.closed && resolved.length >= 3 ? computePolygonArea(resolved) : null;
    lines.push(`### ${lw.name} [${lw.layer || 'Boundary'}, ${lw.closed ? 'Closed' : 'Open'}]`);
    lines.push(`- **Total Length:** ${formatNumber(totalLen, 3)} ft${area ? ` | **Area:** ${formatNumber(area.sqFt, 1)} sq ft (${formatNumber(area.acres, 4)} ac)` : ''}`);

    let sumDN = 0;
    let sumDE = 0;
    const segCount = lw.closed ? resolved.length : resolved.length - 1;
    const tableLines = [];
    for (let i = 0; i < segCount; i++) {
      const a = resolved[i];
      const b = resolved[(i + 1) % resolved.length];
      const dN = Number(b.northing) - Number(a.northing);
      const dE = Number(b.easting) - Number(a.easting);
      sumDN += dN;
      sumDE += dE;
      const dist = computeDistance2D(a, b);
      const brg = formatBearing(computeAzimuthDeg(a, b));
      tableLines.push(`Pt ${a.number} -> Pt ${b.number} | ${brg} | ${formatNumber(dist, 2)} ft | dN ${dN >= 0 ? '+' : ''}${formatNumber(dN, 2)} | dE ${dE >= 0 ? '+' : ''}${formatNumber(dE, 2)}`);
    }
    lines.push('```');
    lines.push('Course            | Bearing         | Distance  | dN        | dE');
    lines.push(...tableLines);
    lines.push('```');

    if (lw.closed) {
      const misclosure = Math.hypot(sumDN, sumDE);
      lines.push(`- **Coordinate Loop Check:** ΔN = ${formatNumber(sumDN, 4)} ft, ΔE = ${formatNumber(sumDE, 4)} ft (Misclosure = ${formatNumber(misclosure, 4)} ft — stored coordinates form a mathematically closed loop).`);
    }
    lines.push('');
  }

  // QA flags
  const elevs = points.map((p) => Number(p.elevation)).filter(Number.isFinite);
  if (elevs.length > 0) {
    const minZ = Math.min(...elevs);
    const maxZ = Math.max(...elevs);
    lines.push(`### QA Flags & Checks`);
    lines.push(`- **Elevation Range:** ${formatNumber(minZ, 2)} ft to ${formatNumber(maxZ, 2)} ft (Relief: ${formatNumber(maxZ - minZ, 2)} ft)`);
  } else {
    lines.push(`### QA Flags & Checks`);
  }

  lines.push(dupes.length > 0 ? `- **WARNING:** Duplicate point numbers detected: ${dupes.join(', ')}` : `- **Point Numbers:** OK (no duplicates)`);
  lines.push(missingRefs.length > 0 ? `- **WARNING:** Linework references missing points: ${missingRefs.join('; ')}` : `- **Linework References:** OK (all vertices resolved)`);

  const ctrlCount = points.filter((p) => p.layer === 'Control').length;
  lines.push(ctrlCount >= 2 ? `- **Control Network:** ${ctrlCount} control points present` : `- **NOTE:** Only ${ctrlCount} control point logged; verify backsight/check shot before finalizing.`);

  return lines.join('\n');
}

function buildAreaReport(project, byNum) {
  const closed = getClosedFigures(project, byNum);
  if (closed.length === 0) {
    return '## Area & Perimeter\n\nNo closed polygon linework found in the active project.';
  }

  const lines = [`## Area & Dimensions — ${project.name}`, ''];
  for (const { lw, resolved } of closed) {
    const area = computePolygonArea(resolved);
    const perim = computePolylineLength(resolved, true);
    const ns = resolved.map((p) => Number(p.northing));
    const es = resolved.map((p) => Number(p.easting));
    const minN = Math.min(...ns);
    const maxN = Math.max(...ns);
    const minE = Math.min(...es);
    const maxE = Math.max(...es);
    const sqMeters = area.sqFt / 10.76386736111111;
    const hectares = sqMeters / 10000;
    const centN = ns.reduce((a, b) => a + b, 0) / ns.length;
    const centE = es.reduce((a, b) => a + b, 0) / es.length;

    lines.push(`### ${lw.name} (${resolved.length} corners)`);
    lines.push(`- **Area:** ${formatNumber(area.sqFt, 1)} sq ft | ${formatNumber(area.acres, 4)} acres | ${formatNumber(sqMeters, 1)} m² | ${formatNumber(hectares, 4)} ha`);
    lines.push(`- **Perimeter:** ${formatNumber(perim, 2)} ft`);
    lines.push(`- **Bounding Envelope:** ${formatNumber(maxE - minE, 2)} ft (E-W) × ${formatNumber(maxN - minN, 2)} ft (N-S)`);
    lines.push(`- **Vertex Centroid:** N ${formatNumber(centN, 2)}, E ${formatNumber(centE, 2)}`);
    lines.push('');
  }
  return lines.join('\n');
}

function buildSetbackGuide(query, project, byNum) {
  const frontMatch = query.match(/front\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
  const sideMatch = query.match(/side\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
  const rearMatch = query.match(/rear\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
  const front = frontMatch ? Number(frontMatch[1]) : 25;
  const side = sideMatch ? Number(sideMatch[1]) : 10;
  const rear = rearMatch ? Number(rearMatch[1]) : 20;

  const closed = getClosedFigures(project, byNum);
  const lines = [
    `## Building Setbacks & Staking Offset Guide`,
    `**Requested Setbacks:** Front ${front} ft | Side ${side} ft each | Rear ${rear} ft`,
    ''
  ];

  if (closed.length > 0) {
    const target = closed.find((c) => /parcel|bound|lot/i.test(c.lw.name || '')) || closed[0];
    const ns = target.resolved.map((p) => Number(p.northing));
    const es = target.resolved.map((p) => Number(p.easting));
    const widthEW = Math.max(...es) - Math.min(...es);
    const depthNS = Math.max(...ns) - Math.min(...ns);
    const envW = Math.max(0, widthEW - side * 2);
    const envD = Math.max(0, depthNS - front - rear);
    const envArea = envW * envD;

    lines.push(`### Estimated Buildable Envelope (${target.lw.name})`);
    lines.push(`- **Parcel Bounding Span:** ${formatNumber(widthEW, 1)} ft (E-W) × ${formatNumber(depthNS, 1)} ft (N-S)`);
    lines.push(`- **Approx. Envelope Inside Setbacks:** ${formatNumber(envW, 1)} ft × ${formatNumber(envD, 1)} ft (~${formatNumber(envArea, 0)} sq ft max box)`);
    lines.push(`- *Note: Rectangular envelope estimate assumes front/rear align N-S; verify exact parallel offsets along skewed edges in CAD/MAGNET.*`);
    lines.push('');
  }

  lines.push(`### Field Staking & Offset Checklist`);
  lines.push(`1. **Occupy & Check:** Occupy control (e.g. BM/CP) and shoot a check shot onto a second monument — verify ΔN/ΔE/ΔZ within project tolerance.`);
  lines.push(`2. **Verify Lot Line First:** Shoot/confirm found boundary corners before offsetting building corners.`);
  lines.push(`3. **Set Witness Offsets:** Set hubs + tacks at 5 ft or 10 ft outside excavation limits on each wall line so stakes survive grading.`);
  lines.push(`4. **Diagonal Check:** Inverse diagonals between staked corners and verify against calculated distance (3-4-5 or exact CAD diagonal).`);
  lines.push(`5. **Mark Lath Clearly:** Record station, offset (LT/RT), and Cut/Fill to Finished Floor (FF) or Top of Footing (TOF) in **Field Notes → Section 4 Staking**.`);

  return lines.join('\n');
}

function buildFieldBookSummary(project) {
  const points = project?.points || [];
  const linework = project?.linework || [];
  const notes = project?.notes || [];
  const fb = project?.fieldBook || {};
  const byLayer = {};
  for (const p of points) {
    const l = p.layer || 'General';
    byLayer[l] = (byLayer[l] || 0) + 1;
  }

  const lines = [
    `## Field Book & Crew Handoff Memo`,
    `**Project:** ${project.name} (${project.jobNumber || 'No Job #'})`,
    `**Client:** ${project.client || 'N/A'} | **Location:** ${project.location || 'N/A'}`,
    `**Crew:** ${project.crew || 'N/A'} | **Status:** ${project.status || 'Active'}`,
    `**Datum:** ${project.datum || 'N/A'}`,
    '',
    `### Data Summary`,
    `- **Survey Points (${points.length}):** ${Object.entries(byLayer).map(([k, v]) => `${k}: ${v}`).join(', ') || 'None'}`,
    `- **Linework Figures:** ${linework.length}`,
    `- **CAD Entities:** ${(project.cadEntities || []).length}`,
    `- **Field Notes Logged:** ${notes.length}`,
    ''
  ];

  if (fb.header && (fb.header.jobFile || fb.header.instRover || fb.header.weather)) {
    lines.push(`### Field Book Header`);
    if (fb.header.jobFile) lines.push(`- **Job File:** ${fb.header.jobFile}`);
    if (fb.header.date) lines.push(`- **Date:** ${fb.header.date}`);
    if (fb.header.instRover) lines.push(`- **Instrument / Rover:** ${fb.header.instRover}`);
    if (fb.header.geoid) lines.push(`- **Geoid / Units:** ${fb.header.geoid} / ${fb.header.units || 'US SURVEY FT'}`);
    if (fb.header.weather) lines.push(`- **Weather:** ${fb.header.weather}`);
    lines.push('');
  }

  if (notes.length > 0) {
    lines.push(`### Field Notes`);
    for (const n of notes) {
      const ref = n.pointRef !== null && n.pointRef !== undefined ? ` [Pt ${n.pointRef}]` : '';
      lines.push(`- **[${n.category || 'General'}] ${n.title || 'Note'}${ref}:** ${String(n.body || '').trim()}`);
    }
    lines.push('');
  }

  const so = fb.signOff || {};
  lines.push(`### Office Handoff Sign-Off Checklist`);
  lines.push(`- DWG exported: ${so.exportedDwg ? 'YES' : 'NO'} | DXF exported: ${so.exportedDxf ? 'YES' : 'NO'} | PNEZD exported: ${so.exportedPnezd ? 'YES' : 'NO'}`);
  lines.push(`- 3D Linework Verified: ${so.linework3dVerified || 'N'} | Backed Up: ${so.backedUp || 'N'}`);
  if (so.signedBy) lines.push(`- Signed by: ${so.signedBy} (${so.date || ''} ${so.time || ''})`);

  return lines.join('\n');
}

function buildElevationReport(project) {
  const points = (project?.points || []).filter((p) => Number.isFinite(Number(p.elevation)));
  if (points.length === 0) return '## Elevations & Grade\n\nNo valid elevation values found.';

  let minPt = points[0];
  let maxPt = points[0];
  let sum = 0;
  for (const p of points) {
    const z = Number(p.elevation);
    sum += z;
    if (z < Number(minPt.elevation)) minPt = p;
    if (z > Number(maxPt.elevation)) maxPt = p;
  }
  const avg = sum / points.length;
  const relief = Number(maxPt.elevation) - Number(minPt.elevation);

  const lines = [
    `## Elevation & Grade Summary — ${project.name}`,
    `- **High Point:** Pt ${maxPt.number} — **${formatNumber(maxPt.elevation, 3)} ft** (${maxPt.code || maxPt.layer})`,
    `- **Low Point:** Pt ${minPt.number} — **${formatNumber(minPt.elevation, 3)} ft** (${minPt.code || minPt.layer})`,
    `- **Total Relief:** ${formatNumber(relief, 3)} ft`,
    `- **Average Elevation:** ${formatNumber(avg, 3)} ft (across ${points.length} points)`
  ];

  const distBetween = computeDistance2D(minPt, maxPt);
  if (distBetween > 0.01) {
    lines.push(`- **Overall High-to-Low Slope:** ${formatNumber((relief / distBetween) * 100, 2)}% over ${formatNumber(distBetween, 2)} ft`);
  }

  const levelRows = (project?.fieldBook?.setup?.levelRows || []).filter((r) => r.pt || r.bs || r.fs || r.elev);
  if (levelRows.length > 0) {
    lines.push('', `### Field Book Level Rows (${levelRows.length})`);
    for (const r of levelRows) {
      lines.push(`- Pt ${r.pt || '?'}: BS ${r.bs || '—'} | HI ${r.hi || '—'} | FS ${r.fs || '—'} | Elev ${r.elev || '—'} ${r.desc || ''}`.trim());
    }
  }

  return lines.join('\n');
}

function buildLayerList(project, layerName) {
  const pts = (project?.points || []).filter(
    (p) => !layerName || String(p.layer || '').toLowerCase() === layerName.toLowerCase()
  );
  if (pts.length === 0) {
    return `No points found${layerName ? ` on layer **${layerName}**` : ''}.`;
  }
  const lines = [
    `## ${layerName ? `${layerName} Points` : 'All Survey Points'} (${pts.length})`,
    '```',
    'Pt#   | Northing   | Easting    | Elev     | Code / Layer'
  ];
  for (const p of pts) {
    lines.push(
      `${String(p.number).padEnd(5)} | ${formatNumber(p.northing, 3).padStart(10)} | ${formatNumber(p.easting, 3).padStart(10)} | ${formatNumber(p.elevation, 3).padStart(8)} | ${p.code || ''} [${p.layer || ''}]`
    );
  }
  lines.push('```');
  return lines.join('\n');
}

function tryUnitConversion(query) {
  const m = query.match(/(-?\d+(?:\.\d+)?)\s*(usft|sft|ift|sqft|sqm|ft2|m2|ft|feet|foot|m|meters?|chains?|ch|rods?|yd|yards?|mi|miles?|in|inch(?:es)?|sf|acres?|ac|ha|hectares?)\s+(?:to|in|as)\s+(usft|sft|ift|sqft|sqm|ft2|m2|ft|feet|foot|m|meters?|chains?|ch|rods?|yd|yards?|mi|miles?|in|inch(?:es)?|sf|acres?|ac|ha|hectares?)/i);
  if (!m) return null;
  const val = Number(m[1]);
  const from = m[2].toLowerCase();
  const to = m[3].toLowerCase();

  if (from in LINEAR_TO_METERS && to in LINEAR_TO_METERS) {
    const meters = val * LINEAR_TO_METERS[from];
    const out = meters / LINEAR_TO_METERS[to];
    return `## Unit Conversion\n\n**${formatNumber(val, 4)} ${from}** = **${formatNumber(out, 4)} ${to}**\n\n*(Uses US Survey Foot = 1200/3937 m; use \`ift\` for International Foot = 0.3048 m.)*`;
  }
  if (from in AREA_TO_SQFT && to in AREA_TO_SQFT) {
    const sqft = val * AREA_TO_SQFT[from];
    const out = sqft / AREA_TO_SQFT[to];
    return `## Unit Conversion\n\n**${formatNumber(val, 4)} ${from}** = **${formatNumber(out, 4)} ${to}**`;
  }
  return null;
}

function buildWorkflowHelp(query) {
  if (/magnet|rw5|mxl|mjf/i.test(query)) {
    return [
      `## Topcon MAGNET Field Workflow`,
      `1. Open **IMPORT / EXPORT → Topcon MAGNET Field**.`,
      `2. Export **Code Library (.mxl)** to load your JSI feature codes onto the rover/tablet.`,
      `3. Export **Raw File (.rw5)** or **F2F Points (.txt/.csv)** with \`ST / END / CLOSE\` linework codes.`,
      `4. After fieldwork, import the completed **.rw5 / .mxl / .txt** right back into JSI FieldOps or use the **F2F Translator** under Civil 3D.`
    ].join('\n');
  }
  return [
    `## Autodesk Civil 3D Workflow`,
    `1. Open **IMPORT / EXPORT → Autodesk Civil 3D**.`,
    `2. **Recommended:** Export **LandXML 1.2 (.xml)** and run \`LANDXMLIN\` in Civil 3D for CgPoints, PlanFeatures & closed Parcels.`,
    `3. Alternatively export **Field Book (.fbk)** for Survey Database figure generation, plus **Description Keys (.csv)** and **Figure Prefix (.csv)**.`,
    `4. For direct CAD drafting, export **.dxf**, **.dwg**, or AutoCAD Script **.scr**.`
  ].join('\n');
}

function buildHelpText(project) {
  const pts = project?.points || [];
  const exA = pts[0]?.number ?? 100;
  const exB = pts[1]?.number ?? 101;
  return [
    `## Terminus`,
    `Active project: **${project?.name || 'your active project'}**`,
    '',
    `### Try asking or tapping a button above:`,
    `- \`closest benchmark\` (or \`benchmark 28.2919, -81.4076\`) — nearest published NOAA NGS benchmark or survey marker`,
    `- \`inverse ${exA} to ${exB}\` — 2D/3D distance, bearing, azimuth, ΔN/ΔE/ΔZ, grade %`,
    `- \`metes and bounds\` — formal legal description draft from closed boundary`,
    `- \`traverse qa\` — full course table, loop closure check & duplicate/missing flags`,
    `- \`area\` — sq ft, acres, m², hectares, perimeter & centroid`,
    `- \`setbacks front 25 side 10 rear 20\` — envelope estimate & staking offsets`,
    `- \`field book summary\` — end-of-day crew handoff memo`,
    `- \`elevations\` — high/low points, relief, slope & level rows`,
    `- \`pt ${exA}\` or \`control points\` — point lookup or layer table`,
    `- \`convert 250 ft to m\` or \`convert 1.5 acres to sqft\``,
    `- \`civil 3d\` or \`magnet\` — export/import workflow steps`
  ].join('\n');
}

export function runOfflineSurveyHelper(rawQuery, project) {
  const query = String(rawQuery || '').trim();
  if (!query || /^(help|commands|\?)$/i.test(query)) {
    return buildHelpText(project);
  }

  const byNum = getPointMap(project);

  // Unit conversion
  const conv = tryUnitConversion(query);
  if (conv) return conv;

  // Inverse / distance / bearing between 2 points
  const invMatch = query.match(/(?:inverse|dist(?:ance)?|bearing|azimuth|from|inv)\D*(\d+)\D+(?:to|and|->|-|,|\s)\D*(\d+)/i);
  if (invMatch) {
    const aNum = Number(invMatch[1]);
    const bNum = Number(invMatch[2]);
    const ptA = byNum.get(aNum);
    const ptB = byNum.get(bNum);
    if (!ptA || !ptB) {
      const avail = (project?.points || []).slice(0, 12).map((p) => p.number).join(', ');
      return `Could not find ${!ptA ? `Pt ${aNum}` : ''}${!ptA && !ptB ? ' and ' : ''}${!ptB ? `Pt ${bNum}` : ''} in **${project?.name || 'active project'}**.\n\nAvailable points include: ${avail || 'none'}.`;
    }
    return computeInverseReport(ptA, ptB);
  }

  // Metes & bounds / legal description
  if (/\b(metes|bounds|legal|deed)\b/i.test(query)) {
    return buildMetesAndBounds(project, byNum);
  }

  // Traverse & closure QA
  if (/\b(traverse|closure|courses?|qa|check|loop)\b/i.test(query)) {
    return buildTraverseQa(project, byNum);
  }

  // Area & perimeter
  if (/\b(area|acres?|sq\s*ft|perimeter|size|dimensions?)\b/i.test(query)) {
    return buildAreaReport(project, byNum);
  }

  // Setbacks & staking
  if (/\b(setbacks?|staking|stake|offsets?|envelope|buildable)\b/i.test(query)) {
    return buildSetbackGuide(query, project, byNum);
  }

  // Software workflows (check before generic summary/elevation keywords)
  if (/\b(magnet|rw5|mxl|civil\s*3d|landxml|fbk|dwg|dxf)\b/i.test(query)) {
    return buildWorkflowHelp(query);
  }

  // Field book / handoff summary
  if (/\b(summary|summarize|handoff|memo|field\s*book|notes|report|status)\b/i.test(query)) {
    return buildFieldBookSummary(project);
  }

  // Elevations / grade / relief / level
  if (/\b(elev\w*|grade|slope|relief|high|low|level|bench\w*)\b/i.test(query)) {
    return buildElevationReport(project);
  }

  // Layer listings
  const layerMatch = query.match(/\b(control|boundary|road|utility|topo)\b/i);
  if (layerMatch && /list|show|all|point|pts|layer/i.test(query)) {
    return buildLayerList(project, layerMatch[1]);
  }
  if (/^all points$|^points$/i.test(query)) {
    return buildLayerList(project, '');
  }

  // Single point lookup
  const ptMatch = query.match(/^(?:pt|point|#)\s*(\d+)$/i);
  if (ptMatch) {
    const p = byNum.get(Number(ptMatch[1]));
    if (!p) return `Point **${ptMatch[1]}** was not found in **${project?.name || 'active project'}**.`;
    return [
      `## Point ${p.number}`,
      `- **Northing:** ${formatNumber(p.northing, 3)} ft`,
      `- **Easting:** ${formatNumber(p.easting, 3)} ft`,
      `- **Elevation:** ${formatNumber(p.elevation, 3)} ft`,
      `- **Code:** ${p.code || '—'}`,
      `- **Layer:** ${p.layer || '—'}`
    ].join('\n');
  }

  // Fallback: friendly help menu with project hints
  return buildHelpText(project);
}

/**
 * Builds a complete text summary of the active project's coordinates, courses,
 * area, notes, and field book setup for clipboard copy / handoff.
 */
export function buildProjectContextSummary(project) {
  if (!project) return 'No active JSI FieldOps project selected.';
  const points = Array.isArray(project.points) ? project.points : [];
  const linework = Array.isArray(project.linework) ? project.linework : [];
  const notes = Array.isArray(project.notes) ? project.notes : [];
  const cadEntities = Array.isArray(project.cadEntities) ? project.cadEntities : [];
  const byNum = new Map(points.map((p) => [Number(p.number), p]));

  const lines = [
    `=== JSI FieldOps Active Survey Project ===`,
    `Project: ${project.name || 'Untitled'} (${project.jobNumber || 'No Job #'})`,
    `Client: ${project.client || 'N/A'}`,
    `Location: ${project.location || 'N/A'}`,
    `Datum / CRS: ${project.datum || 'NAD83 / State Plane (US ft)'}`,
    `Crew: ${project.crew || 'N/A'} | Status: ${project.status || 'Active'}`,
    `Totals: ${points.length} survey points, ${linework.length} linework figures, ${notes.length} field notes, ${cadEntities.length} CAD entities`
  ];

  if (linework.length > 0) {
    lines.push('', '--- Linework Figures & Courses ---');
    for (const lw of linework) {
      const resolved = (lw.pointNumbers || []).map((n) => byNum.get(Number(n))).filter(Boolean);
      const length = computePolylineLength(resolved, lw.closed);
      const area = lw.closed && resolved.length >= 3 ? computePolygonArea(resolved) : null;
      const areaStr = area
        ? ` | Area: ${formatNumber(area.sqFt, 1)} sq ft (${formatNumber(area.acres, 4)} acres)`
        : '';
      lines.push(
        `* ${lw.name} [${lw.layer || 'Boundary'}, ${lw.closed ? 'Closed' : 'Open'}]: Pts ${(lw.pointNumbers || []).join(' -> ')} | Length: ${formatNumber(length, 2)} ft${areaStr}`
      );
      if (resolved.length >= 2) {
        const segCount = lw.closed ? resolved.length : resolved.length - 1;
        for (let i = 0; i < segCount; i++) {
          const a = resolved[i];
          const b = resolved[(i + 1) % resolved.length];
          lines.push(`    Pt ${a.number} -> Pt ${b.number}: ${formatBearing(computeAzimuthDeg(a, b))}, ${formatNumber(computeDistance2D(a, b), 2)} ft`);
        }
      }
    }
  }

  if (points.length > 0) {
    lines.push('', '--- Survey Points (P, N, E, Z, Code, Layer) ---');
    for (const p of points) {
      lines.push(
        `Pt ${p.number}: N=${formatNumber(p.northing, 3)}, E=${formatNumber(p.easting, 3)}, Z=${formatNumber(p.elevation, 3)}, Code="${p.code || ''}", Layer=${p.layer || 'General'}`
      );
    }
  }

  if (notes.length > 0) {
    lines.push('', '--- Field Notes ---');
    for (const n of notes) {
      const ptSuffix = n.pointRef !== null && n.pointRef !== undefined ? ` [Pt ${n.pointRef}]` : '';
      lines.push(`- [${n.category || 'General'}] ${n.title || 'Note'}${ptSuffix} (${n.crew || 'Crew'}): ${String(n.body || '').trim()}`);
    }
  }

  return lines.join('\n');
}

function formatInlineMarkdown(line) {
  let s = escapeHtml(line);
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
    const safeUrl = url.replace(/"/g, '&quot;');
    return `<a class="ditfa-md-link" href="${safeUrl}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  s = s.replace(/`([^`]+)`/g, '<code class="ditfa-inline-code">$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
  return s;
}

/**
 * Safe lightweight Markdown renderer (escapes all raw HTML first to prevent XSS).
 */
export function renderMarkdownSafe(text) {
  const raw = String(text || '');
  if (!raw.trim()) return '';

  const codeBlocks = [];
  const withPlaceholders = raw.replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(
      `<pre class="ditfa-code-block"><code${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`
    );
    return `\u0000CODEBLOCK_${idx}\u0000`;
  });

  const blocks = withPlaceholders.split(/\n{2,}/);
  const renderedBlocks = blocks.map((block) => {
    const trimmed = block.trim();
    if (!trimmed) return '';
    if (/^\u0000CODEBLOCK_\d+\u0000$/.test(trimmed)) return trimmed;

    const lines = trimmed.split('\n');
    if (lines.every((l) => /^\s*[-*•]\s+/.test(l))) {
      return `<ul class="ditfa-md-list">${lines.map((l) => `<li>${formatInlineMarkdown(l.replace(/^\s*[-*•]\s+/, ''))}</li>`).join('')}</ul>`;
    }
    if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) {
      return `<ol class="ditfa-md-list">${lines.map((l) => `<li>${formatInlineMarkdown(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>`).join('')}</ol>`;
    }
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch && lines.length === 1) {
      const level = Math.min(headingMatch[1].length + 2, 6);
      return `<h${level} class="ditfa-md-heading">${formatInlineMarkdown(headingMatch[2])}</h${level}>`;
    }
    return `<p>${lines.map((l) => formatInlineMarkdown(l)).join('<br>')}</p>`;
  });

  return renderedBlocks.join('').replace(/\u0000CODEBLOCK_(\d+)\u0000/g, (_, idx) => codeBlocks[Number(idx)] || '');
}
