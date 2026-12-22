/**
 * Supabase Storage integration for JSI FieldOps.
 *
 * Pure ESM, zero external dependencies — communicates directly with the
 * official Supabase Storage REST API (`/storage/v1/...`) from Web, iOS,
 * Android, and Desktop apps.
 *
 * Allows keeping Firebase strictly on the free Spark plan for Firestore sync,
 * Auth, and FCM push messaging while storing CAD deliverables, backups,
 * field notes, and Messenger attachments in Supabase Storage.
 */

export const DEFAULT_SUPABASE_URL = 'https://listqozneoqycpuicnux.supabase.co';
export const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_ipmtWJTLyM0NbnyvPiuoqw_R1svmnoO';
export const DEFAULT_SUPABASE_BUCKET = 'fieldops';
export const DEFAULT_SUPABASE_PREFIX = 'jsi-fieldops-sync-v1';
export const SUPABASE_SUBFOLDERS = ['Backups', 'CAD', 'FieldNotes', 'Messenger'];

function isSupabaseJwtKey(key = '') {
  const k = String(key || '').trim();
  return k.startsWith('eyJ') && k.split('.').length === 3;
}

export function normalizeSupabaseUrl(raw = '') {
  const cleaned = String(raw || '').trim().replace(/\/+$/, '');
  if (!cleaned) return '';
  const dashboardMatch = cleaned.match(/supabase\.com\/dashboard\/project\/([a-z0-9]+)/i);
  if (dashboardMatch) {
    return `https://${dashboardMatch[1].toLowerCase()}.supabase.co`;
  }
  try {
    const u = new URL(cleaned.includes('://') ? cleaned : `https://${cleaned}`);
    if (
      u.protocol !== 'https:' &&
      u.hostname !== 'localhost' &&
      u.hostname !== '127.0.0.1'
    ) {
      return '';
    }
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return '';
  }
}

export function normalizeSupabaseBucket(raw = DEFAULT_SUPABASE_BUCKET) {
  const cleaned = String(raw || DEFAULT_SUPABASE_BUCKET)
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-');
  return cleaned || DEFAULT_SUPABASE_BUCKET;
}

export function normalizeSupabaseSubfolder(raw = '') {
  return String(raw || '')
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..')
    .join('/');
}

export function sanitizeSupabaseFileName(fileName = '') {
  return String(fileName || '')
    .trim()
    .replace(/[\\/]+/g, '_')
    .replace(/^\.+/, '');
}

export function buildSupabaseObjectPath(prefix = '', subfolder = '', fileName = '') {
  const parts = [];
  const p = normalizeSupabaseSubfolder(prefix);
  const s = normalizeSupabaseSubfolder(subfolder);
  const f = sanitizeSupabaseFileName(fileName);
  if (p) parts.push(p);
  if (s) parts.push(s);
  if (f) parts.push(f);
  return parts.join('/');
}

export function encodeSupabasePath(path = '') {
  return String(path || '')
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function normalizeSupabaseConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const projectUrl =
    src.projectUrl === undefined
      ? DEFAULT_SUPABASE_URL
      : normalizeSupabaseUrl(src.projectUrl || '');
  const anonKey =
    src.anonKey === undefined
      ? DEFAULT_SUPABASE_ANON_KEY
      : String(src.anonKey || '').trim();
  const bucket = normalizeSupabaseBucket(src.bucket || DEFAULT_SUPABASE_BUCKET);
  const prefix =
    src.prefix === undefined
      ? DEFAULT_SUPABASE_PREFIX
      : normalizeSupabaseSubfolder(src.prefix || '');
  return {
    enabled: src.enabled !== false,
    projectUrl,
    anonKey,
    bucket,
    prefix,
    publicBucket: Boolean(src.publicBucket),
    lastSyncAt: Number.isFinite(Number(src.lastSyncAt)) ? Number(src.lastSyncAt) : null,
    lastSyncStatus: typeof src.lastSyncStatus === 'string' ? src.lastSyncStatus : ''
  };
}

export function isSupabaseConfigValid(cfg = {}) {
  const norm = normalizeSupabaseConfig(cfg);
  return Boolean(norm.projectUrl && norm.anonKey && norm.bucket);
}

export function buildSupabaseHeaders(anonKey, extra = {}) {
  const key = String(anonKey || '').trim();
  const headers = { ...extra };
  if (key) {
    headers.apikey = key;
    // Only legacy JWT anon keys go in Authorization: Bearer.
    // Newer sb_publishable_* keys are opaque strings and must only be sent in apikey.
    if (isSupabaseJwtKey(key) && !headers.Authorization && !headers.authorization) {
      headers.Authorization = `Bearer ${key}`;
    }
  }
  return headers;
}

export function getSupabasePublicUrl({ projectUrl, bucket, fullPath }) {
  const base = normalizeSupabaseUrl(projectUrl);
  const b = encodeURIComponent(normalizeSupabaseBucket(bucket));
  const encoded = encodeSupabasePath(fullPath);
  if (!base || !b || !encoded) return '';
  return `${base}/storage/v1/object/public/${b}/${encoded}`;
}

export function buildSupabasePolicySql(bucket = DEFAULT_SUPABASE_BUCKET) {
  const safeBucket = normalizeSupabaseBucket(bucket).replace(/'/g, "''");
  return `-- Run in Supabase Dashboard → SQL Editor
-- Allows uploading, listing, downloading & deleting files in "${safeBucket}"
insert into storage.buckets (id, name, public)
values ('${safeBucket}', '${safeBucket}', false)
on conflict (id) do nothing;

create policy "fieldops_read_${safeBucket.replace(/[^a-zA-Z0-9_]/g, '_')}"
on storage.objects for select
using (bucket_id = '${safeBucket}');

create policy "fieldops_insert_${safeBucket.replace(/[^a-zA-Z0-9_]/g, '_')}"
on storage.objects for insert
with check (bucket_id = '${safeBucket}');

create policy "fieldops_update_${safeBucket.replace(/[^a-zA-Z0-9_]/g, '_')}"
on storage.objects for update
using (bucket_id = '${safeBucket}');

create policy "fieldops_delete_${safeBucket.replace(/[^a-zA-Z0-9_]/g, '_')}"
on storage.objects for delete
using (bucket_id = '${safeBucket}');`;
}

function resolveFetch(fetchImpl) {
  const fn = fetchImpl || (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  if (!fn) {
    throw new Error('Fetch API is unavailable in this environment.');
  }
  return fn;
}

async function parseErrorPayload(resp) {
  const text = await resp.text().catch(() => '');
  if (!text) return { message: '', statusCode: '' };
  try {
    const parsed = JSON.parse(text);
    return {
      message: String(parsed?.message || parsed?.error || parsed?.msg || '').trim(),
      statusCode: String(parsed?.statusCode || parsed?.code || '').trim()
    };
  } catch {
    return { message: text.trim().slice(0, 220), statusCode: '' };
  }
}

export function formatSupabaseError(httpStatus, payload = {}, bucket = DEFAULT_SUPABASE_BUCKET) {
  const rawMsg = String(payload?.message || '').trim();
  const code = String(payload?.statusCode || httpStatus || '').trim();
  const lower = rawMsg.toLowerCase();

  if (lower.includes('bucket not found') || (httpStatus === 404 && lower.includes('bucket'))) {
    return `Supabase bucket "${bucket}" not found: Create it under Supabase Dashboard → Storage → New bucket (exact name: ${bucket}).`;
  }
  if (lower.includes('row-level security') || lower.includes('violates row-level security')) {
    return `Supabase RLS blocked this request on bucket "${bucket}": Run the SQL policy snippet in the Setup box below under Supabase Dashboard → SQL Editor.`;
  }
  if (httpStatus === 401 || httpStatus === 403 || code === '403' || code === '401') {
    return `Supabase Storage access denied (HTTP ${httpStatus || code}): Check your Anon/Publishable Key and Storage RLS policies for bucket "${bucket}".`;
  }
  if (httpStatus === 404) {
    return rawMsg
      ? `Not found in Supabase Storage (${rawMsg}).`
      : `File or bucket "${bucket}" not found in Supabase Storage (HTTP 404).`;
  }
  if (httpStatus === 413 || lower.includes('maximum allowed size')) {
    return `File exceeds Supabase Storage upload size limit (free tier max is 50 MB per file).`;
  }
  if (rawMsg) {
    return `Supabase Storage error (${code ? `HTTP ${code}: ` : ''}${rawMsg})`;
  }
  return `Supabase Storage request failed${httpStatus ? ` (HTTP ${httpStatus})` : ''}.`;
}

function assertValidConfig(cfg) {
  const norm = normalizeSupabaseConfig(cfg);
  if (!norm.projectUrl) {
    throw new Error('Supabase Project URL is required (e.g. https://your-ref.supabase.co).');
  }
  if (!norm.anonKey) {
    throw new Error('Supabase Anon / Publishable Key is required.');
  }
  if (!norm.bucket) {
    throw new Error('Supabase Storage bucket name is required.');
  }
  return norm;
}

/**
 * List files and subfolders inside a Supabase Storage prefix/subfolder.
 */
export async function listSupabaseFiles({
  projectUrl,
  anonKey,
  bucket = DEFAULT_SUPABASE_BUCKET,
  prefix = '',
  subfolder = '',
  limit = 200,
  publicBucket = false,
  fetchImpl = null
} = {}) {
  const cfg = assertValidConfig({ projectUrl, anonKey, bucket, prefix, publicBucket });
  const doFetch = resolveFetch(fetchImpl);
  const fullPrefix = buildSupabaseObjectPath(cfg.prefix, subfolder);
  const encodedBucket = encodeURIComponent(cfg.bucket);
  const url = `${cfg.projectUrl}/storage/v1/object/list/${encodedBucket}`;

  let resp;
  try {
    resp = await doFetch(url, {
      method: 'POST',
      headers: buildSupabaseHeaders(cfg.anonKey, {
        'Content-Type': 'application/json'
      }),
      body: JSON.stringify({
        prefix: fullPrefix,
        limit: Math.max(1, Math.min(1000, Number(limit) || 200)),
        offset: 0,
        sortBy: { column: 'name', order: 'asc' }
      })
    });
  } catch (err) {
    throw new Error(`Could not reach Supabase Storage at ${cfg.projectUrl}: ${err?.message || 'network error'}`);
  }

  if (!resp.ok) {
    const payload = await parseErrorPayload(resp);
    const wrapped = new Error(formatSupabaseError(resp.status, payload, cfg.bucket));
    wrapped.status = resp.status;
    throw wrapped;
  }

  const rows = await resp.json().catch(() => []);
  const items = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const name = String(row?.name || '').trim();
    if (!name || name === '.emptyFolderPlaceholder') continue;
    const isFolder = row?.id === null && !row?.metadata;
    const itemPath = fullPrefix ? `${fullPrefix}/${name}` : name;
    items.push({
      name,
      fullPath: itemPath,
      isFolder,
      size: Number(row?.metadata?.size) || 0,
      contentType: String(row?.metadata?.mimetype || ''),
      updated: row?.updated_at ? Date.parse(row.updated_at) || null : null,
      publicUrl:
        !isFolder && cfg.publicBucket
          ? getSupabasePublicUrl({ projectUrl: cfg.projectUrl, bucket: cfg.bucket, fullPath: itemPath })
          : ''
    });
  }

  items.sort((a, b) => {
    if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return {
    path: normalizeSupabaseSubfolder(subfolder),
    fullPath: fullPrefix,
    bucket: cfg.bucket,
    items
  };
}

/**
 * Upload a file (string, ArrayBuffer, Uint8Array, or Blob) to Supabase Storage.
 */
export async function uploadSupabaseFile({
  projectUrl,
  anonKey,
  bucket = DEFAULT_SUPABASE_BUCKET,
  prefix = '',
  subfolder = '',
  fileName,
  content,
  contentType = 'application/octet-stream',
  upsert = true,
  publicBucket = false,
  fetchImpl = null
} = {}) {
  const cfg = assertValidConfig({ projectUrl, anonKey, bucket, prefix, publicBucket });
  const safeName = sanitizeSupabaseFileName(fileName);
  if (!safeName) throw new Error('A file name is required to upload.');

  const doFetch = resolveFetch(fetchImpl);
  const fullPath = buildSupabaseObjectPath(cfg.prefix, subfolder, safeName);
  const encodedBucket = encodeURIComponent(cfg.bucket);
  const encodedPath = encodeSupabasePath(fullPath);
  const url = `${cfg.projectUrl}/storage/v1/object/${encodedBucket}/${encodedPath}`;

  let body = content;
  if (typeof content === 'string') {
    body = new TextEncoder().encode(content);
  } else if (content instanceof ArrayBuffer) {
    body = new Uint8Array(content);
  }

  let resp;
  try {
    resp = await doFetch(url, {
      method: 'POST',
      headers: buildSupabaseHeaders(cfg.anonKey, {
        'Content-Type': contentType || 'application/octet-stream',
        'x-upsert': upsert ? 'true' : 'false'
      }),
      body
    });
  } catch (err) {
    throw new Error(`Upload to Supabase Storage failed: ${err?.message || 'network error'}`);
  }

  if (!resp.ok) {
    const payload = await parseErrorPayload(resp);
    const wrapped = new Error(formatSupabaseError(resp.status, payload, cfg.bucket));
    wrapped.status = resp.status;
    throw wrapped;
  }

  const size =
    body && typeof body.byteLength === 'number'
      ? body.byteLength
      : body && typeof body.size === 'number'
        ? body.size
        : 0;

  return {
    name: safeName,
    fullPath,
    bucket: cfg.bucket,
    size,
    contentType: contentType || 'application/octet-stream',
    publicUrl: cfg.publicBucket
      ? getSupabasePublicUrl({ projectUrl: cfg.projectUrl, bucket: cfg.bucket, fullPath })
      : ''
  };
}

/**
 * Download an object from Supabase Storage as text or ArrayBuffer.
 */
export async function downloadSupabaseFile({
  projectUrl,
  anonKey,
  bucket = DEFAULT_SUPABASE_BUCKET,
  fullPath,
  publicBucket = false,
  asArrayBuffer = false,
  fetchImpl = null
} = {}) {
  const cfg = assertValidConfig({ projectUrl, anonKey, bucket, publicBucket });
  const cleanPath = normalizeSupabaseSubfolder(fullPath);
  if (!cleanPath) throw new Error('Object path is required to download.');

  const doFetch = resolveFetch(fetchImpl);
  const encodedBucket = encodeURIComponent(cfg.bucket);
  const encodedPath = encodeSupabasePath(cleanPath);
  const endpoint = cfg.publicBucket ? 'public' : 'authenticated';
  const url = `${cfg.projectUrl}/storage/v1/object/${endpoint}/${encodedBucket}/${encodedPath}`;

  let resp;
  try {
    resp = await doFetch(url, {
      method: 'GET',
      headers: cfg.publicBucket ? {} : buildSupabaseHeaders(cfg.anonKey)
    });
  } catch (err) {
    throw new Error(`Download from Supabase Storage failed: ${err?.message || 'network error'}`);
  }

  if (!resp.ok) {
    const payload = await parseErrorPayload(resp);
    const wrapped = new Error(formatSupabaseError(resp.status, payload, cfg.bucket));
    wrapped.status = resp.status;
    throw wrapped;
  }

  const content = asArrayBuffer ? await resp.arrayBuffer() : await resp.text();
  return {
    name: cleanPath.split('/').pop() || 'file',
    fullPath: cleanPath,
    content,
    contentType: resp.headers?.get?.('content-type') || ''
  };
}

/**
 * Generate a shareable link (public URL for public buckets, or temporary signed URL for private buckets).
 */
export async function createSupabaseShareUrl({
  projectUrl,
  anonKey,
  bucket = DEFAULT_SUPABASE_BUCKET,
  fullPath,
  publicBucket = false,
  expiresIn = 3600,
  fetchImpl = null
} = {}) {
  const cfg = assertValidConfig({ projectUrl, anonKey, bucket, publicBucket });
  const cleanPath = normalizeSupabaseSubfolder(fullPath);
  if (!cleanPath) throw new Error('Object path is required to create a link.');

  if (cfg.publicBucket) {
    return getSupabasePublicUrl({ projectUrl: cfg.projectUrl, bucket: cfg.bucket, fullPath: cleanPath });
  }

  const doFetch = resolveFetch(fetchImpl);
  const encodedBucket = encodeURIComponent(cfg.bucket);
  const encodedPath = encodeSupabasePath(cleanPath);
  const url = `${cfg.projectUrl}/storage/v1/object/sign/${encodedBucket}/${encodedPath}`;

  const resp = await doFetch(url, {
    method: 'POST',
    headers: buildSupabaseHeaders(cfg.anonKey, {
      'Content-Type': 'application/json'
    }),
    body: JSON.stringify({ expiresIn: Math.max(60, Number(expiresIn) || 3600) })
  });

  if (!resp.ok) {
    const payload = await parseErrorPayload(resp);
    const wrapped = new Error(formatSupabaseError(resp.status, payload, cfg.bucket));
    wrapped.status = resp.status;
    throw wrapped;
  }

  const data = await resp.json().catch(() => ({}));
  const signedPath = String(data?.signedURL || data?.signedUrl || '').trim();
  if (!signedPath) {
    throw new Error('Supabase did not return a signed URL.');
  }
  if (/^https?:\/\//i.test(signedPath)) return signedPath;
  if (signedPath.startsWith('/storage/v1/')) return `${cfg.projectUrl}${signedPath}`;
  return `${cfg.projectUrl}/storage/v1${signedPath.startsWith('/') ? '' : '/'}${signedPath}`;
}

/**
 * Delete a file from Supabase Storage.
 */
export async function deleteSupabaseFile({
  projectUrl,
  anonKey,
  bucket = DEFAULT_SUPABASE_BUCKET,
  fullPath,
  fetchImpl = null
} = {}) {
  const cfg = assertValidConfig({ projectUrl, anonKey, bucket });
  const cleanPath = normalizeSupabaseSubfolder(fullPath);
  if (!cleanPath) throw new Error('Object path is required to delete.');

  const doFetch = resolveFetch(fetchImpl);
  const encodedBucket = encodeURIComponent(cfg.bucket);
  const url = `${cfg.projectUrl}/storage/v1/object/${encodedBucket}`;

  const resp = await doFetch(url, {
    method: 'DELETE',
    headers: buildSupabaseHeaders(cfg.anonKey, {
      'Content-Type': 'application/json'
    }),
    body: JSON.stringify({ prefixes: [cleanPath] })
  });

  if (!resp.ok) {
    const payload = await parseErrorPayload(resp);
    const wrapped = new Error(formatSupabaseError(resp.status, payload, cfg.bucket));
    wrapped.status = resp.status;
    throw wrapped;
  }

  return { deleted: true, fullPath: cleanPath };
}

/**
 * Test connectivity and bucket access by listing the configured root prefix.
 */
export async function testSupabaseStorage({
  projectUrl,
  anonKey,
  bucket = DEFAULT_SUPABASE_BUCKET,
  prefix = '',
  publicBucket = false,
  fetchImpl = null
} = {}) {
  const start = Date.now();
  try {
    const cfg = assertValidConfig({ projectUrl, anonKey, bucket, prefix, publicBucket });
    const res = await listSupabaseFiles({ ...cfg, subfolder: '', fetchImpl });
    return {
      ok: true,
      bucket: cfg.bucket,
      fullPath: res.fullPath,
      itemCount: res.items.length,
      latencyMs: Date.now() - start
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || 'Supabase Storage connection test failed.',
      status: err?.status || 0
    };
  }
}
