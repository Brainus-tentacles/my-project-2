import test from 'node:test';
import assert from 'node:assert/strict';

import {
  haversineDistanceMeters,
  initialBearingDeg,
  metersToUsSurveyFeet,
  isBenchmarkQuery,
  parseLatLonQuery,
  classifyRecoveryCondition,
  normalizeNgsFeature,
  rankBenchmarks,
  findClosestBenchmarks,
  formatBenchmarkMarkdownReport
} from '../src/dashboard/benchmarks.js';
import { createStore } from '../src/dashboard/store.js';

function makeMemoryStorage() {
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

function makeFeature({
  pid,
  name,
  lat,
  lon,
  orthoHt = '20.616',
  vertDatum = 'NAVD 88',
  lastCond = 'GOOD',
  lastRecv = '20241014',
  spcZone = 'FL E',
  spcNorth = '438841.0',
  spcEast = '160078.0',
  marker = 'DD = SURVEY DISK',
  setting = '7 = SET IN TOP OF CONCRETE MONUMENT',
  dataSrce = ''
}) {
  return {
    attributes: {
      PID: pid,
      NAME: name,
      CORS_ID: ' ',
      STATE: 'FL',
      COUNTY: 'OSCEOLA',
      QUAD: 'KISSIMMEE',
      DEC_LAT: ` ${lat}`,
      DEC_LON: ` ${lon}`,
      ELLIP_HT: ' ',
      ORTHO_HT: orthoHt,
      VERT_DATUM: vertDatum,
      VERT_ORDER: '2',
      VERT_CLASS: '0',
      POS_DATUM: 'NAD 83',
      DATUM_TAG: '(2011)',
      POS_ORDER: ' ',
      SPC_ZONE: spcZone,
      SPC_NORTH: spcNorth,
      SPC_EAST: spcEast,
      LAST_RECV: lastRecv,
      LAST_COND: lastCond,
      MARKER: marker,
      SETTING: setting,
      STAMPING: name,
      DATA_SRCE: dataSrce || `http://geodesy.noaa.gov/cgi-bin/ds_mark.prl?PidBox=${pid}`
    },
    geometry: { x: lon, y: lat }
  };
}

test('benchmarks: haversine distance, forward bearing & US survey foot conversion', () => {
  // 1 degree of latitude is ~111,195 m
  const d = haversineDistanceMeters(28, -81, 29, -81);
  assert.ok(d > 111000 && d < 111400, `expected ~111195m, got ${d}`);

  // Due North = ~0°
  const azN = initialBearingDeg(28, -81, 29, -81);
  assert.ok(azN < 0.01 || azN > 359.99);

  // Due East at equator = 90°
  const azE = initialBearingDeg(0, 0, 0, 1);
  assert.ok(Math.abs(azE - 90) < 0.01);

  // 0.3048006096012192 m = 1 US Survey Foot
  assert.ok(Math.abs(metersToUsSurveyFeet(30.48006096012192) - 100) < 1e-6);
});

test('benchmarks: query detection & lat/lon parser', () => {
  assert.equal(isBenchmarkQuery('Find the closest benchmark or survey marker to my location'), true);
  assert.equal(isBenchmarkQuery('nearest benchmark'), true);
  assert.equal(isBenchmarkQuery('benchmark 28.2919, -81.4076'), true);
  assert.equal(isBenchmarkQuery('survey marker near me'), true);
  assert.equal(isBenchmarkQuery('inverse 101 to 102'), false);
  assert.equal(isBenchmarkQuery('List all control points'), false);
  assert.equal(isBenchmarkQuery('metes and bounds'), false);

  assert.deepEqual(parseLatLonQuery('28.2919, -81.4076'), { lat: 28.2919, lon: -81.4076 });
  assert.deepEqual(parseLatLonQuery('benchmark 28.2919 -81.4076'), { lat: 28.2919, lon: -81.4076 });
  assert.deepEqual(parseLatLonQuery('lat: 28.2919 lon: -81.4076'), { lat: 28.2919, lon: -81.4076 });
  assert.deepEqual(parseLatLonQuery('28.2919°N, 81.4076°W'), { lat: 28.2919, lon: -81.4076 });
  assert.equal(parseLatLonQuery('95.0, -81.4076'), null);
  assert.equal(parseLatLonQuery('no coords here'), null);
});

test('benchmarks: normalization & ranking prioritize usable marks and flag closer missing ones', () => {
  assert.equal(classifyRecoveryCondition('GOOD'), 'good');
  assert.equal(classifyRecoveryCondition('MARK NOT FOUND'), 'missing');
  assert.equal(classifyRecoveryCondition('DESTROYED'), 'missing');
  assert.equal(classifyRecoveryCondition('POOR - DISTURBED'), 'poor');

  const fMissing = normalizeNgsFeature(
    makeFeature({ pid: 'MISS01', name: 'LOST BM', lat: 28.2920, lon: -81.4076, lastCond: 'MARK NOT FOUND' }),
    28.2919,
    -81.4076
  );
  const fGood = normalizeNgsFeature(
    makeFeature({ pid: 'GOOD01', name: 'C 17', lat: 28.2950, lon: -81.4076, lastCond: 'GOOD' }),
    28.2919,
    -81.4076
  );

  assert.equal(fGood.datasheetUrl, 'https://geodesy.noaa.gov/cgi-bin/ds_mark.prl?PidBox=GOOD01');
  assert.equal(fGood.marker, 'SURVEY DISK');
  assert.equal(fGood.lastRecv, '2024-10-14');
  assert.ok(fGood.orthoHtFt > 67 && fGood.orthoHtFt < 68);
  assert.ok(fGood.spcNorthFt > 1439000 && fGood.spcNorthFt < 1440500);

  const ranked = rankBenchmarks([fMissing, fGood], { includeMissing: false, limit: 5 });
  assert.equal(ranked.closest.pid, 'GOOD01');
  assert.equal(ranked.skippedMissingCount, 1);

  const rankedAll = rankBenchmarks([fMissing, fGood], { includeMissing: true, limit: 5 });
  assert.equal(rankedAll.closest.pid, 'MISS01');
  assert.equal(rankedAll.skippedMissingCount, 0);
});

test('benchmarks: findClosestBenchmarks auto-expands radius & tightens on exceededTransferLimit', async () => {
  const calls = [];
  const fetchExpand = async (url) => {
    const dist = Number(new URL(url).searchParams.get('distance'));
    calls.push(dist);
    if (dist < 3500) {
      return { ok: true, json: async () => ({ features: [] }) };
    }
    const feats = Array.from({ length: 5 }, (_, i) =>
      makeFeature({
        pid: `FL000${i}`,
        name: `BM ${i}`,
        lat: 28.2919 + (i + 1) * 0.002,
        lon: -81.4076
      })
    );
    return { ok: true, json: async () => ({ features: feats }) };
  };

  const result = await findClosestBenchmarks({
    lat: 28.2919,
    lon: -81.4076,
    fetchFn: fetchExpand,
    limit: 5
  });

  assert.deepEqual(calls, [1200, 3500]);
  assert.equal(result.closest.pid, 'FL0000');
  assert.equal(result.benchmarks.length, 5);

  const md = formatBenchmarkMarkdownReport(result);
  assert.ok(md.includes('BM 0'));
  assert.ok(md.includes('PID `FL0000`'));
  assert.ok(md.includes('[NGS Datasheet](https://geodesy.noaa.gov/cgi-bin/ds_mark.prl?PidBox=FL0000)'));

  // Dense area tighten test
  const denseCalls = [];
  const fetchDense = async (url) => {
    const dist = Number(new URL(url).searchParams.get('distance'));
    denseCalls.push(dist);
    if (dist === 1200) {
      return {
        ok: true,
        json: async () => ({
          exceededTransferLimit: true,
          features: [makeFeature({ pid: 'FAR01', name: 'FAR', lat: 28.30, lon: -81.4076 })]
        })
      };
    }
    return {
      ok: true,
      json: async () => ({
        features: [
          makeFeature({ pid: 'NEAR01', name: 'NEAR', lat: 28.2921, lon: -81.4076 }),
          makeFeature({ pid: 'NEAR02', name: 'NEAR2', lat: 28.2922, lon: -81.4076 }),
          makeFeature({ pid: 'NEAR03', name: 'NEAR3', lat: 28.2923, lon: -81.4076 }),
          makeFeature({ pid: 'NEAR04', name: 'NEAR4', lat: 28.2924, lon: -81.4076 }),
          makeFeature({ pid: 'NEAR05', name: 'NEAR5', lat: 28.2925, lon: -81.4076 })
        ]
      })
    };
  };

  const denseResult = await findClosestBenchmarks({
    lat: 28.2919,
    lon: -81.4076,
    fetchFn: fetchDense,
    limit: 5
  });
  assert.equal(denseCalls[0], 1200);
  assert.equal(denseCalls[1], 400);
  assert.equal(denseResult.closest.pid, 'NEAR01');
});

test('store: helper messages preserve optional benchmark metadata across reload', () => {
  const storage = makeMemoryStorage();
  const store = createStore(storage);
  const proj = store.addProject({ name: 'BM Job', jobNumber: '#2026-200', setActive: true });

  store.appendHelperMessage({
    role: 'assistant',
    content: '## Closest Benchmarks',
    meta: { type: 'benchmarks', result: { closest: { pid: 'AK2004' }, benchmarks: [] } }
  }, proj.id);

  const reloaded = createStore(storage);
  const msgs = reloaded.getHelperMessages(proj.id);
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].meta?.type, 'benchmarks');
  assert.equal(msgs[0].meta?.result?.closest?.pid, 'AK2004');
});
