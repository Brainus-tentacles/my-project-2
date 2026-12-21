import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DITFA_CHAT_URL,
  DITFA_HOME_URL,
  DITFA_GATEWAY_BASE,
  normalizeGatewayUrl,
  normalizeWorkspaceUrl,
  buildProjectContextSummary,
  filterChatModels,
  fetchDitfaModels,
  streamDitfaChat,
  renderMarkdownSafe
} from '../src/dashboard/ditfa.js';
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

test('ditfa: URL normalizers validate Ditfa hosts and strip trailing slashes', () => {
  assert.equal(normalizeGatewayUrl('https://gateway.ditfa.com/v1///'), DITFA_GATEWAY_BASE);
  assert.equal(normalizeGatewayUrl('javascript:alert(1)'), DITFA_GATEWAY_BASE);
  assert.equal(normalizeGatewayUrl(''), DITFA_GATEWAY_BASE);

  assert.equal(normalizeWorkspaceUrl('https://chat.ditfa.com/studio'), 'https://chat.ditfa.com/studio');
  assert.equal(normalizeWorkspaceUrl('https://ditfa.com/'), DITFA_HOME_URL);
  assert.equal(normalizeWorkspaceUrl('https://evil.example.com/phish'), DITFA_CHAT_URL);
  assert.equal(normalizeWorkspaceUrl('http://chat.ditfa.com/'), DITFA_CHAT_URL);
});

test('ditfa: buildProjectContextSummary includes coordinates, bearings, area & notes', () => {
  const project = {
    name: 'Cedar Parcel',
    jobNumber: '#2026-505',
    client: 'Cedar LLC',
    location: '100 Main St',
    datum: 'NAD83 / State Plane (US ft)',
    crew: 'A. Rivera',
    status: 'Active',
    points: [
      { number: 1, northing: 0, easting: 0, elevation: 100, code: 'IPF', layer: 'Boundary' },
      { number: 2, northing: 0, easting: 200, elevation: 101, code: 'IPF', layer: 'Boundary' },
      { number: 3, northing: 217.8, easting: 200, elevation: 102, code: 'IPF', layer: 'Boundary' },
      { number: 4, northing: 217.8, easting: 0, elevation: 101, code: 'IPF', layer: 'Boundary' }
    ],
    linework: [
      { id: 'lw1', name: 'Parcel Boundary', layer: 'Boundary', closed: true, pointNumbers: [1, 2, 3, 4] }
    ],
    notes: [
      { title: 'Corner check', category: 'Boundary', body: 'All 4 rebars found.', crew: 'A. Rivera', pointRef: 1 }
    ]
  };

  const summary = buildProjectContextSummary(project);
  assert.ok(summary.includes('Cedar Parcel (#2026-505)'));
  assert.ok(summary.includes('1.0000 acres'));
  assert.ok(summary.includes('43,560.0 sq ft'));
  assert.ok(summary.includes('Pt 1 -> Pt 2: N 90° 00\' 00" E, 200.00 ft'));
  assert.ok(summary.includes('Corner check [Pt 1]'));
});

test('ditfa: filterChatModels filters non-chat/batch models and prioritizes free models', () => {
  const raw = [
    {
      id: 'ditfa/fa-stt-v1',
      name: 'fa STT v1',
      architecture: { input_modalities: ['audio'], output_modalities: ['text'] },
      pricing: { prompt: '0' }
    },
    {
      id: 'openai/gpt-6.1-terra:batch',
      name: 'GPT Batch',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
      pricing: { prompt: '0.000001' }
    },
    {
      id: 'openai/gpt-6.1-terra',
      name: 'GPT-6.1 Terra',
      author: 'openai',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
      pricing: { prompt: '0.000001' }
    },
    {
      id: 'recursive/flint-v1.0:free',
      name: 'Flint (free)',
      author: 'recursive',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
      pricing: { prompt: '0' }
    }
  ];

  const models = filterChatModels(raw);
  assert.equal(models.length, 2);
  assert.equal(models[0].id, 'recursive/flint-v1.0:free');
  assert.equal(models[0].isFree, true);
  assert.equal(models[1].id, 'openai/gpt-6.1-terra');
  assert.equal(models[1].isFree, false);

  const allModels = filterChatModels(raw, { includeAll: true });
  assert.equal(allModels.length, 4);
});

test('ditfa: buildProjectContextSummary includes full points/notes without 60/8 truncation by default', () => {
  const points = Array.from({ length: 85 }, (_, i) => ({
    number: i + 1,
    northing: 5000 + i,
    easting: 6000 + i,
    elevation: 400,
    code: 'TP',
    layer: 'Topo'
  }));
  const notes = Array.from({ length: 12 }, (_, i) => ({
    title: `Note ${i + 1}`,
    category: 'General',
    body: `Detail ${i + 1}`,
    crew: 'A. Rivera',
    pointRef: null
  }));
  const summary = buildProjectContextSummary({ name: 'Big Site', jobNumber: '#2026-900', points, linework: [], notes });
  assert.ok(summary.includes('Pt 85:'));
  assert.ok(summary.includes('Note 12'));
  assert.ok(!summary.includes('additional points omitted'));
});

test('ditfa: fetchDitfaModels and streamDitfaChat handle SSE streaming & JSON fallback', async () => {
  const modelsFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: [
        {
          id: 'recursive/flint-v1.0:free',
          name: 'Flint (free)',
          architecture: { input_modalities: ['text'], output_modalities: ['text'] },
          pricing: { prompt: '0' }
        }
      ]
    })
  });

  const models = await fetchDitfaModels({ fetchImpl: modelsFetch });
  assert.equal(models.length, 1);
  assert.equal(models[0].id, 'recursive/flint-v1.0:free');

  // SSE streaming test
  const encoder = new TextEncoder();
  const sseChunks = [
    'data: {"model":"recursive/flint-v1.0:free","choices":[{"delta":{"content":"Bearing: "}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"N 45° E"}}]}\n\n',
    'data: [DONE]\n\n'
  ];
  let idx = 0;
  const sseFetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'text/event-stream' }),
    body: {
      getReader() {
        return {
          async read() {
            if (idx < sseChunks.length) {
              return { done: false, value: encoder.encode(sseChunks[idx++]) };
            }
            return { done: true, value: undefined };
          }
        };
      }
    }
  });

  const deltas = [];
  const sseResult = await streamDitfaChat({
    apiKey: 'sk-dp-test',
    model: 'recursive/flint-v1.0:free',
    messages: [{ role: 'user', content: 'Hello' }],
    onDelta: (d) => deltas.push(d),
    fetchImpl: sseFetch
  });
  assert.equal(sseResult.content, 'Bearing: N 45° E');
  assert.deepEqual(deltas, ['Bearing: ', 'N 45° E']);

  // Non-streaming JSON fallback test (with optional temperature & maxTokens forwarded)
  let capturedBody = null;
  const jsonFetch = async (_url, init) => {
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        model: 'openai/gpt-6.1-terra',
        choices: [{ message: { content: 'Closure OK' } }]
      })
    };
  };
  const jsonResult = await streamDitfaChat({
    apiKey: 'sk-dp-test',
    model: 'openai/gpt-6.1-terra',
    messages: [{ role: 'user', content: 'Check' }],
    fetchImpl: jsonFetch
  });
  assert.equal(jsonResult.content, 'Closure OK');
  assert.equal('temperature' in capturedBody, false);
  assert.equal('max_tokens' in capturedBody, false);

  await streamDitfaChat({
    apiKey: 'sk-dp-test',
    model: 'openai/gpt-6.1-terra',
    messages: [{ role: 'user', content: 'Check' }],
    temperature: '0.8',
    maxTokens: '4096',
    fetchImpl: jsonFetch
  });
  assert.equal(capturedBody.temperature, 0.8);
  assert.equal(capturedBody.max_tokens, 4096);

  // Missing API key guard
  await assert.rejects(
    () => streamDitfaChat({ apiKey: '', model: 'recursive/flint-v1.0:free', messages: [] }),
    /API key/i
  );
});

test('ditfa: renderMarkdownSafe escapes HTML and formats markdown cleanly', () => {
  const html = renderMarkdownSafe('## Closure\n\n**OK** `<script>alert(1)</script>`\n\n- Pt 1\n- Pt 2');
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('<strong>OK</strong>'));
  assert.ok(html.includes('<ul class="ditfa-md-list">'));
});

test('store: Ditfa AI config defaults are unrestricted and persist locally without leaking API key', () => {
  const storage = makeMemoryStorage();
  const store = createStore(storage);

  const initial = store.getDitfaConfig();
  assert.equal(initial.freeModelsOnly, false);
  assert.equal(initial.systemPromptMode, 'none');
  assert.equal(initial.maxHistoryMessages, 0);

  const cfg = store.updateDitfaConfig({
    mode: 'assistant',
    apiKey: 'sk-dp-secret-key',
    model: 'openai/gpt-6.1-terra',
    includeAllModels: true,
    systemPromptMode: 'custom',
    customSystemPrompt: 'Be concise.',
    temperature: '0.7',
    maxTokens: '2048',
    includeProjectContext: true
  });
  assert.equal(cfg.mode, 'assistant');
  assert.equal(cfg.apiKey, 'sk-dp-secret-key');
  assert.equal(cfg.includeAllModels, true);
  assert.equal(cfg.systemPromptMode, 'custom');

  const proj = store.addProject({ name: 'Test AI Job', jobNumber: '#2026-101', setActive: true });
  store.appendDitfaMessage({ role: 'user', content: 'Check parcel area' }, proj.id);
  store.appendDitfaMessage({ role: 'assistant', content: 'Area is 0.659 acres', model: 'openai/gpt-6.1-terra' }, proj.id);
  assert.equal(store.getDitfaMessages(proj.id).length, 2);

  // Reload from storage and confirm persistence
  const reloaded = createStore(storage);
  assert.equal(reloaded.getDitfaConfig().apiKey, 'sk-dp-secret-key');
  assert.equal(reloaded.getDitfaConfig().systemPromptMode, 'custom');
  assert.equal(reloaded.getDitfaMessages(proj.id).length, 2);

  // Exported project bundle must never leak API key
  const bundle = reloaded.exportProjectBundle(proj.id);
  assert.ok(!JSON.stringify(bundle).includes('sk-dp-secret-key'));

  reloaded.clearDitfaMessages(proj.id);
  assert.equal(reloaded.getDitfaMessages(proj.id).length, 0);
});
