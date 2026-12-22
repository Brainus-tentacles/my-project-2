import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_SUPABASE_ANON_KEY,
  DEFAULT_SUPABASE_BUCKET,
  DEFAULT_SUPABASE_URL,
  buildSupabaseHeaders,
  buildSupabaseObjectPath,
  buildSupabasePolicySql,
  createSupabaseShareUrl,
  deleteSupabaseFile,
  downloadSupabaseFile,
  formatSupabaseError,
  getSupabasePublicUrl,
  isSupabaseConfigValid,
  listSupabaseFiles,
  normalizeSupabaseBucket,
  normalizeSupabaseConfig,
  normalizeSupabaseSubfolder,
  normalizeSupabaseUrl,
  testSupabaseStorage,
  uploadSupabaseFile
} from '../src/dashboard/supabaseStorage.js';
import { createStore } from '../src/dashboard/store.js';

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

function createMockSupabaseFetch() {
  const objects = new Map(); // "bucket/path" -> { bytes, contentType, updatedAt }
  const calls = [];

  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body });
    const parsed = new URL(url);
    const pathname = parsed.pathname;

    // POST /storage/v1/object/list/:bucket
    let match = pathname.match(/^\/storage\/v1\/object\/list\/([^/]+)$/);
    if (match && init.method === 'POST') {
      const bucket = decodeURIComponent(match[1]);
      if (bucket === 'missing-bucket') {
        return new Response(JSON.stringify({ statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' }), {
          status: 400
        });
      }
      if (bucket === 'rls-blocked') {
        return new Response(JSON.stringify({ statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' }), {
          status: 400
        });
      }
      const req = JSON.parse(init.body || '{}');
      const prefix = req.prefix ? `${req.prefix}/` : '';
      const folderNames = new Set();
      const rows = [];
      for (const [key, val] of objects.entries()) {
        if (!key.startsWith(`${bucket}/`)) continue;
        const objPath = key.slice(bucket.length + 1);
        if (prefix && !objPath.startsWith(prefix)) continue;
        const rest = prefix ? objPath.slice(prefix.length) : objPath;
        if (!rest) continue;
        if (rest.includes('/')) {
          const dir = rest.split('/')[0];
          if (!folderNames.has(dir)) {
            folderNames.add(dir);
            rows.push({ name: dir, id: null, metadata: null });
          }
        } else {
          rows.push({
            name: rest,
            id: `id_${rest}`,
            updated_at: val.updatedAt,
            metadata: { size: val.bytes.byteLength, mimetype: val.contentType }
          });
        }
      }
      return new Response(JSON.stringify(rows), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // POST /storage/v1/object/sign/:bucket/*
    match = pathname.match(/^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/);
    if (match && init.method === 'POST') {
      const bucket = decodeURIComponent(match[1]);
      const objPath = match[2].split('/').map(decodeURIComponent).join('/');
      return new Response(
        JSON.stringify({
          signedURL: `/object/sign/${bucket}/${objPath}?token=signed_tok_123`
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // GET /storage/v1/object/(authenticated|public)/:bucket/*
    match = pathname.match(/^\/storage\/v1\/object\/(authenticated|public)\/([^/]+)\/(.+)$/);
    if (match && init.method === 'GET') {
      const bucket = decodeURIComponent(match[2]);
      const objPath = match[3].split('/').map(decodeURIComponent).join('/');
      const entry = objects.get(`${bucket}/${objPath}`);
      if (!entry) {
        return new Response(JSON.stringify({ message: 'Object not found' }), { status: 404 });
      }
      return new Response(entry.bytes, {
        status: 200,
        headers: { 'Content-Type': entry.contentType }
      });
    }

    // DELETE /storage/v1/object/:bucket
    match = pathname.match(/^\/storage\/v1\/object\/([^/]+)$/);
    if (match && init.method === 'DELETE') {
      const bucket = decodeURIComponent(match[1]);
      const body = JSON.parse(init.body || '{}');
      for (const p of body.prefixes || []) {
        objects.delete(`${bucket}/${p}`);
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }

    // POST /storage/v1/object/:bucket/*
    match = pathname.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/);
    if (match && init.method === 'POST') {
      const bucket = decodeURIComponent(match[1]);
      const objPath = match[2].split('/').map(decodeURIComponent).join('/');
      const bytes = init.body instanceof Uint8Array ? init.body : new TextEncoder().encode(String(init.body || ''));
      objects.set(`${bucket}/${objPath}`, {
        bytes,
        contentType: init.headers?.['Content-Type'] || 'application/octet-stream',
        updatedAt: '2026-12-22T15:00:00.000Z'
      });
      return new Response(JSON.stringify({ Key: `${bucket}/${objPath}` }), { status: 200 });
    }

    return new Response(JSON.stringify({ message: `Unhandled ${init.method} ${pathname}` }), { status: 500 });
  };

  return { fetchImpl, objects, calls };
}

const SAMPLE_SB = {
  projectUrl: 'https://demo-ref.supabase.co',
  anonKey: 'sb_publishable_demo_key_123',
  bucket: 'fieldops',
  prefix: 'jsi-fleet'
};

test('supabaseStorage: URL, bucket, path normalization & SQL policy builder', () => {
  assert.equal(normalizeSupabaseUrl('https://demo.supabase.co///'), 'https://demo.supabase.co');
  assert.equal(normalizeSupabaseUrl('demo.supabase.co'), 'https://demo.supabase.co');
  assert.equal(
    normalizeSupabaseUrl('https://supabase.com/dashboard/project/listqozneoqycpuicnux/sql/35dcae47-cd8e-4481-bdf0-7543ab5acabb'),
    'https://listqozneoqycpuicnux.supabase.co'
  );
  assert.equal(normalizeSupabaseUrl('http://insecure.example.com'), '');
  assert.equal(normalizeSupabaseUrl('http://localhost:54321/'), 'http://localhost:54321');
  assert.equal(normalizeSupabaseBucket('/My Bucket/'), 'My-Bucket');
  assert.equal(normalizeSupabaseSubfolder('/Backups/../CAD/2026/'), 'Backups/CAD/2026');
  assert.equal(
    buildSupabaseObjectPath('jsi-fleet', '/Backups/', 'job 101.json'),
    'jsi-fleet/Backups/job 101.json'
  );
  assert.equal(
    getSupabasePublicUrl({
      projectUrl: 'https://demo.supabase.co',
      bucket: 'fieldops',
      fullPath: 'jsi-fleet/CAD/lot 1.dxf'
    }),
    'https://demo.supabase.co/storage/v1/object/public/fieldops/jsi-fleet/CAD/lot%201.dxf'
  );
  assert.equal(isSupabaseConfigValid(SAMPLE_SB), true);
  assert.equal(isSupabaseConfigValid({ projectUrl: SAMPLE_SB.projectUrl, anonKey: '' }), false);

  const norm = normalizeSupabaseConfig({ projectUrl: SAMPLE_SB.projectUrl, anonKey: 'k' });
  assert.equal(norm.bucket, DEFAULT_SUPABASE_BUCKET);

  const defCfg = normalizeSupabaseConfig({});
  assert.equal(defCfg.projectUrl, DEFAULT_SUPABASE_URL);
  assert.equal(defCfg.anonKey, DEFAULT_SUPABASE_ANON_KEY);
  assert.equal(isSupabaseConfigValid(defCfg), true);

  // Clearing keys stays cleared
  const cleared = normalizeSupabaseConfig({ projectUrl: '', anonKey: '' });
  assert.equal(cleared.projectUrl, '');
  assert.equal(cleared.anonKey, '');

  // Header rules: sb_publishable_* only in apikey, legacy JWT in both apikey & Authorization
  const pubHeaders = buildSupabaseHeaders('sb_publishable_demo_key_123');
  assert.equal(pubHeaders.apikey, 'sb_publishable_demo_key_123');
  assert.equal(pubHeaders.Authorization, undefined);

  const jwtKey = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.sig';
  const jwtHeaders = buildSupabaseHeaders(jwtKey);
  assert.equal(jwtHeaders.apikey, jwtKey);
  assert.equal(jwtHeaders.Authorization, `Bearer ${jwtKey}`);

  const sql = buildSupabasePolicySql('fieldops');
  assert.match(sql, /storage\.buckets/);
  assert.match(sql, /fieldops/);
  assert.match(sql, /for insert/i);
});

test('supabaseStorage: upload, list folders/files, download, signed/public URL, test & delete', async () => {
  const mock = createMockSupabaseFetch();

  const uploaded = await uploadSupabaseFile({
    ...SAMPLE_SB,
    subfolder: 'Backups',
    fileName: 'site-101.csv',
    content: '100,5000,5000,412.5,BM\n',
    contentType: 'text/csv',
    fetchImpl: mock.fetchImpl
  });
  assert.equal(uploaded.fullPath, 'jsi-fleet/Backups/site-101.csv');
  assert.equal(mock.calls[0].headers.apikey, SAMPLE_SB.anonKey);
  assert.equal(mock.calls[0].headers.Authorization, undefined);
  assert.equal(mock.calls[0].headers['x-upsert'], 'true');

  const root = await listSupabaseFiles({ ...SAMPLE_SB, subfolder: '', fetchImpl: mock.fetchImpl });
  assert.equal(root.items.length, 1);
  assert.equal(root.items[0].isFolder, true);
  assert.equal(root.items[0].name, 'Backups');

  const sub = await listSupabaseFiles({ ...SAMPLE_SB, subfolder: 'Backups', fetchImpl: mock.fetchImpl });
  assert.equal(sub.items.length, 1);
  assert.equal(sub.items[0].name, 'site-101.csv');
  assert.equal(sub.items[0].size, 23);

  const dl = await downloadSupabaseFile({
    ...SAMPLE_SB,
    fullPath: uploaded.fullPath,
    fetchImpl: mock.fetchImpl
  });
  assert.equal(dl.content, '100,5000,5000,412.5,BM\n');

  const signedUrl = await createSupabaseShareUrl({
    ...SAMPLE_SB,
    fullPath: uploaded.fullPath,
    expiresIn: 3600,
    fetchImpl: mock.fetchImpl
  });
  assert.equal(
    signedUrl,
    'https://demo-ref.supabase.co/storage/v1/object/sign/fieldops/jsi-fleet/Backups/site-101.csv?token=signed_tok_123'
  );

  const publicUrl = await createSupabaseShareUrl({
    ...SAMPLE_SB,
    publicBucket: true,
    fullPath: uploaded.fullPath,
    fetchImpl: mock.fetchImpl
  });
  assert.equal(
    publicUrl,
    'https://demo-ref.supabase.co/storage/v1/object/public/fieldops/jsi-fleet/Backups/site-101.csv'
  );

  const okCheck = await testSupabaseStorage({ ...SAMPLE_SB, fetchImpl: mock.fetchImpl });
  assert.equal(okCheck.ok, true);
  assert.equal(okCheck.itemCount, 1);

  const missingCheck = await testSupabaseStorage({
    ...SAMPLE_SB,
    bucket: 'missing-bucket',
    fetchImpl: mock.fetchImpl
  });
  assert.equal(missingCheck.ok, false);
  assert.match(missingCheck.error, /not found/i);

  const rlsCheck = await testSupabaseStorage({
    ...SAMPLE_SB,
    bucket: 'rls-blocked',
    fetchImpl: mock.fetchImpl
  });
  assert.equal(rlsCheck.ok, false);
  assert.match(rlsCheck.error, /RLS/i);

  await deleteSupabaseFile({ ...SAMPLE_SB, fullPath: uploaded.fullPath, fetchImpl: mock.fetchImpl });
  const afterDel = await listSupabaseFiles({ ...SAMPLE_SB, subfolder: 'Backups', fetchImpl: mock.fetchImpl });
  assert.equal(afterDel.items.length, 0);

  assert.match(formatSupabaseError(413, {}, 'fieldops'), /50 MB/i);
});

test('store: Supabase Storage config persists locally and never leaks into project exports or sync envelopes', () => {
  const storage = makeMemoryStorage();
  const store1 = createStore(storage);
  const proj = store1.addProject({ name: 'Highway 10', jobNumber: '#2026-10', setActive: true });

  store1.updateSupabaseConfig({
    ...SAMPLE_SB,
    publicBucket: true
  });

  const store2 = createStore(storage);
  const cfg = store2.getSupabaseConfig();
  assert.equal(cfg.projectUrl, SAMPLE_SB.projectUrl);
  assert.equal(cfg.anonKey, SAMPLE_SB.anonKey);
  assert.equal(cfg.bucket, 'fieldops');
  assert.equal(cfg.prefix, 'jsi-fleet');
  assert.equal(cfg.publicBucket, true);

  const bundleStr = JSON.stringify(store2.exportProjectBundle(proj.id));
  const envelopeStr = JSON.stringify(store2.exportSyncEnvelope());
  assert.equal(bundleStr.includes(SAMPLE_SB.anonKey), false);
  assert.equal(envelopeStr.includes(SAMPLE_SB.anonKey), false);
});
