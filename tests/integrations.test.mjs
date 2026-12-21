import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SAMPLE_MXL,
  SAMPLE_RW5,
  extractF2fLineworkFromPoints,
  parseMagnetCodeLibraryMxl,
  parseMagnetRawRw5,
  serializeCivil3dDescKeysCsv,
  serializeCivil3dFbkEnhanced,
  serializeCivil3dFigurePrefixCsv,
  serializeCivil3dLandXmlEnhanced,
  serializeMagnetCodeLibraryMxl,
  serializeMagnetF2fPoints,
  serializeMagnetRawRw5,
  translateF2fCodes
} from '../src/dashboard/integrations.js';
import { parseCadOrSurveyFile } from '../src/dashboard/cadFormats.js';

const sampleProject = {
  name: 'Oakridge Parcel',
  jobNumber: '#2026-104',
  location: '1420 Oakridge Rd',
  datum: 'NAD83 / State Plane',
  points: [
    { number: 100, northing: 5000, easting: 5000, elevation: 412.5, code: 'BM1 BRASS', layer: 'Control' },
    { number: 101, northing: 5025, easting: 5040, elevation: 413.1, code: 'IPF', layer: 'Boundary' },
    { number: 102, northing: 5025, easting: 5200, elevation: 414.2, code: 'IPF', layer: 'Boundary' },
    { number: 103, northing: 5150, easting: 5200, elevation: 415.0, code: 'MON', layer: 'Boundary' }
  ],
  linework: [
    { id: 'lw1', name: 'BNDRY', layer: 'Boundary', closed: true, pointNumbers: [101, 102, 103] }
  ]
};

test('integrations: MAGNET .mxl code library serialize & parse round-trip', () => {
  const mxl = serializeMagnetCodeLibraryMxl(sampleProject, { layerPrefix: 'JSI-', units: 'US SURVEY FT' });
  assert.ok(mxl.includes('<MagnetCodeLibrary'));
  assert.ok(mxl.includes('JSI-NODE-CTRL'));

  const parsed = parseMagnetCodeLibraryMxl(mxl);
  assert.equal(parsed.errors.length, 0);
  assert.ok(parsed.codes.some((c) => c.code === 'BM'));
  assert.ok(parsed.codes.some((c) => c.code === 'EOP' && c.f2f));

  const fromSample = parseCadOrSurveyFile({ name: 'test.mxl', text: SAMPLE_MXL });
  assert.equal(fromSample.kind, 'code-library');
  assert.equal(fromSample.codes.length, 3);
});

test('integrations: MAGNET .rw5 raw file parse & serialize with F2F linework', () => {
  const parsed = parseMagnetRawRw5(SAMPLE_RW5);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.points.length, 4);
  assert.equal(parsed.linework.length, 1);
  assert.deepEqual(parsed.linework[0].pointNumbers, [500, 501, 502]);

  const rw5Out = serializeMagnetRawRw5(sampleProject, {
    header: { jobFile: '2026-104.MJF', crewInst: 'A. Rivera' },
    setup: { occupyPt: '100', hi: '5.18', hr: '5.00', mode: 'BACKSIGHT' }
  });
  assert.ok(rw5Out.includes('JB,NM2026-104'));
  assert.ok(rw5Out.includes('OC,OP100'));
  const reparsed = parseCadOrSurveyFile({ name: 'out.rw5', text: rw5Out });
  assert.equal(reparsed.points.length, 4);
});

test('integrations: F2F extraction & bidirectional MAGNET <-> Civil 3D translator', () => {
  const magnetShots = `1,5000,5000,100,EOP1 ST\n2,5010,5020,101,EOP1\n3,5020,5040,102,EOP1 END\n4,5100,5100,105,BLDG1 ST\n5,5100,5140,105,BLDG1\n6,5130,5140,105,BLDG1 CLOSE`;
  const c3dShots = translateF2fCodes(magnetShots, 'magnet-to-civil3d');
  assert.ok(c3dShots.includes('B EOP1'));
  assert.ok(c3dShots.includes('E EOP1'));
  assert.ok(c3dShots.includes('CLS BLDG1'));

  const backToMagnet = translateF2fCodes(c3dShots, 'civil3d-to-magnet');
  assert.ok(backToMagnet.includes('EOP1 ST'));
  assert.ok(backToMagnet.includes('EOP1 END'));
  assert.ok(backToMagnet.includes('BLDG1 CLOSE'));

  const f2fExport = serializeMagnetF2fPoints(sampleProject, { order: 'pnezd' });
  assert.ok(f2fExport.includes('BNDRY1 ST'));
  assert.ok(f2fExport.includes('BNDRY1 CLOSE'));

  const closedExtracted = extractF2fLineworkFromPoints([
    { number: 1, code: 'B BLDG1', layer: 'Boundary' },
    { number: 2, code: 'BLDG1', layer: 'Boundary' },
    { number: 3, code: 'CLS BLDG1', layer: 'Boundary' }
  ]);
  assert.equal(closedExtracted.length, 1);
  assert.equal(closedExtracted[0].closed, true);
});

test('integrations: Civil 3D DescKeys, Figure Prefix, LandXML w/ Parcels, and FBK', () => {
  const dkeys = serializeCivil3dDescKeysCsv(sampleProject);
  assert.ok(dkeys.includes('V-NODE-CTRL'));
  assert.ok(dkeys.includes('V-PROP-BNDY'));

  const fpx = serializeCivil3dFigurePrefixCsv(sampleProject);
  assert.ok(fpx.includes('Name,Breakline,Lot Line,Layer'));
  assert.ok(fpx.includes('EOP,Yes,No,V-ROAD-EDGE'));
  assert.ok(fpx.includes('BNDRY,No,Yes,V-PROP-BNDY'));

  const xml = serializeCivil3dLandXmlEnhanced(sampleProject, { header: { coordSys: 'NAD83', units: 'US SURVEY FT' } });
  assert.ok(xml.includes('<CoordinateSystem desc="NAD83" />'));
  assert.ok(xml.includes('<CgPoints>'));
  assert.ok(xml.includes('<PlanFeatures>'));
  assert.ok(xml.includes('<Parcels name="Site Parcels">'));

  const fbk = serializeCivil3dFbkEnhanced(sampleProject, {
    header: { jobFile: '2026-104.MJF', units: 'US SURVEY FT' },
    setup: { occupyPt: '100', bsPts: '101', hi: '5.18' }
  });
  assert.ok(fbk.includes('UNIT FOOT'));
  assert.ok(fbk.includes('BEG BNDRY'));
  assert.ok(fbk.includes('CLOSE'));
  assert.ok(fbk.includes('END'));
});
