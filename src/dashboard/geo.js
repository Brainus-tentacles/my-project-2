/**
 * Pure geometry, formatting, and CAD/GIS file-format utilities
 * for the FieldOps Surveying Dashboard.
 */

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function computeDistance2D(p1, p2) {
  const dN = Number(p2.northing) - Number(p1.northing);
  const dE = Number(p2.easting) - Number(p1.easting);
  return Math.hypot(dE, dN);
}

export function computeDistance3D(p1, p2) {
  const dN = Number(p2.northing) - Number(p1.northing);
  const dE = Number(p2.easting) - Number(p1.easting);
  const dZ = Number(p2.elevation || 0) - Number(p1.elevation || 0);
  return Math.hypot(dE, dN, dZ);
}

/**
 * Survey azimuth clockwise from North (0° = N, 90° = E, 180° = S, 270° = W).
 */
export function computeAzimuthDeg(p1, p2) {
  const dN = Number(p2.northing) - Number(p1.northing);
  const dE = Number(p2.easting) - Number(p1.easting);
  if (dN === 0 && dE === 0) return 0;
  let deg = (Math.atan2(dE, dN) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  return deg;
}

/**
 * Formats a clockwise-from-North azimuth into a quadrant bearing string,
 * e.g. `N 42° 15' 30" E`.
 */
export function formatBearing(azimuthDeg) {
  let az = Number(azimuthDeg) % 360;
  if (az < 0) az += 360;

  let ns = 'N';
  let ew = 'E';
  let angle = az;

  if (az <= 90) {
    ns = 'N';
    ew = 'E';
    angle = az;
  } else if (az <= 180) {
    ns = 'S';
    ew = 'E';
    angle = 180 - az;
  } else if (az <= 270) {
    ns = 'S';
    ew = 'W';
    angle = az - 180;
  } else {
    ns = 'N';
    ew = 'W';
    angle = 360 - az;
  }

  let totalSeconds = Math.round(angle * 3600);
  const deg = Math.floor(totalSeconds / 3600);
  totalSeconds -= deg * 3600;
  const min = Math.floor(totalSeconds / 60);
  const sec = totalSeconds - min * 60;

  const pad = (n) => String(n).padStart(2, '0');
  return `${ns} ${deg}° ${pad(min)}' ${pad(sec)}" ${ew}`;
}

export function computePolylineLength(points, closed = false) {
  if (!Array.isArray(points) || points.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    total += computeDistance2D(points[i], points[i + 1]);
  }
  if (closed && points.length >= 3) {
    total += computeDistance2D(points[points.length - 1], points[0]);
  }
  return total;
}

/**
 * Shoelace polygon area formula using (easting, northing) in feet.
 * Returns { sqFt, acres }.
 */
export function computePolygonArea(points) {
  if (!Array.isArray(points) || points.length < 3) {
    return { sqFt: 0, acres: 0 };
  }
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    const x1 = Number(points[i].easting);
    const y1 = Number(points[i].northing);
    const x2 = Number(points[j].easting);
    const y2 = Number(points[j].northing);
    sum += x1 * y2 - x2 * y1;
  }
  const sqFt = Math.abs(sum) / 2;
  return {
    sqFt,
    acres: sqFt / 43560
  };
}

function splitCsvLine(line) {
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
    } else if (ch === ',' && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function inferLayerFromCode(code = '') {
  const c = String(code).toUpperCase();
  if (/\b(BM|CP|CONTROL|TBM|GPS)\b/.test(c)) return 'Control';
  if (/\b(IP|IPF|MON|COR|BNDY|BOUNDARY|PIN|FND)\b/.test(c)) return 'Boundary';
  if (/\b(CL|EP|BOC|CURB|RD|ROAD|SW|ASPH)\b/.test(c)) return 'Road';
  if (/\b(MH|SD|STM|SS|WM|UTIL|CB|INV|VALVE|HYD|POLE|OHW)\b/.test(c)) return 'Utility';
  return 'Topo';
}

/**
 * Parses PNEZD (optional Layer) CSV:
 * Point#,Northing,Easting,Elevation,Description[,Layer]
 * Skips blank lines and an optional header row.
 */
export function parseCsvPoints(text) {
  const lines = String(text || '').split(/\r?\n/);
  const points = [];
  const errors = [];

  lines.forEach((rawLine, idx) => {
    const lineNum = idx + 1;
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    const cols = splitCsvLine(trimmed);
    if (cols.length < 4) {
      errors.push(`Line ${lineNum}: expected at least 4 columns (Pt,N,E,Z[,Desc[,Layer]])`);
      return;
    }

    const firstNum = Number(cols[0]);
    const nVal = Number(cols[1]);
    const eVal = Number(cols[2]);

    // Skip optional header row
    if (idx === 0 && (Number.isNaN(firstNum) || Number.isNaN(nVal) || Number.isNaN(eVal))) {
      return;
    }

    if (!Number.isFinite(firstNum) || !Number.isFinite(nVal) || !Number.isFinite(eVal)) {
      errors.push(`Line ${lineNum}: invalid numeric coordinates`);
      return;
    }

    const zVal = cols[3] !== '' && cols[3] !== undefined ? Number(cols[3]) : 0;
    if (!Number.isFinite(zVal)) {
      errors.push(`Line ${lineNum}: invalid elevation "${cols[3]}"`);
      return;
    }

    const code = (cols[4] ?? '').trim() || 'SHOT';
    const layer = (cols[5] ?? '').trim() || inferLayerFromCode(code);

    points.push({
      number: Math.round(firstNum),
      northing: nVal,
      easting: eVal,
      elevation: zVal,
      code,
      layer
    });
  });

  return { points, errors };
}

function csvCell(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function serializeCsvPoints(points) {
  const header = 'Point,Northing,Easting,Elevation,Description,Layer';
  const rows = (points || [])
    .slice()
    .sort((a, b) => Number(a.number) - Number(b.number))
    .map((p) =>
      [
        p.number,
        Number(p.northing).toFixed(3),
        Number(p.easting).toFixed(3),
        Number(p.elevation || 0).toFixed(3),
        csvCell(p.code || ''),
        csvCell(p.layer || 'Topo')
      ].join(',')
    );
  return [header, ...rows].join('\n');
}

export function serializeGeoJson(project) {
  const points = Array.isArray(project?.points) ? project.points : [];
  const linework = Array.isArray(project?.linework) ? project.linework : [];
  const byNumber = new Map(points.map((p) => [Number(p.number), p]));

  const features = [];

  for (const p of points) {
    features.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [Number(p.easting), Number(p.northing), Number(p.elevation || 0)]
      },
      properties: {
        number: Number(p.number),
        code: p.code || '',
        layer: p.layer || 'Topo',
        northing: Number(p.northing),
        easting: Number(p.easting),
        elevation: Number(p.elevation || 0)
      }
    });
  }

  for (const lw of linework) {
    const resolved = (lw.pointNumbers || [])
      .map((num) => byNumber.get(Number(num)))
      .filter(Boolean);
    if (resolved.length < 2) continue;

    const coords = resolved.map((p) => [
      Number(p.easting),
      Number(p.northing),
      Number(p.elevation || 0)
    ]);
    if (lw.closed && resolved.length >= 3) {
      coords.push([...coords[0]]);
    }

    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: coords
      },
      properties: {
        id: lw.id,
        name: lw.name || 'Linework',
        layer: lw.layer || 'Boundary',
        closed: Boolean(lw.closed),
        pointNumbers: resolved.map((p) => Number(p.number))
      }
    });
  }

  return {
    type: 'FeatureCollection',
    name: project?.name || 'FieldOps Export',
    properties: {
      jobNumber: project?.jobNumber || '',
      datum: project?.datum || 'NAD83 / State Plane'
    },
    features
  };
}

export function parseGeoJson(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch (err) {
    return { points: [], linework: [], errors: [`Invalid JSON: ${err.message}`] };
  }

  const features =
    obj?.type === 'FeatureCollection' && Array.isArray(obj.features)
      ? obj.features
      : obj?.type === 'Feature'
        ? [obj]
        : [];

  if (features.length === 0) {
    return { points: [], linework: [], errors: ['No GeoJSON features found'] };
  }

  const points = [];
  const linework = [];
  const errors = [];
  let autoPt = 1000;

  const findOrAddPoint = (easting, northing, elevation = 0, code = 'GJ', layer = 'Topo') => {
    const existing = points.find(
      (p) => Math.abs(p.easting - easting) < 0.001 && Math.abs(p.northing - northing) < 0.001
    );
    if (existing) return existing.number;
    const num = autoPt++;
    points.push({
      number: num,
      easting: Number(easting),
      northing: Number(northing),
      elevation: Number(elevation || 0),
      code,
      layer
    });
    return num;
  };

  features.forEach((feat, idx) => {
    const geom = feat?.geometry;
    const props = feat?.properties || {};
    if (!geom || !geom.type) {
      errors.push(`Feature ${idx + 1}: missing geometry`);
      return;
    }

    if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
      const [e, n, z = 0] = geom.coordinates;
      const num = Number.isFinite(Number(props.number)) ? Math.round(Number(props.number)) : autoPt++;
      if (num >= autoPt) autoPt = num + 1;
      points.push({
        number: num,
        easting: Number(e),
        northing: Number(n),
        elevation: Number(z || 0),
        code: String(props.code || props.name || 'PT'),
        layer: String(props.layer || inferLayerFromCode(props.code || ''))
      });
    } else if (geom.type === 'LineString' && Array.isArray(geom.coordinates)) {
      let pointNumbers = Array.isArray(props.pointNumbers)
        ? props.pointNumbers.map((x) => Number(x)).filter(Number.isFinite)
        : [];
      let closed = Boolean(props.closed);

      if (pointNumbers.length < 2) {
        const coords = geom.coordinates.filter((c) => Array.isArray(c) && c.length >= 2);
        if (coords.length >= 4) {
          const first = coords[0];
          const last = coords[coords.length - 1];
          if (Math.abs(first[0] - last[0]) < 0.001 && Math.abs(first[1] - last[1]) < 0.001) {
            closed = true;
            coords.pop();
          }
        }
        pointNumbers = coords.map(([e, n, z = 0]) =>
          findOrAddPoint(e, n, z, 'LW', props.layer || 'Boundary')
        );
      }

      if (pointNumbers.length >= 2) {
        linework.push({
          name: String(props.name || `Imported Line ${linework.length + 1}`),
          layer: String(props.layer || 'Boundary'),
          closed,
          pointNumbers
        });
      }
    } else {
      errors.push(`Feature ${idx + 1}: unsupported geometry type "${geom.type}"`);
    }
  });

  return { points, linework, errors };
}

function sanitizeDxfLayer(layer = '0') {
  return String(layer).replace(/[^A-Za-z0-9_-]/g, '_').toUpperCase() || '0';
}

/**
 * Generates a minimal valid ASCII AutoCAD DXF (R2000-style ENTITIES section)
 * containing POINT and LWPOLYLINE entities for the project.
 */
export function serializeDxf(project) {
  const points = Array.isArray(project?.points) ? project.points : [];
  const linework = Array.isArray(project?.linework) ? project.linework : [];
  const byNumber = new Map(points.map((p) => [Number(p.number), p]));

  const lines = [
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$ACADVER',
    '1',
    'AC1015',
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES'
  ];

  for (const p of points) {
    const layer = sanitizeDxfLayer(p.layer || 'POINTS');
    lines.push(
      '0',
      'POINT',
      '8',
      layer,
      '10',
      Number(p.easting).toFixed(4),
      '20',
      Number(p.northing).toFixed(4),
      '30',
      Number(p.elevation || 0).toFixed(4)
    );
    // Add point number text label slightly offset
    lines.push(
      '0',
      'TEXT',
      '8',
      `${layer}_TEXT`,
      '10',
      (Number(p.easting) + 1.5).toFixed(4),
      '20',
      (Number(p.northing) + 1.5).toFixed(4),
      '30',
      Number(p.elevation || 0).toFixed(4),
      '40',
      '2.5',
      '1',
      `${p.number} ${p.code || ''}`.trim()
    );
  }

  for (const lw of linework) {
    const resolved = (lw.pointNumbers || [])
      .map((num) => byNumber.get(Number(num)))
      .filter(Boolean);
    if (resolved.length < 2) continue;

    const layer = sanitizeDxfLayer(lw.layer || 'LINEWORK');
    lines.push(
      '0',
      'LWPOLYLINE',
      '8',
      layer,
      '90',
      String(resolved.length),
      '70',
      lw.closed ? '1' : '0'
    );
    for (const p of resolved) {
      lines.push(
        '10',
        Number(p.easting).toFixed(4),
        '20',
        Number(p.northing).toFixed(4)
      );
    }
  }

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n') + '\n';
}

export function formatNumber(val, decimals = 2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

export function formatRelativeTime(ts) {
  const diff = Date.now() - Number(ts || 0);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
