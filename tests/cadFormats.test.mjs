import test from 'node:test';
import assert from 'node:assert/strict';

import {
  aciToHex,
  bulgeToArcPoints,
  computeEntityBounds,
  convertLibreDwgDatabase,
  inspectDwgBinary,
  parseAutoCadScript,
  parseCadOrSurveyFile,
  parseDelimitedPoints,
  parseDxf,
  parseFbk,
  parseLandXml,
  SAMPLE_DXF,
  SAMPLE_LANDXML,
  serializeAutoCadScript,
  serializeDxf,
  serializeFbk,
  serializeLandXml,
  serializeTxtPoints
} from '../src/dashboard/cadFormats.js';
import { createStore } from '../src/dashboard/store.js';

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('cadFormats: ACI colors and bulge arc tessellation', () => {
  assert.equal(aciToHex(1), '#DC2626');
  assert.equal(aciToHex(5), '#2563EB');
  assert.match(aciToHex(140), /^#[0-9a-f]{6}$/i);

  const arcPts = bulgeToArcPoints({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, 1.0, 8);
  assert.ok(arcPts.length >= 5);
  // Semicircle with bulge +1 bends down (or up) to radius 5 from midpoint (5,0)
  const mid = arcPts[Math.floor(arcPts.length / 2)];
  assert.ok(Math.abs(Math.hypot(mid.x - 5, mid.y) - 5) < 0.05);
});

test('cadFormats: DXF parse & serialize all entity types', () => {
  const richDxf = `0
SECTION
2
HEADER
9
$ACADVER
1
AC1027
9
$INSUNITS
70
21
0
ENDSEC
0
SECTION
2
TABLES
0
TABLE
2
LAYER
70
2
0
LAYER
2
ROAD_CL
70
0
62
1
0
LAYER
2
TIN_SURF
70
0
62
3
0
ENDTAB
0
ENDSEC
0
SECTION
2
ENTITIES
0
POINT
8
ROAD_CL
10
5000
20
6000
30
410
0
LINE
8
ROAD_CL
10
5000
20
6000
30
410
11
5100
21
6000
31
412
0
LWPOLYLINE
8
ROAD_CL
90
2
70
0
10
5000
20
6010
42
0.5
10
5050
20
6010
0
POLYLINE
8
ROAD_CL
70
1
0
VERTEX
8
ROAD_CL
10
5010
20
6020
30
411
0
VERTEX
8
ROAD_CL
10
5030
20
6020
30
411
0
VERTEX
8
ROAD_CL
10
5020
20
6040
30
411
0
SEQEND
0
CIRCLE
8
ROAD_CL
10
5020
20
6020
30
0
40
15
0
ARC
8
ROAD_CL
10
5020
20
6020
30
0
40
20
50
0
51
90
0
MTEXT
8
ROAD_CL
10
5015
20
6025
30
0
40
3
1
{\\fArial;LINE 1\\PNOTE 2}
0
3DFACE
8
TIN_SURF
10
5000
20
6000
30
410
11
5050
21
6000
31
411
12
5025
22
6050
32
415
13
5025
23
6050
33
415
0
INSERT
8
ROAD_CL
2
MH_STD
10
5040
20
6005
30
410
0
ENDSEC
0
EOF`;

  const parsed = parseDxf(richDxf);
  assert.ok(parsed.metadata.version.includes('AC1027'));
  assert.equal(parsed.metadata.units, 'US Survey Feet');
  assert.equal(parsed.points.length, 1);
  assert.equal(parsed.points[0].easting, 5000);
  assert.equal(parsed.points[0].northing, 6000);
  assert.equal(parsed.cadLayers.length, 2);

  const types = parsed.cadEntities.map((e) => e.type);
  assert.ok(types.includes('LINE'));
  assert.ok(types.includes('POLYLINE'));
  assert.ok(types.includes('CIRCLE'));
  assert.ok(types.includes('ARC'));
  assert.ok(types.includes('TEXT'));
  assert.ok(types.includes('3DFACE'));
  assert.ok(types.includes('INSERT'));

  const mtext = parsed.cadEntities.find((e) => e.type === 'TEXT');
  assert.equal(mtext.text, 'LINE 1 NOTE 2');

  const bulged = parsed.cadEntities.find((e) => e.type === 'POLYLINE' && !e.closed);
  assert.equal(bulged.vertices[0].bulge, 0.5);

  const bounds = computeEntityBounds(parsed.cadEntities);
  assert.ok(bounds && bounds.maxE >= 5100 && bounds.maxN >= 6050);

  // Serialize round-trip preserves entities & TABLES/LAYER
  const outDxf = serializeDxf({
    points: parsed.points,
    linework: [],
    cadEntities: parsed.cadEntities
  });
  assert.ok(outDxf.includes('TABLE\n2\nLAYER'));
  assert.ok(outDxf.includes('3DFACE'));
  assert.ok(outDxf.includes('ARC'));
  assert.ok(outDxf.includes('CIRCLE'));
  const reparsed = parseDxf(outDxf);
  assert.equal(reparsed.points.length, 1);
  // serializeDxf exports every CAD entity plus a TEXT label for each survey POINT
  assert.equal(reparsed.cadEntities.length, parsed.cadEntities.length + parsed.points.length);

  // Sample DXF parses cleanly
  const sampleParsed = parseDxf(SAMPLE_DXF);
  assert.ok(sampleParsed.cadEntities.length >= 4);
  assert.ok(sampleParsed.cadLayers.length >= 4);
});

test('cadFormats: LandXML parse & serialize (CgPoints, PlanFeatures, TIN Surface)', () => {
  const parsed = parseLandXml(SAMPLE_LANDXML);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.points.length, 3);
  // Check Northing/Easting order in LandXML (5150 N, 5080 E)
  assert.equal(parsed.points[0].northing, 5150);
  assert.equal(parsed.points[0].easting, 5080);

  const lines = parsed.cadEntities.filter((e) => e.type === 'LINE');
  const faces = parsed.cadEntities.filter((e) => e.type === '3DFACE');
  assert.equal(lines.length, 1);
  assert.equal(faces.length, 2);

  // Round-trip serialization
  const xml = serializeLandXml({
    name: 'Test LandXML',
    jobNumber: '#1',
    points: parsed.points,
    linework: [{ name: 'Edge', layer: 'Boundary', closed: false, pointNumbers: [130, 131, 132] }],
    cadEntities: faces
  });
  assert.ok(xml.includes('<LandXML'));
  assert.ok(xml.includes('<CgPoint'));
  assert.ok(xml.includes('<PlanFeature'));
  assert.ok(xml.includes('<Surfaces>'));

  const reparsed = parseLandXml(xml);
  assert.equal(reparsed.points.length, 3);
  assert.equal(reparsed.cadEntities.filter((e) => e.type === '3DFACE').length, 2);
});

test('cadFormats: Civil 3D Field Book (.fbk) parse & serialize', () => {
  const project = {
    name: 'FBK Test',
    jobNumber: '#2026-200',
    points: [
      { number: 1, northing: 1000, easting: 2000, elevation: 50, code: 'IPF REBAR', layer: 'Boundary' },
      { number: 2, northing: 1000, easting: 2100, elevation: 51, code: 'IPF REBAR', layer: 'Boundary' },
      { number: 3, northing: 1100, easting: 2100, elevation: 52, code: 'MON CAP', layer: 'Boundary' }
    ],
    linework: [
      { name: 'LOT_BNDY', layer: 'Boundary', closed: true, pointNumbers: [1, 2, 3] }
    ]
  };
  const fbk = serializeFbk(project);
  assert.ok(fbk.includes('UNIT FOOT'));
  assert.ok(fbk.includes('NEZ 1 1000.0000 2000.0000 50.0000'));
  assert.ok(fbk.includes('CLOSE'));

  const parsed = parseFbk(fbk);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.points.length, 3);
  assert.equal(parsed.linework.length, 1);
  assert.equal(parsed.linework[0].closed, true);
  assert.deepEqual(parsed.linework[0].pointNumbers, [1, 2, 3]);
});

test('cadFormats: AutoCAD Script (.scr) parse & serialize', () => {
  const project = {
    name: 'SCR Test',
    points: [
      { number: 1, northing: 500, easting: 600, elevation: 10, code: 'BM', layer: 'Control' }
    ],
    linework: [
      { name: 'CL', layer: 'Road', closed: false, pointNumbers: [1, 2] }
    ]
  };
  const scr = serializeAutoCadScript({
    ...project,
    points: [
      ...project.points,
      { number: 2, northing: 550, easting: 650, elevation: 11, code: 'CL', layer: 'Road' }
    ]
  });
  assert.ok(scr.includes('POINT\n600.0000,500.0000,10.0000'));
  assert.ok(scr.includes('PLINE'));

  const parsed = parseAutoCadScript(scr);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.points.length, 2);
  assert.equal(parsed.cadEntities.length, 1);
  assert.equal(parsed.cadEntities[0].type, 'POLYLINE');
});

test('cadFormats: delimited .txt/.pts/.xyz parsing (PNEZD, PENZD, NEZ, tab, whitespace)', () => {
  const penzd = '10\t2000.5\t1000.25\t50.0\tBM1\n11\t2050.0\t1020.0\t51.2\tIPF';
  const pPen = parseDelimitedPoints(penzd, 'penzd');
  assert.equal(pPen.points.length, 2);
  assert.equal(pPen.points[0].easting, 2000.5);
  assert.equal(pPen.points[0].northing, 1000.25);

  const nezWs = '5000.0 6000.0 412.5 TOPO_SHOT\n5010.0 6020.0 413.0 FH HYDRANT';
  const pNez = parseDelimitedPoints(nezWs, 'nez');
  assert.equal(pNez.points.length, 2);
  assert.equal(pNez.points[0].northing, 5000);
  assert.equal(pNez.points[0].easting, 6000);

  const txtOut = serializeTxtPoints(pPen.points, { delimiter: '\t', order: 'penzd', includeHeader: true });
  assert.ok(txtOut.startsWith('Point\tEasting\tNorthing'));
});

test('cadFormats: binary .DWG header inspection & BMP thumbnail extraction', () => {
  // Craft fake AC1032 buffer with an embedded minimal BMP header
  const bmpLen = 120;
  const buf = new Uint8Array(200);
  buf.set([0x41, 0x43, 0x31, 0x30, 0x33, 0x32], 0); // "AC1032"
  // Embedded BMP at offset 40
  buf[40] = 0x42; // 'B'
  buf[41] = 0x4d; // 'M'
  buf[42] = bmpLen & 0xff; // fileSize LE = 120
  buf[50] = 54; // pixelOffset LE = 54
  buf[54] = 40; // DIB header size LE = 40

  const info = inspectDwgBinary(buf);
  assert.equal(info.isValidDwg, true);
  assert.equal(info.versionCode, 'AC1032');
  assert.ok(info.versionName.includes('2018'));
  assert.ok(info.thumbnailDataUrl?.startsWith('data:image/bmp;base64,'));

  // Unified dispatcher recognizes DXF, XML, FBK, SCR
  assert.equal(parseCadOrSurveyFile({ name: 'a.dxf', text: SAMPLE_DXF }).metadata.format, 'AutoCAD DXF');
  assert.equal(parseCadOrSurveyFile({ name: 'a.xml', text: SAMPLE_LANDXML }).metadata.format, 'Civil 3D LandXML');
});

test('cadFormats: LibreDWG database normalizer maps entities & layers', () => {
  const fakeDb = {
    header: { $ACADVER: 'AC1032', $INSUNITS: 2 },
    tables: {
      layer: [{ name: 'BOUNDARY', colorIndex: 5, isOff: false }]
    },
    entities: [
      { type: 'POINT', layer: 'BOUNDARY', position: { x: 100, y: 200, z: 10 } },
      { type: 'LINE', layer: 'BOUNDARY', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 50, y: 0, z: 0 } },
      { type: 'LWPOLYLINE', layer: 'BOUNDARY', closed: true, vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] },
      { type: 'CIRCLE', layer: 'BOUNDARY', center: { x: 5, y: 5, z: 0 }, radius: 3 },
      { type: 'MTEXT', layer: 'BOUNDARY', insertionPoint: { x: 2, y: 2, z: 0 }, text: '{\\fArial;LOT 1}' }
    ]
  };
  const norm = convertLibreDwgDatabase(fakeDb, 'site.dwg');
  assert.equal(norm.points.length, 1);
  assert.equal(norm.cadEntities.length, 4);
  assert.equal(norm.cadLayers[0].name, 'BOUNDARY');
  assert.equal(norm.cadEntities[3].text, 'LOT 1');
});

test('store: CAD layers, overlays, toggle & clear operations', () => {
  const store = createStore(makeMemoryStorage());
  store.addProject({ name: 'CAD Test Site', jobNumber: '#2026-200', setActive: true });
  const parsed = parseDxf(SAMPLE_DXF);
  const res = store.bulkImportData({
    points: parsed.points,
    cadEntities: parsed.cadEntities,
    cadLayers: parsed.cadLayers,
    cadOverlay: { filename: 'sample.dxf', format: 'AutoCAD DXF', version: 'AC1015' }
  });
  assert.ok(res.addedEntities >= 4);
  assert.ok(res.overlayId);
  assert.equal(store.getCadSummary().overlays, 1);

  const layerName = store.getActiveProject().cadLayers[0].name;
  assert.equal(store.getActiveProject().cadLayers[0].visible, true);
  store.toggleCadLayer(layerName);
  assert.equal(store.getActiveProject().cadLayers[0].visible, false);

  store.clearCadOverlay(res.overlayId);
  assert.equal(store.getCadSummary().entities, 0);
  assert.equal(store.getCadSummary().overlays, 0);
});
