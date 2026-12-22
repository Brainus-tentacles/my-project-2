import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildLineworkAIContext,
  formatContextPacketMarkdown,
  parseAIResponseText,
  requestCivilLineworkAI,
  runOfflineCivilAI,
  validateAIActions
} from '../src/dashboard/civilLineworkAI.js';
import { reasonAutoLinework } from '../src/dashboard/lineworkReasoner.js';

const SAMPLE_SITE = [
  // 26 ft road EOP1/EOP2 + inverted curb BOC/FL
  { number: 1, northing: 5000, easting: 5000, elevation: 100.0, code: 'EOP1', layer: 'Topo' },
  { number: 2, northing: 5000, easting: 5100, elevation: 100.0, code: 'EOP1', layer: 'Topo' },
  { number: 3, northing: 5026, easting: 5000, elevation: 100.0, code: 'EOP2', layer: 'Road' },
  { number: 4, northing: 5026, easting: 5100, elevation: 100.0, code: 'EOP2', layer: 'Road' },
  { number: 5, northing: 4998.5, easting: 5000, elevation: 99.6, code: 'BOC', layer: 'Road' },
  { number: 6, northing: 4998.5, easting: 5100, elevation: 99.6, code: 'BOC', layer: 'Road' },
  { number: 7, northing: 5000, easting: 5000, elevation: 100.1, code: 'FL', layer: 'Road' },
  { number: 8, northing: 5000, easting: 5100, elevation: 100.1, code: 'FL', layer: 'Road' },
  // Fence broken by GATE
  { number: 9, northing: 5040, easting: 5000, elevation: 100.5, code: 'CLF', layer: 'Boundary' },
  { number: 10, northing: 5040, easting: 5030, elevation: 100.5, code: 'CLF', layer: 'Boundary' },
  { number: 11, northing: 5040, easting: 5042, elevation: 100.5, code: 'CLF', layer: 'Boundary' },
  { number: 12, northing: 5040, easting: 5080, elevation: 100.5, code: 'CLF', layer: 'Boundary' },
  { number: 13, northing: 5040, easting: 5036, elevation: 100.5, code: 'GATE', layer: 'Boundary' },
  // Unfamiliar code running parallel to EOP1 (2 ft offset)
  { number: 14, northing: 5045, easting: 5000, elevation: 100.5, code: 'ZZWK', layer: 'Topo' },
  { number: 15, northing: 5045, easting: 5050, elevation: 100.5, code: 'ZZWK', layer: 'Topo' },
  { number: 16, northing: 5050, easting: 5000, elevation: 100.5, code: 'ZZWK', layer: 'Topo' },
  { number: 17, northing: 5050, easting: 5050, elevation: 100.5, code: 'ZZWK', layer: 'Topo' }
];

test('civilLineworkAI: builds compact grounded context packet and markdown', () => {
  const res = reasonAutoLinework(SAMPLE_SITE);
  const ctx = buildLineworkAIContext(SAMPLE_SITE, res, { splitParallel: true });
  assert.equal(ctx.pointCount, SAMPLE_SITE.length);
  assert.ok(ctx.bounds && ctx.bounds.minN === 5000 - 1.5);
  assert.ok(ctx.proposals.length >= 4);
  assert.ok(ctx.unfamiliarCodes.some((u) => u.baseCode === 'ZZWK'));

  const md = formatContextPacketMarkdown(ctx);
  assert.match(md, /JSI FieldOps/);
  assert.match(md, /"ZZWK"/);
});

test('civilLineworkAI: validates actions strictly and parses fenced JSON or free text', () => {
  const res = reasonAutoLinework(SAMPLE_SITE);
  const realId = res.proposals[0].id;

  const validated = validateAIActions([
    { type: 'set_layer', proposalId: realId, layer: 'Road', reason: 'test' },
    { type: 'set_layer', proposalId: 'FAKE_999', layer: 'Road', reason: 'hallucinated id' },
    { type: 'set_layer', proposalId: realId, layer: 'InvalidLayer', reason: 'bad layer' },
    { type: 'learn_code', code: 'zzwk', categoryId: 'sidewalk', label: 'Walkway', layer: 'Road' },
    { type: 'learn_code', code: 'bad', categoryId: 'nonexistent', layer: 'Road' },
    { type: 'set_option', option: 'createCenterlines', value: true },
    { type: 'set_option', option: 'gapSensitivity', value: 'extreme' }
  ], res);

  assert.ok(validated.some((a) => a.type === 'learn_code' && a.code === 'ZZWK'));
  assert.ok(validated.some((a) => a.type === 'set_option' && a.option === 'createCenterlines' && a.value === true));
  assert.ok(!validated.some((a) => a.proposalId === 'FAKE_999'));
  assert.ok(!validated.some((a) => a.layer === 'InvalidLayer'));
  assert.ok(!validated.some((a) => a.code === 'BAD'));
  assert.ok(!validated.some((a) => a.option === 'gapSensitivity'));

  const fenced = parseAIResponseText(
    'Here is my review:\n```json\n{"summary":"Looks good","findings":[{"severity":"warn","title":"Curb","detail":"Check BOC"}],"actions":[{"type":"set_option","option":"showCenterlines","value":true}]}\n```',
    res
  );
  assert.equal(fenced.summary, 'Looks good');
  assert.equal(fenced.findings.length, 1);
  assert.equal(fenced.actions.length, 1);

  const plain = parseAIResponseText('Free-form engineering note without JSON.', res);
  assert.match(plain.summary, /Free-form engineering note/);
  assert.deepEqual(plain.actions, []);
});

test('civilLineworkAI: offline PE/PLS engine audits site, warns on inverted curb, suggests learning & answers Pt lookups', () => {
  const res = reasonAutoLinework(SAMPLE_SITE);
  const audit = runOfflineCivilAI({
    question: 'Audit all proposed linework',
    points: SAMPLE_SITE,
    smartResult: res,
    options: { createCenterlines: false }
  });

  assert.equal(audit.source, 'offline');
  assert.match(audit.summary, /Audited/i);
  assert.ok(audit.findings.some((f) => f.severity === 'warn' && /LOWER than FL/i.test(f.detail)));
  assert.ok(audit.actions.some((a) => a.type === 'set_option' && a.option === 'createCenterlines'));
  assert.ok(audit.actions.some((a) => a.type === 'learn_code' && a.code === 'ZZWK'));

  const ptCheck = runOfflineCivilAI({
    question: 'explain Pt 13',
    points: SAMPLE_SITE,
    smartResult: res
  });
  assert.match(ptCheck.summary, /Pt 13/i);
  assert.ok(ptCheck.findings.some((f) => /GATE/i.test(f.title)));
});

test('civilLineworkAI: calls OpenAI-compatible gateway when configured and falls back cleanly on error', async () => {
  const res = reasonAutoLinework(SAMPLE_SITE);
  const targetId = res.proposals[0].id;
  let capturedUrl = '';
  let capturedAuth = '';
  let capturedBody = null;

  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedAuth = init.headers.Authorization;
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      async json() {
        return {
          choices: [{
            message: {
              content: JSON.stringify({
                summary: 'Verified road section and curb assembly.',
                findings: [{ severity: 'good', title: 'Gate Split', detail: 'CLF broke cleanly at GATE Pt 13.' }],
                actions: [{ type: 'rename_proposal', proposalId: targetId, name: 'Main St Curb' }]
              })
            }
          }]
        };
      }
    };
  };

  const live = await requestCivilLineworkAI({
    question: 'Check curbs and gates',
    points: SAMPLE_SITE,
    smartResult: res,
    config: { gatewayUrl: 'http://localhost:11434', model: 'llama3.1', apiKey: 'test-key' },
    fetchImpl: mockFetch
  });

  assert.equal(capturedUrl, 'http://localhost:11434/v1/chat/completions');
  assert.equal(capturedAuth, 'Bearer test-key');
  assert.equal(capturedBody.model, 'llama3.1');
  assert.equal(live.source, 'gateway');
  assert.equal(live.engineLabel, 'AI: llama3.1');
  assert.equal(live.actions.length, 1);
  assert.equal(live.actions[0].name, 'Main St Curb');

  // Simulate unreachable gateway -> automatic fallback to Offline PE/PLS Engine
  const failingFetch = async () => { throw new Error('ECONNREFUSED'); };
  const fallback = await requestCivilLineworkAI({
    question: 'Check curbs',
    points: SAMPLE_SITE,
    smartResult: res,
    config: { gatewayUrl: 'http://localhost:11434', model: 'llama3.1' },
    fetchImpl: failingFetch
  });
  assert.equal(fallback.source, 'offline');
  assert.match(fallback.fallbackNotice, /ECONNREFUSED/);
  assert.match(fallback.summary, /curb/i);
});
