import test from 'node:test';
import assert from 'node:assert/strict';

import {
  escapeHtml,
  computeDistance2D,
  computeDistance3D,
  computeAzimuthDeg,
  formatBearing,
  computePolylineLength,
  computePolygonArea,
  parseCsvPoints,
  serializeCsvPoints,
  serializeGeoJson,
  parseGeoJson,
  serializeDxf
} from '../src/dashboard/geo.js';
import {
  createStore,
  getPointLayerColor,
  isPointLayerVisible
} from '../src/dashboard/store.js';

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

test('geo: escapeHtml escapes special HTML characters', () => {
  assert.equal(
    escapeHtml('<script>"test" & \'x\'</script>'),
    '&lt;script&gt;&quot;test&quot; &amp; &#39;x&#39;&lt;/script&gt;'
  );
});

test('geo: distance 2D/3D, azimuth, and bearing calculations', () => {
  const p1 = { northing: 1000, easting: 2000, elevation: 100 };
  const p2 = { northing: 1003, easting: 2004, elevation: 112 };

  assert.equal(computeDistance2D(p1, p2), 5);
  assert.equal(computeDistance3D(p1, p2), 13);

  assert.equal(computeAzimuthDeg({ northing: 0, easting: 0 }, { northing: 10, easting: 0 }), 0);
  assert.equal(computeAzimuthDeg({ northing: 0, easting: 0 }, { northing: 0, easting: 10 }), 90);
  assert.equal(computeAzimuthDeg({ northing: 0, easting: 0 }, { northing: -10, easting: 0 }), 180);
  assert.equal(computeAzimuthDeg({ northing: 0, easting: 0 }, { northing: 0, easting: -10 }), 270);

  assert.equal(formatBearing(45), 'N 45° 00\' 00" E');
  assert.equal(formatBearing(135), 'S 45° 00\' 00" E');
  assert.equal(formatBearing(225), 'S 45° 00\' 00" W');
  assert.equal(formatBearing(315), 'N 45° 00\' 00" W');
});

test('geo: polyline length and shoelace polygon area', () => {
  // 200 ft x 217.8 ft rectangle = 43,560 sq ft = 1.0000 acre
  const rect = [
    { northing: 0, easting: 0 },
    { northing: 0, easting: 200 },
    { northing: 217.8, easting: 200 },
    { northing: 217.8, easting: 0 }
  ];
  assert.ok(Math.abs(computePolylineLength(rect, false) - 617.8) < 1e-6);
  assert.ok(Math.abs(computePolylineLength(rect, true) - 835.6) < 1e-6);

  const area = computePolygonArea(rect);
  assert.ok(Math.abs(area.sqFt - 43560) < 1e-4);
  assert.ok(Math.abs(area.acres - 1.0) < 1e-6);
});

test('geo: CSV parse and serialize round-trip', () => {
  const sample = `Point,Northing,Easting,Elevation,Description,Layer
10,5000.125,6000.500,410.250,BM1 BRASS,Control
11,5020.000,6050.000,411.000,IPF REBAR,Boundary
bad,line`;
  const parsed = parseCsvPoints(sample);
  assert.equal(parsed.points.length, 2);
  assert.equal(parsed.errors.length, 1);
  assert.equal(parsed.points[0].number, 10);
  assert.equal(parsed.points[0].layer, 'Control');

  const csvOut = serializeCsvPoints(parsed.points);
  const reparsed = parseCsvPoints(csvOut);
  assert.equal(reparsed.errors.length, 0);
  assert.equal(reparsed.points.length, 2);
  assert.equal(reparsed.points[1].code, 'IPF REBAR');
});

test('geo: GeoJSON round-trip and DXF export', () => {
  const project = {
    name: 'Test Parcel',
    jobNumber: '#2026-001',
    datum: 'NAD83',
    points: [
      { number: 1, northing: 100, easting: 200, elevation: 50, code: 'CP1', layer: 'Control' },
      { number: 2, northing: 100, easting: 300, elevation: 51, code: 'IPF', layer: 'Boundary' },
      { number: 3, northing: 200, easting: 300, elevation: 52, code: 'IPF', layer: 'Boundary' }
    ],
    linework: [
      { id: 'lw1', name: 'Parcel', layer: 'Boundary', closed: true, pointNumbers: [1, 2, 3] }
    ]
  };

  const gj = serializeGeoJson(project);
  assert.equal(gj.type, 'FeatureCollection');
  assert.equal(gj.features.length, 4);

  const parsedGj = parseGeoJson(JSON.stringify(gj));
  assert.equal(parsedGj.errors.length, 0);
  assert.equal(parsedGj.points.length, 3);
  assert.equal(parsedGj.linework.length, 1);
  assert.equal(parsedGj.linework[0].closed, true);

  const dxf = serializeDxf(project);
  assert.ok(dxf.includes('SECTION'));
  assert.ok(dxf.includes('ENTITIES'));
  assert.ok(dxf.includes('POINT'));
  assert.ok(dxf.includes('LWPOLYLINE'));
  assert.ok(dxf.trimEnd().endsWith('EOF'));
});

test('store: CRUD for projects, notes, points, linework, messenger & backup', () => {
  const storage = makeMemoryStorage();
  const store = createStore(storage);

  // Clean empty initial state (no preloaded demo projects or crew)
  const seed = store.getState();
  assert.equal(seed.projects.length, 0);
  assert.equal(seed.crewMembers.length, 0);
  assert.equal(seed.messages.length, 0);
  assert.equal(store.getActiveProject(), null);

  // Manual crew roster CRUD
  const m1 = store.addCrewMember('J. Smith', 'Crew Chief');
  assert.equal(store.getCrewMembers().length, 1);
  assert.equal(m1.name, 'J. Smith');
  store.deleteCrewMember(m1.id);
  assert.equal(store.getCrewMembers().length, 0);

  // Project CRUD
  const p = store.addProject({ name: 'Test Site', jobNumber: '#2026-999', setActive: true });
  assert.equal(store.getActiveProject().id, p.id);
  store.updateProject(p.id, { status: 'Completed' });
  assert.equal(store.getActiveProject().status, 'Completed');

  // Field Notes CRUD
  const n = store.addNote({ title: 'Bench check', category: 'Control', body: 'All good' });
  assert.equal(store.getActiveProject().notes.length, 1);
  store.updateNote(n.id, { title: 'Bench check updated' });
  assert.equal(store.getActiveProject().notes[0].title, 'Bench check updated');
  store.deleteNote(n.id);
  assert.equal(store.getActiveProject().notes.length, 0);

  // Points CRUD + Linework cascade on point delete
  store.addPoint({ number: 1, northing: 0, easting: 0, elevation: 10, code: 'A', layer: 'Boundary' });
  store.addPoint({ number: 2, northing: 0, easting: 100, elevation: 11, code: 'B', layer: 'Boundary' });
  store.addPoint({ number: 3, northing: 100, easting: 100, elevation: 12, code: 'C', layer: 'Boundary' });

  const lw = store.addLinework({ name: 'Triangle', layer: 'Boundary', closed: true, pointNumbers: [1, 2, 3] });
  assert.ok(lw);
  store.updatePoint(2, { number: 20, code: 'B-REV' });
  assert.deepEqual(store.getActiveProject().linework[0].pointNumbers, [1, 20, 3]);

  store.deletePoint(20);
  assert.deepEqual(store.getActiveProject().linework[0].pointNumbers, [1, 3]);

  // Bulk import
  const imp = store.bulkImportData({
    points: [{ number: 1, northing: 5, easting: 5, elevation: 10, code: 'A2', layer: 'Boundary' }, { number: 50, northing: 50, easting: 50, elevation: 20, code: 'NEW', layer: 'Topo' }]
  });
  assert.equal(imp.updatedPoints, 1);
  assert.equal(imp.addedPoints, 1);

  // Export & Import bundle
  const bundle = store.exportProjectBundle(p.id);
  assert.equal(bundle.format, 'fieldops-project-bundle');
  const cloned = store.importProjectBundle(bundle);
  assert.ok(cloned.name.includes('(Imported)'));

  // Messenger
  const ch = store.addChannel('qa-check');
  assert.equal(ch.name, '#qa-check');
  const msg = store.sendMessage({ channelId: ch.id, text: 'Verify Pt 50', pointRef: 50 });
  assert.equal(msg.pointRef, 50);

  // Reset clears local data back to empty manual-entry state
  store.resetDemoData();
  assert.equal(store.getState().projects.length, 0);
  assert.equal(store.getState().messages.length, 0);
});

test('store: point layers separate points, toggle visibility, solo, auto-split & persist', () => {
  const storage = makeMemoryStorage();
  const store = createStore({ storage });

  const proj = store.addProject({
    name: 'Layer Test Site',
    points: [
      { number: 1, northing: 100, easting: 100, elevation: 10, code: 'BM1', layer: 'Control' },
      { number: 2, northing: 110, easting: 120, elevation: 11, code: 'EOP1', layer: 'Road' },
      { number: 3, northing: 120, easting: 130, elevation: 12, code: 'EOP2', layer: 'Road' },
      { number: 4, northing: 130, easting: 140, elevation: 13, code: 'TREE 12', layer: 'Topo' }
    ]
  });

  const initialLayers = store.getPointLayers(proj.id);
  assert.equal(initialLayers.length, 3);
  assert.equal(initialLayers.find((l) => l.name === 'Road').count, 2);
  assert.equal(isPointLayerVisible(store.getActiveProject(), 'Road'), true);

  // Toggle Road layer off and back on
  const afterOff = store.togglePointLayer('Road');
  assert.equal(afterOff, false);
  assert.equal(isPointLayerVisible(store.getActiveProject(), 'Road'), false);
  assert.equal(isPointLayerVisible(store.getActiveProject(), 'Control'), true);

  // Solo Control layer
  store.soloPointLayer('Control');
  assert.equal(isPointLayerVisible(store.getActiveProject(), 'Control'), true);
  assert.equal(isPointLayerVisible(store.getActiveProject(), 'Road'), false);
  assert.equal(isPointLayerVisible(store.getActiveProject(), 'Topo'), false);

  // All On
  store.setAllPointLayersVisibility(true);
  assert.ok(store.getPointLayers().every((l) => l.visible));

  // Add custom point layer and batch-move points into it
  const custom = store.addPointLayer('Trees', '#16A34A');
  assert.equal(custom.name, 'Trees');
  assert.equal(getPointLayerColor('Trees', store.getActiveProject().pointLayers), '#16A34A');
  assert.ok(store.getAvailablePointLayerNames().includes('Trees'));

  const moved = store.setPointsLayer([4], 'Trees');
  assert.equal(moved, 1);
  assert.equal(store.getActiveProject().points.find((p) => p.number === 4).layer, 'Trees');

  // Persist across store reload
  store.togglePointLayer('Trees');
  const reloaded = createStore({ storage });
  assert.equal(isPointLayerVisible(reloaded.getActiveProject(), 'Trees'), false);

  // Delete custom layer moves its points to Topo
  reloaded.deletePointLayer('Trees', 'Topo');
  assert.equal(reloaded.getActiveProject().points.find((p) => p.number === 4).layer, 'Topo');
  assert.ok(!reloaded.getPointLayers().some((l) => l.name === 'Trees'));

  // Auto-separate points into code-based layers
  const split = reloaded.separatePointsByCodeIntoLayers();
  assert.equal(split.layerCount, 3); // BM, EOP, TREE
  assert.ok(reloaded.getPointLayers().some((l) => l.name === 'EOP' && l.count === 2));
});
