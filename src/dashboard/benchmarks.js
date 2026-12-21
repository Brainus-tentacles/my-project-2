/**
 * Published Benchmark & Survey Marker Lookup (NOAA NGS Datasheets Feature Service).
 * Uses ArcGIS Online CORS-enabled REST endpoint — free, no API key required.
 */

import { formatBearing, formatNumber } from './geo.js';

export const US_SURVEY_FOOT_IN_METERS = 0.3048006096012192;
export const METERS_PER_MILE = 1609.344;
export const EARTH_RADIUS_METERS = 6371008.8;

export const NGS_FEATURE_QUERY_URL =
  'https://services2.arcgis.com/C8EMgrsFcRFL6LrL/arcgis/rest/services/NGS_Datasheets_Feature_Service/FeatureServer/1/query';

const NGS_OUT_FIELDS = [
  'PID',
  'NAME',
  'CORS_ID',
  'STATE',
  'COUNTY',
  'QUAD',
  'DEC_LAT',
  'DEC_LON',
  'ELLIP_HT',
  'ORTHO_HT',
  'VERT_DATUM',
  'VERT_ORDER',
  'VERT_CLASS',
  'VERT_SRCE',
  'POS_DATUM',
  'DATUM_TAG',
  'POS_ORDER',
  'POS_SRCE',
  'GEOID_HT',
  'GEOID_MOD',
  'SPC_ZONE',
  'SPC_NORTH',
  'SPC_EAST',
  'STABILITY',
  'LAST_RECV',
  'LAST_COND',
  'MARKER',
  'SETTING',
  'STAMPING',
  'DATA_SRCE'
].join(',');

const SEARCH_RADII_METERS = [1200, 3500, 12000, 48000];

function cleanStr(val) {
  if (val === null || val === undefined) return '';
  const s = String(val).trim();
  return s;
}

function parseOptionalNumber(val) {
  const s = cleanStr(val);
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function metersToUsSurveyFeet(meters) {
  if (!Number.isFinite(Number(meters))) return null;
  return Number(meters) / US_SURVEY_FOOT_IN_METERS;
}

/**
 * Great-circle distance between two WGS84 lat/lon coordinates in meters.
 */
export function haversineDistanceMeters(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (Number(d) * Math.PI) / 180;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dPhi = toRad(lat2 - lat1);
  const dLambda = toRad(lon2 - lon1);
  const sinPhi = Math.sin(dPhi / 2);
  const sinLam = Math.sin(dLambda / 2);
  const a = sinPhi * sinPhi + Math.cos(phi1) * Math.cos(phi2) * sinLam * sinLam;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_METERS * c;
}

/**
 * Initial forward azimuth clockwise from True North (0° = N, 90° = E, 180° = S, 270° = W).
 */
export function initialBearingDeg(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (Number(d) * Math.PI) / 180;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lon2 - lon1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const brng = (Math.atan2(y, x) * 180) / Math.PI;
  return ((brng % 360) + 360) % 360;
}

/**
 * Returns true if a chat prompt is asking to locate a nearby published benchmark / survey marker.
 */
export function isBenchmarkQuery(rawQuery) {
  const q = String(rawQuery || '').trim();
  if (!q) return false;
  if (/\b(benchmarks?|survey\s*markers?|monuments?|brass\s*disks?|ngs\s*(?:mark|station|data\s*sheet)?|geodetic\s*(?:mark|control)|cors\s*station|bm\s+near)\b/i.test(q)) {
    return true;
  }
  if (/\b(closest|nearest|find)\b.*\b(bm|marker|mark|monument|benchmark)\b/i.test(q)) {
    return true;
  }
  return false;
}

/**
 * Attempts to parse a WGS84 decimal latitude/longitude pair from user text.
 * Supports examples like:
 * - "28.2919, -81.4076"
 * - "benchmark 28.2919 -81.4076"
 * - "lat 28.2919 lon -81.4076"
 * - "28.2919°N, 81.4076°W"
 */
export function parseLatLonQuery(rawQuery) {
  const text = String(rawQuery || '').trim();
  if (!text) return null;

  // Labeled form: lat ... lon ...
  const labeled = text.match(/lat(?:itude)?\s*[:=]?\s*(-?\d+(?:\.\d+)?)\s*°?\s*([NS])?[,;\s]+lon(?:gitude)?\s*[:=]?\s*(-?\d+(?:\.\d+)?)\s*°?\s*([EW])?/i);
  if (labeled) {
    let lat = Number(labeled[1]);
    let lon = Number(labeled[3]);
    if (labeled[2]?.toUpperCase() === 'S') lat = -Math.abs(lat);
    if (labeled[2]?.toUpperCase() === 'N') lat = Math.abs(lat);
    if (labeled[4]?.toUpperCase() === 'W') lon = -Math.abs(lon);
    if (labeled[4]?.toUpperCase() === 'E') lon = Math.abs(lon);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      return { lat, lon };
    }
  }

  // Pair form: two decimal numbers with optional hemisphere letters
  const pair = text.match(/(-?\d{1,2}\.\d+)\s*°?\s*([NS])?\s*[,;\s]\s*(-?\d{1,3}\.\d+)\s*°?\s*([EW])?/i);
  if (pair) {
    let lat = Number(pair[1]);
    let lon = Number(pair[3]);
    if (pair[2]?.toUpperCase() === 'S') lat = -Math.abs(lat);
    if (pair[2]?.toUpperCase() === 'N') lat = Math.abs(lat);
    if (pair[4]?.toUpperCase() === 'W') lon = -Math.abs(lon);
    if (pair[4]?.toUpperCase() === 'E') lon = Math.abs(lon);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      return { lat, lon };
    }
  }

  return null;
}

export function classifyRecoveryCondition(lastCond) {
  const c = cleanStr(lastCond).toUpperCase();
  if (!c) return 'unknown';
  if (/DESTROYED|NOT FOUND|MISSING|REMOVED|LOST/.test(c)) return 'missing';
  if (/POOR|DISTURBED|DAMAGED|TILTING|UNSTABLE/.test(c)) return 'poor';
  if (/GOOD|EXCELLENT|SATISFACTORY|FOUND|RECOVERED/.test(c)) return 'good';
  return 'unknown';
}

function formatLastReceived(raw) {
  const s = cleanStr(raw);
  if (/^\d{8}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return s;
}

function buildDatasheetUrl(pid, rawUrl) {
  const cleanPid = cleanStr(pid);
  const src = cleanStr(rawUrl);
  if (src) {
    return src.replace(/^http:\/\//i, 'https://');
  }
  if (cleanPid) {
    return `https://geodesy.noaa.gov/cgi-bin/ds_mark.prl?PidBox=${encodeURIComponent(cleanPid)}`;
  }
  return '';
}

export function normalizeNgsFeature(feature, originLat, originLon) {
  const a = feature?.attributes || {};
  const geom = feature?.geometry || {};
  const lat = parseOptionalNumber(a.DEC_LAT) ?? (Number.isFinite(Number(geom.y)) ? Number(geom.y) : null);
  const lon = parseOptionalNumber(a.DEC_LON) ?? (Number.isFinite(Number(geom.x)) ? Number(geom.x) : null);
  if (lat === null || lon === null) return null;

  const pid = cleanStr(a.PID);
  const name = cleanStr(a.NAME) || pid || 'Unnamed Mark';
  const distanceM = haversineDistanceMeters(originLat, originLon, lat, lon);
  const distanceFt = metersToUsSurveyFeet(distanceM);
  const distanceMi = distanceM / METERS_PER_MILE;
  const bearingDeg = initialBearingDeg(originLat, originLon, lat, lon);
  const bearingText = formatBearing(bearingDeg);

  const orthoHtM = parseOptionalNumber(a.ORTHO_HT);
  const orthoHtFt = orthoHtM !== null ? metersToUsSurveyFeet(orthoHtM) : null;
  const ellipHtM = parseOptionalNumber(a.ELLIP_HT);
  const ellipHtFt = ellipHtM !== null ? metersToUsSurveyFeet(ellipHtM) : null;
  const geoidHtM = parseOptionalNumber(a.GEOID_HT);

  const spcNorthM = parseOptionalNumber(a.SPC_NORTH);
  const spcEastM = parseOptionalNumber(a.SPC_EAST);
  const spcNorthFt = spcNorthM !== null ? metersToUsSurveyFeet(spcNorthM) : null;
  const spcEastFt = spcEastM !== null ? metersToUsSurveyFeet(spcEastM) : null;

  const lastCond = cleanStr(a.LAST_COND);
  const conditionStatus = classifyRecoveryCondition(lastCond);
  const posDatum = [cleanStr(a.POS_DATUM), cleanStr(a.DATUM_TAG)].filter(Boolean).join('');
  const vertOrder = cleanStr(a.VERT_ORDER);
  const vertClass = cleanStr(a.VERT_CLASS);
  const orderParts = [];
  if (cleanStr(a.POS_ORDER)) orderParts.push(`Hz ${cleanStr(a.POS_ORDER)}`);
  if (vertOrder) {
    orderParts.push(`Vt Order ${vertOrder}${vertClass && vertClass !== '0' ? ` Class ${vertClass}` : ''}`);
  }

  return {
    pid,
    name,
    corsId: cleanStr(a.CORS_ID),
    state: cleanStr(a.STATE),
    county: cleanStr(a.COUNTY),
    quad: cleanStr(a.QUAD),
    lat,
    lon,
    distanceM,
    distanceFt,
    distanceMi,
    bearingDeg,
    bearingText,
    orthoHtM,
    orthoHtFt,
    vertDatum: cleanStr(a.VERT_DATUM),
    vertSource: cleanStr(a.VERT_SRCE),
    ellipHtM,
    ellipHtFt,
    geoidHtM,
    geoidModel: cleanStr(a.GEOID_MOD),
    posDatum,
    posSource: cleanStr(a.POS_SRCE),
    orderSummary: orderParts.join(' • '),
    spcZone: cleanStr(a.SPC_ZONE),
    spcNorthFt,
    spcEastFt,
    stability: cleanStr(a.STABILITY),
    lastRecv: formatLastReceived(a.LAST_RECV),
    lastCond,
    conditionStatus,
    marker: cleanStr(a.MARKER).replace(/^[A-Z0-9]+\s*=\s*/i, ''),
    setting: cleanStr(a.SETTING).replace(/^[A-Z0-9]+\s*=\s*/i, ''),
    stamping: cleanStr(a.STAMPING),
    datasheetUrl: buildDatasheetUrl(pid, a.DATA_SRCE),
    mapsUrl: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${lat},${lon}`)}`
  };
}

/**
 * Sorts normalized benchmarks by distance, putting usable marks (not missing/destroyed)
 * ahead of missing/destroyed ones unless `includeMissing` is true.
 */
export function rankBenchmarks(benchmarks, { includeMissing = false, limit = 5 } = {}) {
  const sorted = [...(benchmarks || [])]
    .filter(Boolean)
    .sort((a, b) => a.distanceM - b.distanceM);

  const usable = sorted.filter((b) => b.conditionStatus !== 'missing');
  const pool = includeMissing || usable.length === 0 ? sorted : usable;
  const results = pool.slice(0, limit);
  const closest = results[0] || null;
  const skippedMissingCount = !includeMissing && usable.length > 0 && closest
    ? sorted.filter((b) => b.conditionStatus === 'missing' && b.distanceM < closest.distanceM).length
    : 0;

  return {
    closest,
    benchmarks: results,
    totalFound: sorted.length,
    usableCount: usable.length,
    skippedMissingCount
  };
}

export function buildNgsQueryUrl(lat, lon, radiusMeters, recordCount = 250) {
  const params = new URLSearchParams({
    where: '1=1',
    geometry: `${Number(lon)},${Number(lat)}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    distance: String(Math.round(radiusMeters)),
    units: 'esriSRUnit_Meter',
    outFields: NGS_OUT_FIELDS,
    outSR: '4326',
    returnGeometry: 'true',
    resultRecordCount: String(recordCount),
    f: 'json'
  });
  return `${NGS_FEATURE_QUERY_URL}?${params.toString()}`;
}

/**
 * Queries NOAA's NGS Datasheets Feature Service with an auto-expanding radius
 * to return the closest published benchmarks / survey markers to `(lat, lon)`.
 */
export async function findClosestBenchmarks({
  lat,
  lon,
  fetchFn = globalThis.fetch,
  includeMissing = false,
  limit = 5,
  signal
} = {}) {
  const originLat = Number(lat);
  const originLon = Number(lon);
  if (!Number.isFinite(originLat) || !Number.isFinite(originLon)) {
    throw new Error('Invalid latitude/longitude coordinates.');
  }
  if (typeof fetchFn !== 'function') {
    throw new Error('Network fetch is unavailable in this environment.');
  }

  let bestFeatures = [];
  let searchRadiusM = SEARCH_RADII_METERS[0];

  for (const radiusM of SEARCH_RADII_METERS) {
    searchRadiusM = radiusM;
    const res = await fetchFn(buildNgsQueryUrl(originLat, originLon, radiusM, 250), { signal });
    if (!res || !res.ok) {
      throw new Error(`NGS lookup failed (${res?.status || 'network error'}).`);
    }
    const payload = await res.json();
    if (payload?.error) {
      throw new Error(payload.error.message || 'NGS service returned an error.');
    }

    let features = Array.isArray(payload?.features) ? payload.features : [];

    // In very dense urban cores, tighten the radius once so we don't miss closer marks due to transfer cap
    if (radiusM === SEARCH_RADII_METERS[0] && payload?.exceededTransferLimit) {
      try {
        const tightRes = await fetchFn(buildNgsQueryUrl(originLat, originLon, 400, 250), { signal });
        if (tightRes?.ok) {
          const tightPayload = await tightRes.json();
          const tightFeatures = Array.isArray(tightPayload?.features) ? tightPayload.features : [];
          if (tightFeatures.length > 0) {
            const seen = new Set(tightFeatures.map((f) => cleanStr(f?.attributes?.PID)));
            features = [...tightFeatures, ...features.filter((f) => !seen.has(cleanStr(f?.attributes?.PID)))];
            searchRadiusM = 400;
          }
        }
      } catch {
        // Keep the initial feature set if the tighten pass fails
      }
    }

    bestFeatures = features;
    const normalized = features.map((f) => normalizeNgsFeature(f, originLat, originLon)).filter(Boolean);
    const usableCount = normalized.filter((b) => b.conditionStatus !== 'missing').length;
    if (includeMissing ? normalized.length >= limit : usableCount >= limit) {
      break;
    }
  }

  const dedupedMap = new Map();
  for (const f of bestFeatures) {
    const norm = normalizeNgsFeature(f, originLat, originLon);
    if (!norm) continue;
    const key = norm.pid || `${norm.name}:${norm.lat.toFixed(6)}:${norm.lon.toFixed(6)}`;
    if (!dedupedMap.has(key) || norm.distanceM < dedupedMap.get(key).distanceM) {
      dedupedMap.set(key, norm);
    }
  }

  const ranked = rankBenchmarks([...dedupedMap.values()], { includeMissing, limit });
  return {
    origin: { lat: originLat, lon: originLon },
    searchRadiusM,
    searchRadiusMi: searchRadiusM / METERS_PER_MILE,
    source: 'NOAA NGS Datasheets',
    ...ranked
  };
}

/**
 * Requests the device's current GPS position with user-friendly error messages.
 */
export function getCurrentPosition({
  geolocation = typeof navigator !== 'undefined' ? navigator.geolocation : null,
  enableHighAccuracy = true,
  timeout = 15000,
  maximumAge = 30000
} = {}) {
  return new Promise((resolve, reject) => {
    if (!geolocation || typeof geolocation.getCurrentPosition !== 'function') {
      reject(new Error('GPS location is not available on this device or browser.'));
      return;
    }
    geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracyM: pos.coords.accuracy
        });
      },
      (err) => {
        if (err?.code === 1) {
          reject(new Error('Location permission denied. Allow location access or enter lat/lon manually.'));
        } else if (err?.code === 2) {
          reject(new Error('GPS location unavailable right now. Enter lat/lon manually.'));
        } else if (err?.code === 3) {
          reject(new Error('GPS request timed out. Retry or enter lat/lon manually.'));
        } else {
          reject(new Error(err?.message || 'Could not determine current location.'));
        }
      },
      { enableHighAccuracy, timeout, maximumAge }
    );
  });
}

export function formatDistanceLabel(bm) {
  if (!bm || !Number.isFinite(bm.distanceM)) return '—';
  if (bm.distanceMi < 0.5) {
    return `${formatNumber(bm.distanceFt, 0)} ft (${formatNumber(bm.distanceMi, 2)} mi)`;
  }
  return `${formatNumber(bm.distanceMi, 2)} mi (${formatNumber(bm.distanceFt, 0)} ft)`;
}

/**
 * Builds a clean Markdown summary of benchmark results for Copy, Field Notes & Messenger.
 */
export function formatBenchmarkMarkdownReport(result) {
  const { origin, benchmarks = [], searchRadiusMi = 0, skippedMissingCount = 0 } = result || {};
  const originStr = origin
    ? `${origin.lat.toFixed(5)}°, ${origin.lon.toFixed(5)}°`
    : 'current location';

  if (benchmarks.length === 0) {
    return [
      `## Closest Benchmarks`,
      `No published NOAA NGS benchmarks or survey markers found within **${formatNumber(searchRadiusMi, 1)} mi** of ${originStr}.`,
      '',
      `*Coverage includes the United States and US territories.*`
    ].join('\n');
  }

  const lines = [
    `## Closest Benchmarks (${benchmarks.length})`,
    `**From:** ${originStr} • **Source:** NOAA NGS Datasheets`
  ];

  if (skippedMissingCount > 0) {
    lines.push(`*Skipped ${skippedMissingCount} closer mark${skippedMissingCount === 1 ? '' : 's'} reported as not found / destroyed.*`);
  }
  lines.push('');

  benchmarks.forEach((bm, idx) => {
    const title = `${idx + 1}. **${bm.name}**${bm.pid ? ` (PID \`${bm.pid}\`)` : ''}${bm.corsId ? ` • CORS \`${bm.corsId}\`` : ''}`;
    lines.push(title);
    lines.push(`- **Distance:** ${formatDistanceLabel(bm)} • **Bearing:** ${bm.bearingText}`);
    if (bm.orthoHtFt !== null) {
      lines.push(`- **Elevation:** ${formatNumber(bm.orthoHtFt, 2)} ft (${formatNumber(bm.orthoHtM, 3)} m)${bm.vertDatum ? ` ${bm.vertDatum}` : ''}${bm.orderSummary ? ` • ${bm.orderSummary}` : ''}`);
    } else if (bm.orderSummary) {
      lines.push(`- **Order:** ${bm.orderSummary}`);
    }
    const statusParts = [];
    if (bm.lastCond) statusParts.push(bm.lastCond);
    if (bm.lastRecv) statusParts.push(`last seen ${bm.lastRecv}`);
    if (statusParts.length > 0) lines.push(`- **Condition:** ${statusParts.join(' • ')}`);
    const descParts = [bm.marker, bm.setting].filter(Boolean);
    if (descParts.length > 0) lines.push(`- **Monument:** ${descParts.join(' — ')}`);
    if (bm.spcNorthFt !== null && bm.spcEastFt !== null) {
      lines.push(`- **State Plane (${bm.spcZone || 'SPC'}):** N ${formatNumber(bm.spcNorthFt, 2)} ft, E ${formatNumber(bm.spcEastFt, 2)} ft`);
    }
    const links = [];
    if (bm.datasheetUrl) links.push(`[NGS Datasheet](${bm.datasheetUrl})`);
    if (bm.mapsUrl) links.push(`[Directions](${bm.mapsUrl})`);
    if (links.length > 0) lines.push(`- ${links.join(' • ')}`);
    lines.push('');
  });

  return lines.join('\n').trim();
}
