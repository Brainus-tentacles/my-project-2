import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyPointCode,
  computePrincipalAxis,
  detectParallelCorridor,
  orderClosedPolygon,
  parseReasoningIntent,
  reasonAutoLinework,
  synthesizeCenterlinePoints
} from '../src/dashboard/lineworkReasoner.js';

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
  assert.equal(classifyPointCode('PP').category.id, 'point-only');
  assert.equal(classifyPointCode('').category.id, 'point-only');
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
