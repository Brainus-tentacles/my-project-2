import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyPointCode,
  computePrincipalAxis,
  detectParallelCorridor,
  guessUnknownCodeCategory,
  normalizeLearnedCodeKey,
  orderClosedPolygon,
  parseCodeCombo,
  parseReasoningIntent,
  reasonAutoLinework,
  synthesizeCenterlinePoints
} from '../src/dashboard/lineworkReasoner.js';
import { createStore } from '../src/dashboard/store.js';

test('lineworkReasoner: classifies real-world survey codes accurately', () => {
  assert.equal(classifyPointCode('EOP').category.id, 'road');
  assert.equal(classifyPointCode('BOC1').category.id, 'road');
  assert.equal(classifyPointCode('FL ST').category.id, 'road');
  assert.equal(classifyPointCode('SW').category.id, 'sidewalk');
  assert.equal(classifyPointCode('SDWK-L').category.id, 'sidewalk');
  assert.equal(classifyPointCode('SDWK-L').side, 'L');
  assert.equal(classifyPointCode('SDWK-L').hasExplicitString, true);
  assert.equal(classifyPointCode('BLDG').category.id, 'building');
  assert.equal(classifyPointCode('BNDRY').category.id, 'boundary');
  assert.equal(classifyPointCode('FNC').category.id, 'fence');
  assert.equal(classifyPointCode('SS').category.id, 'utility');
  assert.equal(classifyPointCode('DITCH').category.id, 'drainage');

  // Point-only features must be flagged so they aren't connected
  assert.equal(classifyPointCode('TREE 14 OAK').category.id, 'point-only');
  assert.equal(classifyPointCode('BM').category.id, 'point-only');
  assert.equal(classifyPointCode('MH').category.id, 'point-only');
  assert.equal(classifyPointCode('GS').category.id, 'point-only');
  assert.equal(classifyPointCode('UP').category.id, 'point-only');
  assert.equal(classifyPointCode('PP POLE').category.id, 'point-only');
  assert.equal(classifyPointCode('').category.id, 'point-only');

  // Pipes (including PP = Plastic Pipe & sized pipe descriptions)
  for (const pipeCode of ['RCP', 'CMP', 'MP', 'PP', 'POLY', 'HDPE', 'PVC', '18RCP', '24" CMP', '12 PP']) {
    const cls = classifyPointCode(pipeCode);
    assert.equal(cls.category.id, 'utility', `${pipeCode} should be utility/pipe`);
    assert.equal(cls.isPipe, true, `${pipeCode} should set isPipe=true`);
    assert.equal(cls.isUnknown, false, `${pipeCode} should be recognized`);
  }

  // Utility markers / boxes that don't usually need linework
  for (const utilPt of ['FOMK', 'ECB', 'UGECB', 'GLM', 'ELMK', 'WMK', 'UGEMK', 'FOHH', 'EJB']) {
    const cls = classifyPointCode(utilPt);
    assert.equal(cls.category.id, 'point-only', `${utilPt} should default to point-only`);
    assert.equal(cls.isUtilityPoint, true, `${utilPt} should set isUtilityPoint=true`);
    assert.equal(cls.isUnknown, false, `${utilPt} should be recognized`);
  }

  // Search ties (point-only, no linework)
  for (const srchCode of ['SRCH', 'srch', 'SEARCH', 'SRCHTIE', 'STIE', 'SRCH IRF']) {
    const cls = classifyPointCode(srchCode);
    assert.equal(cls.category.id, 'point-only', `${srchCode} should be point-only`);
    assert.equal(cls.isSearchTie, true, `${srchCode} should set isSearchTie=true`);
    assert.equal(cls.isUnknown, false, `${srchCode} should be recognized`);
    assert.match(cls.reason, /search tie/i);
  }

  // Found iron rods (IRF/FIR), LB-numbered capped irons, and concrete monuments (FCM/CMF)
  const irf = classifyPointCode('IRF');
  assert.equal(irf.category.id, 'boundary');
  assert.equal(irf.isBoundaryMonument, true);
  assert.equal(irf.isIron, true);
  assert.equal(irf.isUnknown, false);
  assert.match(irf.codeMeaning, /Iron Rod Found/i);

  const fir = classifyPointCode('fir');
  assert.equal(fir.category.id, 'boundary');
  assert.equal(fir.isBoundaryMonument, true);
  assert.equal(fir.isIron, true);
  assert.equal(fir.isUnknown, false);
  assert.match(fir.codeMeaning, /Found Iron Rod/i);

  for (const lbCode of ['LB6845', 'LB 6845', 'LB#6845', 'LB-6845', 'IRF LB 6845', 'FIR LB6845', 'CAP LB 6845']) {
    const cls = classifyPointCode(lbCode);
    assert.equal(cls.category.id, 'boundary', `${lbCode} should be boundary`);
    assert.equal(cls.isBoundaryMonument, true, `${lbCode} should be boundary monument`);
    assert.equal(cls.isIron, true, `${lbCode} should be iron`);
    assert.equal(cls.lbNumber, '6845', `${lbCode} should extract LB number`);
    assert.equal(cls.isUnknown, false, `${lbCode} should be recognized`);
  }

  const fcm = classifyPointCode('FCm');
  assert.equal(fcm.category.id, 'boundary');
  assert.equal(fcm.isBoundaryMonument, true);
  assert.equal(fcm.isUnknown, false);
  assert.match(fcm.codeMeaning, /Found Concrete Monument/i);

  const cmf = classifyPointCode('CMF');
  assert.equal(cmf.category.id, 'boundary');
  assert.equal(cmf.isBoundaryMonument, true);
  assert.equal(cmf.isUnknown, false);
  assert.match(cmf.codeMeaning, /Concrete Monument Found/i);

  const fcmLb = classifyPointCode('FCM LB 4512');
  assert.equal(fcmLb.category.id, 'boundary');
  assert.equal(fcmLb.isBoundaryMonument, true);
  assert.equal(fcmLb.lbNumber, '4512');
  assert.match(fcmLb.codeMeaning, /Found Concrete Monument \(LB 4512\)/i);
});

test('lineworkReasoner: splits unnumbered zig-zag road EOP shots into two parallel edges', () => {
  // 24 ft wide East-West road, all points coded simply "EOP" in zig-zag order
  const roadPts = [
    { number: 1, northing: 5000, easting: 5000, elevation: 100, code: 'EOP', layer: 'Road' },
    { number: 2, northing: 5024, easting: 5000, elevation: 100, code: 'EOP', layer: 'Road' },
    { number: 3, northing: 5000, easting: 5050, elevation: 100.5, code: 'EOP', layer: 'Road' },
    { number: 4, northing: 5024, easting: 5050, elevation: 100.5, code: 'EOP', layer: 'Road' },
    { number: 5, northing: 5000, easting: 5100, elevation: 101, code: 'EOP', layer: 'Road' },
    { number: 6, northing: 5024, easting: 5100, elevation: 101, code: 'EOP', layer: 'Road' },
    { number: 7, northing: 5000, easting: 5150, elevation: 101.5, code: 'EOP', layer: 'Road' },
    { number: 8, northing: 5024, easting: 5150, elevation: 101.5, code: 'EOP', layer: 'Road' }
  ];

  const axis = computePrincipalAxis(roadPts);
  assert.ok(axis.linearity > 2);

  const res = reasonAutoLinework(roadPts);
  assert.equal(res.proposals.length, 2);
  assert.equal(res.summary.corridorsDetected, 1);

  const edgeNums = res.proposals.map((p) => p.pointNumbers);
  assert.deepEqual(edgeNums[0], [2, 4, 6, 8]);
  assert.deepEqual(edgeNums[1], [1, 3, 5, 7]);
  assert.ok(Math.abs(res.proposals[0].widthFt - 24) < 0.2);

  const cl = res.insights[0].centerlinePoints;
  assert.ok(cl.length >= 2);
  for (const cp of cl) {
    assert.ok(Math.abs(cp.northing - 5012) < 0.2);
  }
});

test('lineworkReasoner: splits U-turn sidewalk shots into two parallel 5 ft edges', () => {
  // Crew walked North on West edge, crossed East 5 ft, walked South on East edge
  const swPts = [
    { number: 10, northing: 5000, easting: 5000, elevation: 100, code: 'SW', layer: 'Road' },
    { number: 11, northing: 5025, easting: 5000, elevation: 100, code: 'SW', layer: 'Road' },
    { number: 12, northing: 5050, easting: 5000, elevation: 100, code: 'SW', layer: 'Road' },
    { number: 13, northing: 5050, easting: 5005, elevation: 100, code: 'SW', layer: 'Road' },
    { number: 14, northing: 5025, easting: 5005, elevation: 100, code: 'SW', layer: 'Road' },
    { number: 15, northing: 5000, easting: 5005, elevation: 100, code: 'SW', layer: 'Road' }
  ];

  const split = detectParallelCorridor(swPts, classifyPointCode('SW').category);
  assert.ok(split);
  assert.ok(split.method === 'pca-bimodal' || split.method === 'u-turn');
  assert.ok(Math.abs(split.widthFt - 5) < 0.2);

  const res = reasonAutoLinework(swPts);
  assert.equal(res.proposals.length, 2);
  assert.equal(res.proposals[0].categoryId, 'sidewalk');
  assert.equal(res.summary.corridorsDetected, 1);
  assert.ok(Math.abs(res.insights[0].widthFt - 5) < 0.2);
  assert.equal(res.insights[0].suggestedCode, 'SW_CL');
});

test('lineworkReasoner: splits disconnected runs across large gaps (e.g. driveway/intersection)', () => {
  const fencePts = [
    { number: 1, northing: 5000, easting: 5000, elevation: 100, code: 'FNC', layer: 'Boundary' },
    { number: 2, northing: 5000, easting: 5020, elevation: 100, code: 'FNC', layer: 'Boundary' },
    { number: 3, northing: 5000, easting: 5040, elevation: 100, code: 'FNC', layer: 'Boundary' },
    // 100 ft gap
    { number: 4, northing: 5000, easting: 5140, elevation: 100, code: 'FNC', layer: 'Boundary' },
    { number: 5, northing: 5000, easting: 5160, elevation: 100, code: 'FNC', layer: 'Boundary' }
  ];

  const res = reasonAutoLinework(fencePts);
  assert.equal(res.proposals.length, 2);
  assert.deepEqual(res.proposals[0].pointNumbers, [1, 2, 3]);
  assert.deepEqual(res.proposals[1].pointNumbers, [4, 5]);
  assert.ok(res.proposals[0].reasons.some((r) => /gap/i.test(r)));
});

test('lineworkReasoner: auto-closes building polygon and uncrosses bowtie ordering', () => {
  // Scrambled rectangle corners that would cross in point-number order
  const bldgPts = [
    { number: 20, northing: 5000, easting: 5000, elevation: 100, code: 'BLDG', layer: 'Boundary' },
    { number: 21, northing: 5030, easting: 5040, elevation: 100, code: 'BLDG', layer: 'Boundary' }, // diagonal jump!
    { number: 22, northing: 5000, easting: 5040, elevation: 100, code: 'BLDG', layer: 'Boundary' },
    { number: 23, northing: 5030, easting: 5000, elevation: 100, code: 'BLDG', layer: 'Boundary' }
  ];

  const polyRes = orderClosedPolygon(bldgPts);
  assert.equal(polyRes.points.length, 4);

  const res = reasonAutoLinework(bldgPts);
  assert.equal(res.proposals.length, 1);
  assert.equal(res.proposals[0].closed, true);
  assert.equal(Math.round(res.proposals[0].area.sqFt), 1200);
  assert.equal(Math.round(res.proposals[0].length), 140);
});

test('lineworkReasoner: skips point-only codes unless forced and flags utility elevation jumps', () => {
  const mixed = [
    { number: 1, northing: 5000, easting: 5000, elevation: 100, code: 'TREE', layer: 'Topo' },
    { number: 2, northing: 5020, easting: 5010, elevation: 100, code: 'TREE', layer: 'Topo' },
    { number: 3, northing: 5000, easting: 5050, elevation: 100, code: 'BM', layer: 'Control' },
    { number: 4, northing: 5010, easting: 5000, elevation: 100, code: 'SS', layer: 'Utility' },
    { number: 5, northing: 5010, easting: 5020, elevation: 90, code: 'SS', layer: 'Utility' }, // 10 ft drop (invert vs rim!)
    { number: 6, northing: 5010, easting: 5040, elevation: 89.8, code: 'SS', layer: 'Utility' }
  ];

  const res = reasonAutoLinework(mixed);
  assert.equal(res.proposals.length, 1);
  assert.equal(res.proposals[0].codeKey, 'SS');
  assert.equal(res.proposals[0].hasWarning, true);
  assert.ok(res.proposals[0].reasons.some((r) => /elevation jump/i.test(r)));

  const skippedTree = res.skipped.find((s) => s.codeKey === 'TREE');
  assert.ok(skippedTree);
  assert.equal(skippedTree.canForce, true);

  // Force connecting TREE should include it
  const forced = reasonAutoLinework(mixed, { forceCodes: ['TREE'] });
  assert.ok(forced.proposals.some((p) => p.codeKey === 'TREE'));
});

test('lineworkReasoner: respects natural-language reasoning prompt intent', () => {
  const intent = parseReasoningIntent('connect only roads and sidewalks, close buildings, split gaps over 25 ft, include centerlines');
  assert.ok(intent.allowedCategories.has('road'));
  assert.ok(intent.allowedCategories.has('sidewalk'));
  assert.equal(intent.maxGapFt, 25);
  assert.equal(intent.includeCenterlines, true);
  assert.ok(intent.forceCloseCategories.has('building'));

  const pts = [
    { number: 1, northing: 5000, easting: 5000, elevation: 100, code: 'EOP', layer: 'Road' },
    { number: 2, northing: 5000, easting: 5040, elevation: 100, code: 'EOP', layer: 'Road' },
    { number: 3, northing: 5030, easting: 5000, elevation: 100, code: 'SW', layer: 'Road' },
    { number: 4, northing: 5030, easting: 5040, elevation: 100, code: 'SW', layer: 'Road' },
    { number: 5, northing: 5060, easting: 5000, elevation: 100, code: 'FNC', layer: 'Boundary' },
    { number: 6, northing: 5060, easting: 5040, elevation: 100, code: 'FNC', layer: 'Boundary' }
  ];

  const filtered = reasonAutoLinework(pts, { prompt: 'roads and sidewalks only' });
  assert.deepEqual(filtered.proposals.map((p) => p.codeKey), ['EOP', 'SW']);
  assert.ok(filtered.skipped.some((s) => s.codeKey === 'FNC'));
  // Cross-feature insight should note sidewalk alongside road!
  assert.ok(filtered.insights.some((i) => /sidewalk alongside road/i.test(i.title)));
});

test('lineworkReasoner: synthesizeCenterlinePoints computes midpoint alignment', () => {
  const sideA = [
    { number: 1, northing: 5000, easting: 5000, elevation: 100 },
    { number: 2, northing: 5000, easting: 5100, elevation: 102 }
  ];
  const sideB = [
    { number: 3, northing: 5020, easting: 5000, elevation: 100 },
    { number: 4, northing: 5020, easting: 5100, elevation: 102 }
  ];
  const cl = synthesizeCenterlinePoints(sideA, sideB);
  assert.equal(cl.length, 2);
  assert.equal(Math.round(cl[0].northing), 5010);
  assert.equal(Math.round(cl[0].easting), 5000);
  assert.equal(Math.round(cl[1].northing), 5010);
  assert.equal(Math.round(cl[1].easting), 5100);
});

test('lineworkReasoner: flags unfamiliar codes with helpful geometry guesses', () => {
  const unknownRoad = [
    { number: 1, northing: 5000, easting: 5000, elevation: 100, code: 'XTRK', layer: 'Topo' },
    { number: 2, northing: 5020, easting: 5000, elevation: 100, code: 'XTRK', layer: 'Topo' },
    { number: 3, northing: 5000, easting: 5050, elevation: 100, code: 'XTRK', layer: 'Topo' },
    { number: 4, northing: 5020, easting: 5050, elevation: 100, code: 'XTRK', layer: 'Topo' },
    { number: 5, northing: 5000, easting: 5100, elevation: 100, code: 'XTRK', layer: 'Topo' },
    { number: 6, northing: 5020, easting: 5100, elevation: 100, code: 'XTRK', layer: 'Topo' }
  ];
  const singleShot = [
    { number: 20, northing: 5050, easting: 5050, elevation: 100, code: 'ZQM', layer: 'Topo' }
  ];
  const layerHinted = [
    { number: 30, northing: 5100, easting: 5000, elevation: 100, code: 'ZZR1', layer: 'Utility' },
    { number: 31, northing: 5100, easting: 5040, elevation: 100, code: 'ZZR1', layer: 'Utility' }
  ];

  assert.equal(normalizeLearnedCodeKey('B ZZR2-L ST'), 'ZZR');
  assert.equal(classifyPointCode('XTRK', 'Topo').isUnknown, true);
  assert.equal(classifyPointCode('ZZR1', 'Utility').isUnknown, true);
  assert.equal(classifyPointCode('EOP', 'Road').isUnknown, false);

  const gRoad = guessUnknownCodeCategory(unknownRoad, 'XTRK', 'Topo');
  assert.equal(gRoad.categoryId, 'road');
  const gSingle = guessUnknownCodeCategory(singleShot, 'ZQM', 'Topo');
  assert.equal(gSingle.categoryId, 'point-only');

  const res = reasonAutoLinework([...unknownRoad, ...singleShot, ...layerHinted]);
  assert.equal(res.summary.unfamiliarCount, 3);
  assert.ok(res.unfamiliarCodes.some((u) => u.baseCode === 'XTRK' && u.guessedCategoryId === 'road'));
  assert.ok(res.unfamiliarCodes.some((u) => u.baseCode === 'ZQM' && u.guessedCategoryId === 'point-only'));
  assert.ok(res.unfamiliarCodes.some((u) => u.baseCode === 'ZZR' && u.layerSuggested === true));
});

test('lineworkReasoner: learns custom codes and applies category, layer, close & parallel rules', () => {
  const pts = [
    { number: 1, northing: 5000, easting: 5000, elevation: 100, code: 'XTRK', layer: 'Topo' },
    { number: 2, northing: 5020, easting: 5000, elevation: 100, code: 'XTRK', layer: 'Topo' },
    { number: 3, northing: 5000, easting: 5050, elevation: 100, code: 'XTRK', layer: 'Topo' },
    { number: 4, northing: 5020, easting: 5050, elevation: 100, code: 'XTRK', layer: 'Topo' },
    { number: 10, northing: 5100, easting: 5000, elevation: 100, code: 'PDD1', layer: 'Topo' },
    { number: 11, northing: 5100, easting: 5020, elevation: 100, code: 'PDD1', layer: 'Topo' },
    { number: 12, northing: 5120, easting: 5020, elevation: 100, code: 'PDD1', layer: 'Topo' },
    { number: 13, northing: 5120, easting: 5000, elevation: 100, code: 'PDD1', layer: 'Topo' },
    { number: 20, northing: 5200, easting: 5000, elevation: 100, code: 'BSH', layer: 'Topo' },
    { number: 21, northing: 5210, easting: 5010, elevation: 100, code: 'BSH', layer: 'Topo' }
  ];

  const learned = [
    { code: 'XTRK', categoryId: 'road', label: 'Haul Road Edge', layer: 'Road', splitParallel: false },
    { code: 'PDD', categoryId: 'building', label: 'Equipment Pad', layer: 'Boundary', closed: true },
    { code: 'BSH', categoryId: 'point-only', label: 'Shrub / Bush', layer: 'Topo' }
  ];

  const res = reasonAutoLinework(pts, { learnedCodes: learned });
  assert.equal(res.summary.unfamiliarCount, 0);
  assert.equal(res.summary.learnedAppliedCount, 3);

  const xtrk = res.proposals.find((p) => p.codeKey === 'XTRK');
  assert.ok(xtrk);
  assert.equal(xtrk.categoryId, 'road');
  assert.equal(xtrk.layer, 'Road');
  assert.equal(xtrk.isLearned, true);
  assert.equal(xtrk.isUnknown, false);
  assert.equal(res.proposals.filter((p) => p.codeKey === 'XTRK').length, 1); // splitParallel: false respected
  assert.ok(xtrk.reasons.some((r) => /Haul Road Edge/.test(r)));

  const pdd = res.proposals.find((p) => p.codeKey === 'PDD1');
  assert.ok(pdd);
  assert.equal(pdd.categoryId, 'building');
  assert.equal(pdd.closed, true);
  assert.equal(pdd.isLearned, true);

  const skippedBsh = res.skipped.find((s) => s.codeKey === 'BSH');
  assert.ok(skippedBsh);
  assert.equal(skippedBsh.isLearned, true);
  assert.equal(skippedBsh.isUnknown, false);
});

test('store: persists learned codes across reload and merges them via sync envelope', () => {
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k)
  };

  const storeA = createStore(storage);
  storeA.learnCode({
    code: 'clb',
    categoryId: 'road',
    label: 'Concrete Lip',
    layer: 'Road',
    examples: ['CLB1', 'CLB2']
  });
  storeA.learnCodesBatch([
    { code: 'STMP', categoryId: 'point-only', label: 'Tree Stump', layer: 'Topo' },
    { code: 'XDRN', categoryId: 'drainage', label: 'Cross Drain', layer: 'Utility', updatedAt: 5000 }
  ]);

  assert.equal(storeA.getLearnedCodes().length, 3);
  assert.equal(storeA.getLearnedCodes()[0].code, 'CLB');

  // Reload from same storage verifies persistence
  const storeReloaded = createStore(storage);
  assert.equal(storeReloaded.getLearnedCodes().length, 3);
  const clb = storeReloaded.getLearnedCodes().find((c) => c.code === 'CLB');
  assert.equal(clb.label, 'Concrete Lip');
  assert.equal(clb.categoryId, 'road');

  // Export & apply sync envelope onto a second device store
  const env = storeReloaded.exportSyncEnvelope({ deviceId: 'dev_a', deviceLabel: 'Field Tablet', platform: 'android' });
  const memB = new Map();
  const storeB = createStore({
    getItem: (k) => (memB.has(k) ? memB.get(k) : null),
    setItem: (k, v) => memB.set(k, String(v)),
    removeItem: (k) => memB.delete(k)
  });
  storeB.learnCode({ code: 'XDRN', categoryId: 'utility', label: 'Old Def', updatedAt: 1000 });
  const syncRes = storeB.applySyncEnvelope(env);
  assert.equal(syncRes.learnedCodesMerged, 3);
  assert.equal(storeB.getLearnedCodes().find((c) => c.code === 'XDRN').categoryId, 'drainage');

  // Forget removes from store & persistence
  assert.equal(storeReloaded.forgetLearnedCode('STMP'), true);
  assert.equal(storeReloaded.getLearnedCodes().length, 2);
});

test('lineworkReasoner: parses code combos and connects EA+EC junction points both ways', () => {
  assert.deepEqual(parseCodeCombo('EA+EC'), ['EA', 'EC']);
  assert.deepEqual(parseCodeCombo('EA + EC'), ['EA', 'EC']);
  assert.deepEqual(parseCodeCombo('B EA1+EC2 ST'), ['EA1', 'EC2']);
  assert.deepEqual(parseCodeCombo('18" RCP+CB'), ['18RCP', 'CB']);

  const comboCls = classifyPointCode('EA+EC');
  assert.equal(comboCls.isCombo, true);
  assert.equal(comboCls.isUnknown, false);
  assert.deepEqual(comboCls.comboCodes, ['EA', 'EC']);
  assert.match(comboCls.reason, /Edge of Asphalt/i);
  assert.match(comboCls.reason, /Edge of Concrete/i);

  // Asphalt edge runs East-West; concrete edge meets it at Pt 3 (EA+EC)
  // Even though EC was shot going away starting after EA, both EA and EC include Pt 3!
  const pts = [
    { number: 1, northing: 5000, easting: 5000, elevation: 100, code: 'EA', layer: 'Road' },
    { number: 2, northing: 5000, easting: 5030, elevation: 100, code: 'EA', layer: 'Road' },
    { number: 3, northing: 5000, easting: 5060, elevation: 100, code: 'EA+EC', layer: 'Road' },
    { number: 4, northing: 5000, easting: 5090, elevation: 100, code: 'EA', layer: 'Road' },
    { number: 5, northing: 5000, easting: 5120, elevation: 100, code: 'EA', layer: 'Road' },
    { number: 6, northing: 5025, easting: 5060, elevation: 100, code: 'EC', layer: 'Road' },
    { number: 7, northing: 5050, easting: 5060, elevation: 100, code: 'EC', layer: 'Road' },
    // Utility point markers (no linework) and a 2-shot pipe run (connected!)
    { number: 8, northing: 5015, easting: 5010, elevation: 100, code: 'FOMK', layer: 'Utility' },
    { number: 9, northing: 5015, easting: 5040, elevation: 100, code: 'FOMK', layer: 'Utility' },
    { number: 10, northing: 5015, easting: 5070, elevation: 100, code: 'UGECB', layer: 'Utility' },
    { number: 11, northing: 5015, easting: 5100, elevation: 100, code: 'ECB', layer: 'Utility' },
    { number: 12, northing: 5015, easting: 5120, elevation: 100, code: 'GLM', layer: 'Utility' },
    { number: 13, northing: 4990, easting: 5020, elevation: 95, code: '18" RCP', layer: 'Utility' },
    { number: 14, northing: 4990, easting: 5080, elevation: 94.5, code: '18" RCP', layer: 'Utility' }
  ];

  const res = reasonAutoLinework(pts);
  assert.equal(res.summary.unfamiliarCount, 0);
  assert.equal(res.summary.comboJunctionsCount, 1);

  const ea = res.proposals.find((p) => p.codeKey === 'EA');
  const ec = res.proposals.find((p) => p.codeKey === 'EC');
  const rcp = res.proposals.find((p) => p.codeKey === 'RCP');
  assert.ok(ea && ec && rcp);

  assert.deepEqual(ea.pointNumbers, [1, 2, 3, 4, 5]);
  assert.deepEqual(ec.pointNumbers, [3, 6, 7]);
  assert.equal(ea.junctionPoints.length, 1);
  assert.equal(ec.junctionPoints.length, 1);
  assert.equal(ea.junctionPoints[0].pointNumber, 3);
  assert.equal(ec.junctionPoints[0].pointNumber, 3);
  assert.ok(ec.reasons.some((r) => /EA\+EC/i.test(r)));

  // Pipe is connected as a Pipe / Utility line
  assert.equal(rcp.isPipe, true);
  assert.equal(rcp.categoryId, 'utility');
  assert.deepEqual(rcp.pointNumbers, [13, 14]);

  // Utility markers are kept unconnected (point-only)
  for (const code of ['FOMK', 'UGECB', 'ECB', 'GLM']) {
    const sk = res.skipped.find((s) => s.codeKey === code);
    assert.ok(sk, `${code} should be kept unconnected`);
    assert.equal(sk.isUtilityPoint, true);
    assert.equal(sk.categoryId, 'point-only');
  }

  // Combo junction insight emitted
  assert.ok(res.insights.some((i) => i.type === 'junction' && /EA\+EC/i.test(i.title)));
});

test('lineworkReasoner: combo with an unfamiliar code queues only the unknown part for learning', () => {
  const pts = [
    { number: 1, northing: 5000, easting: 5000, elevation: 100, code: 'EA', layer: 'Road' },
    { number: 2, northing: 5000, easting: 5040, elevation: 100, code: 'EA+ZXY', layer: 'Road' },
    { number: 3, northing: 5025, easting: 5040, elevation: 100, code: 'ZXY', layer: 'Road' }
  ];

  const before = reasonAutoLinework(pts);
  assert.equal(before.summary.unfamiliarCount, 1);
  assert.equal(before.unfamiliarCodes[0].baseCode, 'ZXY');

  const after = reasonAutoLinework(pts, {
    learnedCodes: [{ code: 'ZXY', categoryId: 'fence', label: 'Vinyl Fence', layer: 'Boundary' }]
  });
  assert.equal(after.summary.unfamiliarCount, 0);
  const zxy = after.proposals.find((p) => p.codeKey === 'ZXY');
  assert.ok(zxy);
  assert.equal(zxy.categoryId, 'fence');
  assert.deepEqual(zxy.pointNumbers, [2, 3]);
});

test('lineworkReasoner: handles SRCH ties as point-only and recognizes LB/IRF/FIR/FCM/CMF monuments', () => {
  assert.deepEqual(parseCodeCombo('LB 6845'), ['LB6845']);
  assert.deepEqual(parseCodeCombo('LB# 6845'), ['LB6845']);
  assert.deepEqual(parseCodeCombo('EA+LB 6845'), ['EA', 'LB6845']);

  const pts = [
    { number: 1, northing: 5000, easting: 5000, elevation: 100, code: 'SRCH', layer: 'Control' },
    { number: 2, northing: 5010, easting: 5005, elevation: 100, code: 'SRCH', layer: 'Control' },
    { number: 3, northing: 5000, easting: 5100, elevation: 100, code: 'IRF', layer: 'Boundary' },
    { number: 4, northing: 5100, easting: 5100, elevation: 100, code: 'FIR', layer: 'Boundary' },
    { number: 5, northing: 5100, easting: 5000, elevation: 100, code: 'LB 6845', layer: 'Boundary' },
    { number: 6, northing: 5200, easting: 5000, elevation: 100, code: 'FCM', layer: 'Boundary' },
    { number: 7, northing: 5200, easting: 5100, elevation: 100, code: 'CMF', layer: 'Boundary' }
  ];

  const res = reasonAutoLinework(pts);
  assert.equal(res.summary.unfamiliarCount, 0);

  const srchSkip = res.skipped.find((s) => s.codeKey === 'SRCH');
  assert.ok(srchSkip);
  assert.equal(srchSkip.isSearchTie, true);
  assert.equal(srchSkip.categoryId, 'point-only');
  assert.match(srchSkip.categoryLabel, /Search Tie/i);
});
