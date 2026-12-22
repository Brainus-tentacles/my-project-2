import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CIVIL_DESIGN_STANDARDS,
  classifyCivilRole,
  classifyCrosswalkWidth,
  classifyRoadWidth,
  classifySidewalkWidth
} from '../src/dashboard/civilDesignRules.js';
import {
  classifyPointCode,
  parseReasoningIntent,
  reasonAutoLinework
} from '../src/dashboard/lineworkReasoner.js';

test('civilDesignRules: classifies roles across roads, curbs, sidewalks, crosswalks & fencing', () => {
  assert.equal(classifyCivilRole('EOP').role, 'road-edge');
  assert.equal(classifyCivilRole('CL').role, 'road-centerline');
  assert.equal(classifyCivilRole('SHLD').role, 'road-shoulder');
  assert.equal(classifyCivilRole('DWY').role, 'driveway');
  assert.equal(classifyCivilRole('BOC').role, 'curb-back');
  assert.equal(classifyCivilRole('BOC').domain, 'curb');
  assert.equal(classifyCivilRole('TC').role, 'curb-top');
  assert.equal(classifyCivilRole('FC').role, 'curb-face');
  assert.equal(classifyCivilRole('FL').role, 'curb-flowline');
  assert.equal(classifyCivilRole('LIP').role, 'curb-lip');
  assert.equal(classifyCivilRole('CG').role, 'curb-gutter');
  assert.equal(classifyCivilRole('DROP').role, 'curb-drop');
  assert.equal(classifyCivilRole('SW').role, 'sidewalk');
  assert.equal(classifyCivilRole('RAMP').role, 'curb-ramp');
  assert.equal(classifyCivilRole('DWS').role, 'curb-ramp');
  assert.equal(classifyCivilRole('XWALK').role, 'crosswalk');
  assert.equal(classifyCivilRole('CROSSWALK').domain, 'crosswalk');
  assert.equal(classifyCivilRole('CLF').role, 'fence-chainlink');
  assert.equal(classifyCivilRole('WF').role, 'fence-wood');
  assert.equal(classifyCivilRole('GATE').role, 'fence-gate');
  assert.equal(classifyCivilRole('RW').role, 'wall-retaining');
  assert.equal(classifyCivilRole('GR').role, 'guardrail');

  // Crosswalk gets its own category while curb codes remain compatible with road
  assert.equal(classifyPointCode('XWALK').category.id, 'crosswalk');
  assert.equal(classifyPointCode('CROSSWALK').category.id, 'crosswalk');
  assert.equal(classifyPointCode('BOC1').category.id, 'road');
  assert.equal(classifyPointCode('BOC1').civilRole, 'curb-back');
  assert.equal(classifyPointCode('FL ST').category.id, 'road');
  assert.equal(classifyPointCode('FL ST').civilRole, 'curb-flowline');

  // Width classifiers match common civil standards
  assert.equal(classifyRoadWidth(26).id, 'residential-2lane');
  assert.equal(classifyRoadWidth(34).id, 'collector');
  assert.equal(classifySidewalkWidth(5).id, 'standard-ada');
  assert.equal(classifySidewalkWidth(3).warn, true);
  assert.equal(classifyCrosswalkWidth(10).id, 'standard');
  assert.equal(classifyCrosswalkWidth(4.5).warn, true);
  assert.ok(CIVIL_DESIGN_STANDARDS.sidewalk.adaMaxRunningSlopePct === 8.33);
});

test('civilDesignRules: classifies road corridor width, verifies normal crown, detects shoulder', () => {
  const pts = [
    // 26 ft wide East-West residential street (EOP1 North edge, EOP2 South edge, CL higher by 0.26 ft => 2.0% crown)
    { number: 1, northing: 5000, easting: 5000, elevation: 100.0, code: 'EOP1', layer: 'Road' },
    { number: 2, northing: 5000, easting: 5050, elevation: 100.0, code: 'EOP1', layer: 'Road' },
    { number: 3, northing: 5000, easting: 5100, elevation: 100.0, code: 'EOP1', layer: 'Road' },
    { number: 4, northing: 5026, easting: 5000, elevation: 100.0, code: 'EOP2', layer: 'Road' },
    { number: 5, northing: 5026, easting: 5050, elevation: 100.0, code: 'EOP2', layer: 'Road' },
    { number: 6, northing: 5026, easting: 5100, elevation: 100.0, code: 'EOP2', layer: 'Road' },
    { number: 7, northing: 5013, easting: 5000, elevation: 100.26, code: 'CL', layer: 'Road' },
    { number: 8, northing: 5013, easting: 5050, elevation: 100.26, code: 'CL', layer: 'Road' },
    { number: 9, northing: 5013, easting: 5100, elevation: 100.26, code: 'CL', layer: 'Road' },
    // 4 ft gravel shoulder south of EOP1
    { number: 10, northing: 4996, easting: 5000, elevation: 99.85, code: 'SHLD', layer: 'Road' },
    { number: 11, northing: 4996, easting: 5100, elevation: 99.85, code: 'SHLD', layer: 'Road' }
  ];

  const res = reasonAutoLinework(pts);
  const roadSec = res.designAssociations.find((d) => d.type === 'road-section' && /2-Lane Residential/i.test(d.title));
  assert.ok(roadSec, 'should classify 26 ft street as 2-Lane Residential');
  assert.match(roadSec.detail, /crown 2\.0%/i);

  const eop1 = res.proposals.find((p) => p.codeKey === 'EOP1');
  assert.match(eop1.designProfile, /2-Lane Residential/i);
  assert.ok(eop1.engineeringNotes.some((n) => /normal road crown verified/i.test(n)));

  const shld = res.proposals.find((p) => p.codeKey === 'SHLD');
  assert.ok(shld);
  assert.match(shld.designProfile, /Road Shoulder/i);
});

test('civilDesignRules: associates curb & gutter assembly with reveal check & warns on inverted curb', () => {
  const normalCurb = [
    { number: 1, northing: 5000, easting: 5000, elevation: 100.5, code: 'BOC', layer: 'Road' },
    { number: 2, northing: 5000, easting: 5050, elevation: 100.5, code: 'BOC', layer: 'Road' },
    { number: 3, northing: 5000, easting: 5100, elevation: 100.5, code: 'BOC', layer: 'Road' },
    // FL is 1.5 ft south and 0.50 ft LOWER than BOC (standard barrier curb & gutter)
    { number: 4, northing: 4998.5, easting: 5000, elevation: 100.0, code: 'FL', layer: 'Road' },
    { number: 5, northing: 4998.5, easting: 5050, elevation: 100.0, code: 'FL', layer: 'Road' },
    { number: 6, northing: 4998.5, easting: 5100, elevation: 100.0, code: 'FL', layer: 'Road' }
  ];

  const res = reasonAutoLinework(normalCurb);
  assert.equal(res.proposals.length, 2);
  const curbAsm = res.designAssociations.find((d) => d.type === 'curb-assembly');
  assert.ok(curbAsm, 'should associate BOC & FL as Curb & Gutter Assembly');
  assert.match(curbAsm.detail, /barrier curb/i);
  assert.equal(res.summary.engineeringWarningsCount, 0);

  // Inverted curb (BOC shot LOWER than FL) triggers QA warning
  const inverted = normalCurb.map((p) =>
    p.code === 'BOC' ? { ...p, elevation: 99.6 } : p
  );
  const invRes = reasonAutoLinework(inverted);
  assert.ok(invRes.summary.engineeringWarningsCount >= 1);
  const bocProp = invRes.proposals.find((p) => p.codeKey === 'BOC');
  assert.ok(bocProp.engineeringWarnings.some((w) => /LOWER than FL/i.test(w)));
});

test('civilDesignRules: distinguishes attached vs detached sidewalk and flags ADA cross/running slopes', () => {
  const pts = [
    { number: 1, northing: 5000, easting: 5000, elevation: 100.5, code: 'BOC', layer: 'Road' },
    { number: 2, northing: 5000, easting: 5100, elevation: 100.5, code: 'BOC', layer: 'Road' },
    // Detached sidewalk 5 ft behind BOC, 5 ft wide, with steep 4% cross-slope (0.20 ft over 5 ft => ADA warning!)
    { number: 3, northing: 5005, easting: 5000, elevation: 100.6, code: 'SW', layer: 'Road' },
    { number: 4, northing: 5005, easting: 5100, elevation: 100.6, code: 'SW', layer: 'Road' },
    { number: 5, northing: 5010, easting: 5000, elevation: 100.8, code: 'SW', layer: 'Road' },
    { number: 6, northing: 5010, easting: 5100, elevation: 100.8, code: 'SW', layer: 'Road' }
  ];

  const res = reasonAutoLinework(pts);
  const swEdges = res.proposals.filter((p) => p.categoryId === 'sidewalk');
  assert.equal(swEdges.length, 2, 'should split 5 ft sidewalk into 2 parallel edges');
  assert.ok(res.designAssociations.some((d) => d.type === 'sidewalk-design' && /Detached Sidewalk/i.test(d.title)));
  assert.ok(res.designAssociations.some((d) => d.type === 'sidewalk-design' && /Standard Municipal \/ ADA/i.test(d.title)));
  assert.ok(swEdges[0].engineeringWarnings.some((w) => /ADA cross-slope warning/i.test(w)));
});

test('civilDesignRules: splits unnumbered crosswalk into parallel transverse stripes & associates with road and ramps', () => {
  const pts = [
    // North-South road (EOP1 & EOP2, 24 ft wide)
    { number: 1, northing: 5000, easting: 5000, elevation: 100, code: 'EOP1', layer: 'Road' },
    { number: 2, northing: 5050, easting: 5000, elevation: 100, code: 'EOP1', layer: 'Road' },
    { number: 3, northing: 5100, easting: 5000, elevation: 100, code: 'EOP1', layer: 'Road' },
    { number: 4, northing: 5000, easting: 5024, elevation: 100, code: 'EOP2', layer: 'Road' },
    { number: 5, northing: 5050, easting: 5024, elevation: 100, code: 'EOP2', layer: 'Road' },
    { number: 6, northing: 5100, easting: 5024, elevation: 100, code: 'EOP2', layer: 'Road' },
    // 10 ft wide East-West crosswalk spanning across the 24 ft road (zig-zag shot order)
    { number: 7, northing: 5045, easting: 5000, elevation: 100, code: 'XWALK', layer: 'Road' },
    { number: 8, northing: 5055, easting: 5000, elevation: 100, code: 'XWALK', layer: 'Road' },
    { number: 9, northing: 5045, easting: 5024, elevation: 100, code: 'XWALK', layer: 'Road' },
    { number: 10, northing: 5055, easting: 5024, elevation: 100, code: 'XWALK', layer: 'Road' },
    // ADA ramps at both ends of crosswalk
    { number: 11, northing: 5050, easting: 4997, elevation: 100.2, code: 'RAMP', layer: 'Road' },
    { number: 12, northing: 5050, easting: 5027, elevation: 100.2, code: 'RAMP', layer: 'Road' }
  ];

  const intent = parseReasoningIntent('crosswalks only');
  assert.ok(intent.allowedCategories.has('crosswalk'));

  const res = reasonAutoLinework(pts);
  const xwProps = res.proposals.filter((p) => p.categoryId === 'crosswalk');
  assert.equal(xwProps.length, 2, 'should split crosswalk corners into 2 transverse stripes across road');
  assert.ok(res.designAssociations.some((d) => d.type === 'crosswalk-design' && /Crosswalk Crossing/i.test(d.title)));
  assert.ok(xwProps[0].engineeringNotes.some((n) => /~90°/.test(n) && /RAMP/i.test(n)));
});

test('civilDesignRules: breaks fence cleanly at GATE shot & associates fence with boundary and building', () => {
  const pts = [
    // Boundary line along N=5000
    { number: 1, northing: 5000, easting: 5000, elevation: 100, code: 'BNDRY', layer: 'Boundary' },
    { number: 2, northing: 5000, easting: 5100, elevation: 100, code: 'BNDRY', layer: 'Boundary' },
    // Fence 1.2 ft inside boundary, with GATE shot squarely between Pt 4 and Pt 5
    { number: 3, northing: 5001.2, easting: 5000, elevation: 100, code: 'CLF', layer: 'Boundary' },
    { number: 4, northing: 5001.2, easting: 5040, elevation: 100, code: 'CLF', layer: 'Boundary' },
    { number: 5, northing: 5001.2, easting: 5052, elevation: 100, code: 'CLF', layer: 'Boundary' },
    { number: 6, northing: 5001.2, easting: 5098, elevation: 100, code: 'CLF', layer: 'Boundary' },
    // Standalone GATE marker inside the 12 ft opening
    { number: 7, northing: 5001.2, easting: 5046, elevation: 100, code: 'GATE', layer: 'Boundary' },
    // Building corner within 2.5 ft of fence endpoint Pt 6
    { number: 8, northing: 5002, easting: 5100, elevation: 100, code: 'BLDG', layer: 'Boundary' },
    { number: 9, northing: 5002, easting: 5130, elevation: 100, code: 'BLDG', layer: 'Boundary' },
    { number: 10, northing: 5032, easting: 5130, elevation: 100, code: 'BLDG', layer: 'Boundary' },
    { number: 11, northing: 5032, easting: 5100, elevation: 100, code: 'BLDG', layer: 'Boundary' }
  ];

  const res = reasonAutoLinework(pts);
  const fenceRuns = res.proposals.filter((p) => p.codeKey === 'CLF');
  assert.equal(fenceRuns.length, 2, 'fence should break into 2 runs at GATE shot');
  assert.deepEqual(fenceRuns[0].pointNumbers, [3, 4]);
  assert.deepEqual(fenceRuns[1].pointNumbers, [5, 6]);
  assert.ok(fenceRuns[0].reasons.some((r) => /Split fence at Gate GATE/i.test(r)));

  const gateSkip = res.skipped.find((s) => s.codeKey === 'GATE');
  assert.ok(gateSkip && gateSkip.isGateMarker === true);

  // Fence should be associated with Boundary and Building tie-in
  assert.ok(res.designAssociations.some((d) => d.type === 'fence-design' && /Boundary/i.test(d.title)));
  assert.ok(fenceRuns[1].engineeringNotes.some((n) => /BLDG/i.test(n)));
});

test('civilDesignRules: explains curb gap at driveway apron & detects street T-intersection', () => {
  const pts = [
    // East-West street BOC with a 16 ft driveway cut between Pt 2 & Pt 3
    { number: 1, northing: 5000, easting: 5000, elevation: 100.5, code: 'BOC', layer: 'Road' },
    { number: 2, northing: 5000, easting: 5020, elevation: 100.5, code: 'BOC', layer: 'Road' },
    { number: 3, northing: 5000, easting: 5036, elevation: 100.5, code: 'BOC', layer: 'Road' },
    { number: 4, northing: 5000, easting: 5056, elevation: 100.5, code: 'BOC', layer: 'Road' },
    // Driveway apron leading up into that gap
    { number: 5, northing: 5000, easting: 5028, elevation: 100.1, code: 'DWY', layer: 'Road' },
    { number: 6, northing: 5035, easting: 5028, elevation: 100.8, code: 'DWY', layer: 'Road' },
    // Intersecting street centerlines (T-intersection)
    { number: 7, northing: 4985, easting: 5000, elevation: 100.2, code: 'CL1', layer: 'Road' },
    { number: 8, northing: 4985, easting: 5120, elevation: 100.2, code: 'CL1', layer: 'Road' },
    { number: 9, northing: 4985, easting: 5060, elevation: 100.2, code: 'CL2', layer: 'Road' },
    { number: 10, northing: 4900, easting: 5060, elevation: 100.2, code: 'CL2', layer: 'Road' }
  ];

  const res = reasonAutoLinework(pts);
  assert.ok(res.designAssociations.some((d) => d.type === 'driveway-break'), 'should associate DWY with BOC curb cut');
  assert.ok(res.designAssociations.some((d) => d.type === 'intersection'), 'should detect T-intersection of CL1 & CL2');

  // Unfamiliar code crossing CL1 perpendicularly should guess crosswalk
  const withUnk = [
    ...pts,
    { number: 20, northing: 4978, easting: 5090, elevation: 100.2, code: 'ZSTRP', layer: 'Topo' },
    { number: 21, northing: 4992, easting: 5090, elevation: 100.2, code: 'ZSTRP', layer: 'Topo' }
  ];
  const unkRes = reasonAutoLinework(withUnk);
  const unk = unkRes.unfamiliarCodes.find((u) => u.baseCode === 'ZSTRP');
  assert.ok(unk);
  assert.equal(unk.guessedCategoryId, 'crosswalk');
});
