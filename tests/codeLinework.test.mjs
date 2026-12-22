import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildLineworkSpecsFromCodes,
  extractPointCodeKey,
  filterPointsByCodes,
  getCodeColor,
  groupPointsByCode,
  orderPointsForConnection,
  serializePointsByCodeCsv
} from '../src/dashboard/codeLinework.js';
import { createStore } from '../src/dashboard/store.js';

function createMockStorage() {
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

const SAMPLE_POINTS = [
  { number: 101, northing: 5000, easting: 5000, elevation: 100, code: 'EOP1 ST', layer: 'Road' },
  { number: 102, northing: 5000, easting: 5050, elevation: 100, code: 'EOP1', layer: 'Road' },
  { number: 103, northing: 5000, easting: 5100, elevation: 100, code: 'EOP1 END', layer: 'Road' },
  { number: 104, northing: 5024, easting: 5000, elevation: 100, code: 'B EOP2', layer: 'Road' },
  { number: 105, northing: 5024, easting: 5100, elevation: 100, code: 'E EOP2', layer: 'Road' },
  { number: 106, northing: 5100, easting: 5000, elevation: 101, code: 'FNC1', layer: 'Boundary' },
  { number: 107, northing: 5100, easting: 5040, elevation: 101, code: 'FNC1', layer: 'Boundary' },
  { number: 108, northing: 5130, easting: 5040, elevation: 101, code: 'FNC1', layer: 'Boundary' },
  { number: 109, northing: 5130, easting: 5000, elevation: 101, code: 'FNC1', layer: 'Boundary' },
  { number: 110, northing: 5060, easting: 5020, elevation: 100.5, code: 'TREE 12 OAK', layer: 'Topo' },
  { number: 111, northing: 5070, easting: 5030, elevation: 100.2, code: 'IPF 5/8 REBAR', layer: 'Boundary' },
  { number: 112, northing: 5080, easting: 5080, elevation: 100.1, code: '', layer: 'Topo' }
];

test('codeLinework: extractPointCodeKey handles string, base, and exact modes', () => {
  assert.equal(extractPointCodeKey('EOP1 ST', 'string'), 'EOP1');
  assert.equal(extractPointCodeKey('B EOP2', 'string'), 'EOP2');
  assert.equal(extractPointCodeKey('CLS BLDG1', 'string'), 'BLDG1');
  assert.equal(extractPointCodeKey('IPF 5/8 REBAR', 'string'), 'IPF');
  assert.equal(extractPointCodeKey('  ', 'string'), 'UNCODED');

  assert.equal(extractPointCodeKey('EOP1 ST', 'base'), 'EOP');
  assert.equal(extractPointCodeKey('B EOP2', 'base'), 'EOP');
  assert.equal(extractPointCodeKey('100', 'base'), '100');

  assert.equal(extractPointCodeKey('ipf  5/8 rebar', 'exact'), 'IPF 5/8 REBAR');
  assert.equal(extractPointCodeKey('', 'exact'), 'UNCODED');
});

test('codeLinework: groupPointsByCode separates points cleanly by code', () => {
  const stringGroups = groupPointsByCode(SAMPLE_POINTS, 'string');
  const keys = stringGroups.map((g) => g.key);
  assert.deepEqual(keys, ['EOP1', 'EOP2', 'FNC1', 'IPF', 'TREE', 'UNCODED']);

  const eop1 = stringGroups.find((g) => g.key === 'EOP1');
  assert.equal(eop1.count, 3);
  assert.deepEqual(eop1.pointNumbers, [101, 102, 103]);
  assert.equal(eop1.layer, 'Road');
  assert.equal(eop1.canConnect, true);
  assert.equal(eop1.color, getCodeColor('EOP1'));

  const tree = stringGroups.find((g) => g.key === 'TREE');
  assert.equal(tree.count, 1);
  assert.equal(tree.canConnect, false);

  const baseGroups = groupPointsByCode(SAMPLE_POINTS, 'base');
  const eopAll = baseGroups.find((g) => g.key === 'EOP');
  assert.equal(eopAll.count, 5);
  assert.deepEqual(eopAll.pointNumbers, [101, 102, 103, 104, 105]);
});

test('codeLinework: filterPointsByCodes isolates chosen codes', () => {
  const all = filterPointsByCodes(SAMPLE_POINTS, [], 'string');
  assert.equal(all.length, SAMPLE_POINTS.length);

  const isolated = filterPointsByCodes(SAMPLE_POINTS, ['EOP1', 'FNC1'], 'string');
  assert.deepEqual(
    isolated.map((p) => p.number),
    [101, 102, 103, 106, 107, 108, 109]
  );
});

test('codeLinework: orderPointsForConnection supports asc, desc, and nearest-neighbor', () => {
  const scrambled = [
    { number: 201, northing: 0, easting: 0 },
    { number: 202, northing: 0, easting: 100 },
    { number: 203, northing: 0, easting: 20 },
    { number: 204, northing: 0, easting: 50 }
  ];

  assert.deepEqual(
    orderPointsForConnection(scrambled, 'point-number').map((p) => p.number),
    [201, 202, 203, 204]
  );
  assert.deepEqual(
    orderPointsForConnection(scrambled, 'point-number-desc').map((p) => p.number),
    [204, 203, 202, 201]
  );
  assert.deepEqual(
    orderPointsForConnection(scrambled, 'nearest-neighbor').map((p) => p.number),
    [201, 203, 204, 202]
  );
});

test('codeLinework: buildLineworkSpecsFromCodes creates separate and combined linework', () => {
  const sep = buildLineworkSpecsFromCodes(SAMPLE_POINTS, ['EOP1', 'FNC1', 'TREE'], {
    mode: 'string',
    connectMode: 'separate',
    orderMode: 'point-number',
    closedByCode: { FNC1: true },
    nameByCode: { EOP1: 'North Edge Pavement' }
  });

  assert.equal(sep.specs.length, 2);
  assert.equal(sep.skipped.length, 1);
  assert.equal(sep.skipped[0].code, 'TREE');

  const eopSpec = sep.specs.find((s) => s.code === 'EOP1');
  assert.equal(eopSpec.name, 'North Edge Pavement');
  assert.deepEqual(eopSpec.pointNumbers, [101, 102, 103]);
  assert.equal(eopSpec.closed, false);
  assert.equal(Math.round(eopSpec.length), 100);

  const fncSpec = sep.specs.find((s) => s.code === 'FNC1');
  assert.equal(fncSpec.closed, true);
  assert.equal(Math.round(fncSpec.length), 140); // 40 + 30 + 40 + 30
  assert.equal(Math.round(fncSpec.area.sqFt), 1200); // 40 * 30

  // Exclude an outlier point from EOP1
  const excl = buildLineworkSpecsFromCodes(SAMPLE_POINTS, ['EOP1'], {
    excludePointNumbers: [102]
  });
  assert.deepEqual(excl.specs[0].pointNumbers, [101, 103]);

  // Combined mode across single-point codes TREE + IPF
  const combined = buildLineworkSpecsFromCodes(SAMPLE_POINTS, ['TREE', 'IPF'], {
    connectMode: 'combined',
    combinedName: 'Tree to Pin Tie',
    combinedLayer: 'Boundary'
  });
  assert.equal(combined.specs.length, 1);
  assert.equal(combined.specs[0].name, 'Tree to Pin Tie');
  assert.equal(combined.specs[0].layer, 'Boundary');
  assert.deepEqual(combined.specs[0].pointNumbers, [110, 111]);

  // Manual pick order inside an isolated code
  const manual = buildLineworkSpecsFromCodes(SAMPLE_POINTS, ['FNC1'], {
    orderMode: 'manual',
    customSequenceByCode: { FNC1: [109, 106, 108] }
  });
  assert.deepEqual(manual.specs[0].pointNumbers, [109, 106, 108]);
});

test('codeLinework: serializePointsByCodeCsv exports only isolated codes', () => {
  const csv = serializePointsByCodeCsv(SAMPLE_POINTS, ['EOP2'], 'string');
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, 3); // header + 2 EOP2 points
  assert.match(lines[1], /^104,/);
  assert.match(lines[2], /^105,/);
});

test('store: addLineworkBatch persists multiple code-generated linework strings', () => {
  const storage = createMockStorage();
  const store = createStore(storage);
  store.addProject({ name: 'Code Test Job', points: SAMPLE_POINTS });

  const { specs } = buildLineworkSpecsFromCodes(SAMPLE_POINTS, ['EOP1', 'EOP2', 'FNC1'], {
    closedByCode: { FNC1: true }
  });
  const created = store.addLineworkBatch(specs);
  assert.equal(created.length, 3);

  const reloaded = createStore(storage);
  const proj = reloaded.getActiveProject();
  assert.equal(proj.linework.length, 3);
  assert.deepEqual(proj.linework.map((lw) => lw.name), [
    'EOP1 Linework',
    'EOP2 Linework',
    'FNC1 Linework'
  ]);
  assert.equal(proj.linework[2].closed, true);
});
