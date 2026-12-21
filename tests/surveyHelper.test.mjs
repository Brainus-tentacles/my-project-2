import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeInverseReport,
  buildProjectContextSummary,
  renderMarkdownSafe,
  runOfflineSurveyHelper
} from '../src/dashboard/surveyHelper.js';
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

function makeSampleProject() {
  return {
    id: 'proj_test',
    name: 'Test Parcel Survey',
    jobNumber: '#2026-777',
    client: 'Acme Dev',
    location: '100 Oak St',
    datum: 'NAD83 / State Plane (US ft)',
    crew: 'A. Rivera',
    status: 'Active',
    points: [
      { number: 100, northing: 5000, easting: 5000, elevation: 100, code: 'BM1', layer: 'Control' },
      { number: 101, northing: 5000, easting: 5200, elevation: 102, code: 'IPF 5/8 REBAR', layer: 'Boundary' },
      { number: 102, northing: 5217.8, easting: 5200, elevation: 106, code: 'IPF 5/8 REBAR', layer: 'Boundary' },
      { number: 103, northing: 5217.8, easting: 5000, elevation: 104, code: 'MON CONC CAP', layer: 'Boundary' }
    ],
    linework: [
      {
        id: 'lw1',
        name: 'Parcel Boundary',
        layer: 'Boundary',
        closed: true,
        pointNumbers: [100, 101, 102, 103]
      }
    ],
    notes: [
      { title: 'Control check', category: 'Control', body: 'BM1 verified good.', crew: 'A. Rivera', pointRef: 100 }
    ],
    fieldBook: {
      header: { jobFile: '2026-777.MJF', date: '2026-12-21', instRover: 'GT-1200', geoid: 'GEOID18', units: 'US SURVEY FT' },
      setup: { levelRows: [{ pt: '100', bs: '4.12', hi: '104.12', fs: '', elev: '100.00', desc: 'BM1' }] },
      signOff: { exportedDwg: true, exportedDxf: false, exportedPnezd: true }
    }
  };
}

test('surveyHelper: inverse calculation produces exact 2D/3D distances, bearing, azimuth & slope', () => {
  const proj = makeSampleProject();
  const report = computeInverseReport(
    { number: 1, northing: 1000, easting: 2000, elevation: 100, code: 'A' },
    { number: 2, northing: 1003, easting: 2004, elevation: 112, code: 'B' }
  );
  assert.ok(report.includes('Horizontal Distance (2D):** 5.000 ft'));
  assert.ok(report.includes('Slope Distance (3D):** 13.000 ft'));
  assert.ok(report.includes('N 53° 07\' 48" E'));

  const viaQuery = runOfflineSurveyHelper('inverse 100 to 101', proj);
  assert.ok(viaQuery.includes('200.000 ft'));
  assert.ok(viaQuery.includes('N 90° 00\' 00" E'));
  assert.ok(viaQuery.includes('+1.00%'));
});

test('surveyHelper: metes & bounds, traverse QA, area, setbacks, summary & elevations', () => {
  const proj = makeSampleProject();

  const mb = runOfflineSurveyHelper('metes and bounds', proj);
  assert.ok(mb.includes('POINT OF BEGINNING'));
  assert.ok(mb.includes('43,560.0 square feet'));
  assert.ok(mb.includes('1.0000 acres'));

  const qa = runOfflineSurveyHelper('traverse closure qa', proj);
  assert.ok(qa.includes('Misclosure = 0.0000 ft'));
  assert.ok(qa.includes('OK (no duplicates)'));

  const area = runOfflineSurveyHelper('parcel area', proj);
  assert.ok(area.includes('1.0000 acres'));
  assert.ok(area.includes('835.60 ft'));

  const setbacks = runOfflineSurveyHelper('setbacks front 30 side 15 rear 25', proj);
  assert.ok(setbacks.includes('Front 30 ft | Side 15 ft each | Rear 25 ft'));
  assert.ok(setbacks.includes('170.0 ft × 162.8 ft'));

  const summary = runOfflineSurveyHelper('field book summary', proj);
  assert.ok(summary.includes('Control check [Pt 100]'));
  assert.ok(summary.includes('DWG exported: YES'));

  const elev = runOfflineSurveyHelper('elevations', proj);
  assert.ok(elev.includes('Pt 102'));
  assert.ok(elev.includes('106.000 ft'));
  assert.ok(elev.includes('6.000 ft'));
});

test('surveyHelper: point lookup, layer list, unit conversion, workflows & help', () => {
  const proj = makeSampleProject();

  const pt = runOfflineSurveyHelper('pt 103', proj);
  assert.ok(pt.includes('MON CONC CAP'));

  const ctrl = runOfflineSurveyHelper('list control points', proj);
  assert.ok(ctrl.includes('100'));
  assert.ok(!ctrl.includes('103'));

  const lenConv = runOfflineSurveyHelper('convert 100 ft to m', proj);
  assert.ok(lenConv.includes('30.4801 m'));

  const areaConv = runOfflineSurveyHelper('convert 1 acres to sqft', proj);
  assert.ok(areaConv.includes('43,560.0000 sqft'));

  const c3d = runOfflineSurveyHelper('civil 3d workflow', proj);
  assert.ok(c3d.includes('LANDXMLIN'));

  const mag = runOfflineSurveyHelper('magnet rw5', proj);
  assert.ok(mag.includes('.rw5'));

  const help = runOfflineSurveyHelper('help', proj);
  assert.ok(help.includes('Terminus'));
  assert.ok(help.includes('inverse 100 to 101'));

  const ctx = buildProjectContextSummary(proj);
  assert.ok(ctx.includes('Test Parcel Survey (#2026-777)'));
  assert.ok(ctx.includes('1.0000 acres'));

  const md = renderMarkdownSafe('## Check\n\n**OK** `<script>alert(1)</script>` [Datasheet](https://geodesy.noaa.gov/a) [Bad](javascript:alert(1))\n\n1. First\n2. Second');
  assert.ok(!md.includes('<script>'));
  assert.ok(md.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(md.includes('<strong>OK</strong>'));
  assert.ok(md.includes('<a class="ditfa-md-link" href="https://geodesy.noaa.gov/a" target="_blank" rel="noopener noreferrer">Datasheet</a>'));
  assert.ok(!md.includes('href="javascript:'));
  assert.ok(md.includes('<ol class="ditfa-md-list">'));
});

test('store: Offline Survey Helper defaults as active mode with persisted per-project chat', () => {
  const storage = makeMemoryStorage();
  const store = createStore(storage);

  assert.equal(store.getDitfaConfig().mode, 'helper');
  const proj = store.addProject({ name: 'Helper Job', jobNumber: '#2026-103', setActive: true });
  store.appendHelperMessage({ role: 'user', content: 'area' }, proj.id);
  store.appendHelperMessage({ role: 'assistant', content: 'Area is 1.0000 acres' }, proj.id);
  assert.equal(store.getHelperMessages(proj.id).length, 2);

  const reloaded = createStore(storage);
  assert.equal(reloaded.getHelperMessages(proj.id).length, 2);
  reloaded.clearHelperMessages(proj.id);
  assert.equal(reloaded.getHelperMessages(proj.id).length, 0);
});
