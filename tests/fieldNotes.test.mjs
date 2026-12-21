import test from 'node:test';
import assert from 'node:assert/strict';

import {
  autoShapeWalls,
  computeBuildingStats,
  computeLevelingRows,
  distanceToSegment,
  findClosedBuildings,
  formatDimension,
  formatFieldBookAscii,
  parseDimensionInput,
  snapPoint
} from '../src/dashboard/sketchMath.js';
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

test('sketchMath: parseDimensionInput handles decimal, ft-in, and invalid values', () => {
  assert.equal(parseDimensionInput('42.5'), 42.5);
  assert.equal(parseDimensionInput("42' 6\""), 42.5);
  assert.equal(parseDimensionInput('42-6'), 42.5);
  assert.equal(parseDimensionInput('12.4 m'), 12.4);
  assert.equal(parseDimensionInput('18"'), 1.5);
  assert.equal(parseDimensionInput(''), null);
  assert.equal(parseDimensionInput('abc'), null);
  assert.equal(parseDimensionInput('-5'), null);
});

test('sketchMath: formatDimension outputs ft, ft-in, and meters', () => {
  assert.equal(formatDimension(42, 'ft'), "42'");
  assert.equal(formatDimension(42.5, 'ft'), "42.5'");
  assert.equal(formatDimension(42.5, 'ft-in'), `42'-6"`);
  assert.equal(formatDimension(12.345, 'm'), '12.35 m');
});

test('sketchMath: snapPoint prioritizes vertex close, ortho 90, and grid', () => {
  const vertices = [{ id: 'v1', x: 100, y: 100 }];
  const close = snapPoint(108, 105, { vertices, snapRadius: 14, preferredVertexId: 'v1' });
  assert.equal(close.snapType, 'close');
  assert.equal(close.snappedVertexId, 'v1');

  const ortho = snapPoint(205, 112, {
    gridSpacing: 20,
    snapToGrid: true,
    vertices: [],
    orthoFrom: { x: 100, y: 100 },
    orthoMode: true
  });
  assert.equal(ortho.y, 100);
  assert.equal(ortho.x, 200);

  assert.equal(distanceToSegment(50, 10, 0, 0, 100, 0), 10);
});

test('sketchMath: detects closed building polygon and computes exact rectangle stats', () => {
  const vertices = [
    { id: 'v1', x: 100, y: 100 },
    { id: 'v2', x: 300, y: 100 },
    { id: 'v3', x: 300, y: 240 },
    { id: 'v4', x: 100, y: 240 }
  ];
  const walls = [
    { id: 'w1', a: 'v1', b: 'v2', dimension: '40' },
    { id: 'w2', a: 'v2', b: 'v3', dimension: '25' },
    { id: 'w3', a: 'v3', b: 'v4', dimension: '40' },
    { id: 'w4', a: 'v4', b: 'v1', dimension: '25' }
  ];

  const buildings = findClosedBuildings(vertices, walls);
  assert.equal(buildings.length, 1);
  assert.equal(buildings[0].wallIds.length, 4);

  const stats = computeBuildingStats(buildings[0], walls, 20, 'ft', 2);
  assert.equal(stats.areaExact, true);
  assert.equal(stats.area, 1000);
  assert.equal(stats.perimeter, 130);
  assert.equal(stats.allDimensioned, true);
});

test('sketchMath: detects two adjacent closed rooms sharing an interior wall', () => {
  const vertices = [
    { id: 'a', x: 0, y: 0 },
    { id: 'b', x: 100, y: 0 },
    { id: 'c', x: 200, y: 0 },
    { id: 'd', x: 200, y: 100 },
    { id: 'e', x: 100, y: 100 },
    { id: 'f', x: 0, y: 100 }
  ];
  const walls = [
    { id: 'w1', a: 'a', b: 'b' },
    { id: 'w2', a: 'b', b: 'c' },
    { id: 'w3', a: 'c', b: 'd' },
    { id: 'w4', a: 'd', b: 'e' },
    { id: 'w5', a: 'e', b: 'f' },
    { id: 'w6', a: 'f', b: 'a' },
    { id: 'w7', a: 'b', b: 'e' } // shared interior wall
  ];
  const buildings = findClosedBuildings(vertices, walls);
  assert.equal(buildings.length, 2);
});

test('sketchMath: autoShapeWalls adjusts wall proportions to entered dimensions', () => {
  const vertices = [
    { id: 'v1', x: 100, y: 100 },
    { id: 'v2', x: 200, y: 100 },
    { id: 'v3', x: 200, y: 200 },
    { id: 'v4', x: 100, y: 200 }
  ];
  const walls = [
    { id: 'w1', a: 'v1', b: 'v2', dimension: '40' },
    { id: 'w2', a: 'v2', b: 'v3', dimension: '20' },
    { id: 'w3', a: 'v3', b: 'v4', dimension: '40' },
    { id: 'w4', a: 'v4', b: 'v1', dimension: '20' }
  ];
  const shaped = autoShapeWalls(vertices, walls, 20, 2);
  const byId = new Map(shaped.map((v) => [v.id, v]));
  const width = Math.abs(byId.get('v2').x - byId.get('v1').x);
  const height = Math.abs(byId.get('v3').y - byId.get('v2').y);
  assert.ok(Math.abs(width / height - 2.0) < 0.01);
});

test('sketchMath: computeLevelingRows and formatFieldBookAscii', () => {
  const computed = computeLevelingRows([
    { pt: 'BM1', bs: '4.00', hi: '', fs: '', elev: '100.00', desc: 'Start' },
    { pt: 'TP1', bs: '5.50', hi: '', fs: '2.00', elev: '', desc: 'Turn' },
    { pt: 'BM2', bs: '', hi: '', fs: '3.50', elev: '', desc: 'End' }
  ]);
  assert.equal(computed[0].hi, '104.00');
  assert.equal(computed[1].elev, '102.00');
  assert.equal(computed[1].hi, '107.50');
  assert.equal(computed[2].elev, '104.00');

  const ascii = formatFieldBookAscii({
    template: 'magnet',
    header: { jobFile: 'TEST.MJF', site: '100 Main St' },
    setup: { levelRows: computed },
    boundary: { monuments: [{ pt: '101', action: 'FND', sizeType: '5/8 rebar' }] },
    sketch: { unit: 'ft', walls: [{ dimension: '40', label: 'North' }] }
  });
  assert.ok(ascii.includes('MAGNET FIELD JOB SETUP'));
  assert.ok(ascii.includes('TEST.MJF'));
  assert.ok(ascii.includes('W1: 40 ft [North]'));
});

test('store: fieldBook CRUD persists header, sections & sketch walls', () => {
  const storage = makeMemoryStorage();
  const store = createStore(storage);
  store.addProject({ name: 'Manual Field Book Job', jobNumber: '#2026-201', setActive: true });

  const fb = store.getFieldBook();
  assert.ok(fb);
  assert.equal(fb.sketch.walls.length, 0); // Starts blank for manual entry

  store.updateFieldBook({
    template: 'standard',
    header: { weather: '72°F Sunny' }
  });
  store.updateFieldBookSketch({
    walls: [
      { id: 'w_new', a: 'v_1', b: 'v_2', dimension: '50.5', label: 'N Wall', note: 'Check' }
    ]
  });

  // Reload from storage adapter to confirm persistence
  const store2 = createStore(storage);
  const loaded = store2.getFieldBook();
  assert.equal(loaded.template, 'standard');
  assert.equal(loaded.header.weather, '72°F Sunny');
  assert.equal(loaded.sketch.walls.length, 1);
  assert.equal(loaded.sketch.walls[0].dimension, '50.5');
});
