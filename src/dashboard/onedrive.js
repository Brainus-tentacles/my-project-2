/**
 * Microsoft OneDrive integration for JSI FieldOps.
 *
 * Supports two seamless workflows with zero backend required:
 * 1. Microsoft Graph API (OAuth 2.0 Authorization Code + PKCE S256)
 *    - Works on web, iOS, Android, and desktop.
 *    - Stores tokens locally in a dedicated storage key (excluded from project backups).
 *    - Supports either a regular OneDrive folder (e.g. /JSI-FieldOps) or private App Folder.
 * 2. Local OneDrive Sync Folder (File System Access API)
 *    - Zero Azure Client ID required on Chrome/Edge/Desktop.
 *    - Reads & writes directly inside the user's local OneDrive synced folder.
 */

export const ONEDRIVE_TOKEN_STORAGE_KEY = 'jsi_fieldops_onedrive_tokens_v1';
export const ONEDRIVE_PKCE_SESSION_KEY = 'jsi_fieldops_onedrive_pkce_v1';
export const DEFAULT_ONEDRIVE_FOLDER = '/JSI-FieldOps';
export const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function generateRandomBytes(length = 32) {
  const arr = new Uint8Array(length);
  globalThis.crypto.getRandomValues(arr);
  return arr;
}

function generateStateId(prefix = 'jsiod') {
  return `${prefix}_${Date.now().toString(36)}_${bytesToBase64Url(generateRandomBytes(12))}`;
}

export function buildOneDriveScopes(mode = 'folder') {
  if (mode === 'approot') {
    return 'offline_access User.Read Files.ReadWrite.AppFolder';
  }
  return 'offline_access User.Read Files.ReadWrite';
}

export function normalizeOneDriveFolderSegments(folderPath = DEFAULT_ONEDRIVE_FOLDER) {
  return String(folderPath || DEFAULT_ONEDRIVE_FOLDER)
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..');
}

export function normalizeOneDriveFolderPath(folderPath = DEFAULT_ONEDRIVE_FOLDER) {
  const segs = normalizeOneDriveFolderSegments(folderPath);
  return segs.length > 0 ? `/${segs.join('/')}` : '/';
}

export function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export async function createPkceChallenge(verifier) {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier)
  );
  return bytesToBase64Url(new Uint8Array(digest));
}

export function getOneDriveTokenStore(storage = null) {
  const target =
    storage ||
    (typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null);
  return {
    load() {
      if (!target) return null;
      try {
        const raw = target.getItem(ONEDRIVE_TOKEN_STORAGE_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    },
    save(tokens) {
      if (!target) return;
      try {
        if (!tokens) {
          target.removeItem(ONEDRIVE_TOKEN_STORAGE_KEY);
        } else {
          target.setItem(ONEDRIVE_TOKEN_STORAGE_KEY, JSON.stringify(tokens));
        }
      } catch {
        // Ignore quota / privacy mode errors
      }
    }
  };
}

export function isOneDriveConnected(storage = null) {
  const tokens = getOneDriveTokenStore(storage).load();
  return Boolean(tokens && (tokens.accessToken || tokens.refreshToken));
}

export function disconnectOneDrive(storage = null) {
  getOneDriveTokenStore(storage).save(null);
}

export function getDefaultRedirectUri() {
  if (typeof window === 'undefined' || !window.location) return '';
  return `${window.location.origin}${window.location.pathname}`;
}

export async function buildOneDriveAuthUrl({
  clientId,
  tenant = 'common',
  mode = 'folder',
  redirectUri,
  sessionStore = null
}) {
  const cleanClientId = String(clientId || '').trim();
  if (!cleanClientId) {
    throw new Error('Microsoft Entra (Azure) App Client ID is required.');
  }
  const cleanTenant = String(tenant || 'common').trim() || 'common';
  const cleanRedirect = redirectUri || getDefaultRedirectUri();
  const verifier = bytesToBase64Url(generateRandomBytes(48));
  const challenge = await createPkceChallenge(verifier);
  const state = generateStateId('jsiod');
  const scope = buildOneDriveScopes(mode);

  const session =
    sessionStore ||
    (typeof globalThis.sessionStorage !== 'undefined' ? globalThis.sessionStorage : null);
  if (session) {
    session.setItem(
      ONEDRIVE_PKCE_SESSION_KEY,
      JSON.stringify({
        verifier,
        state,
        clientId: cleanClientId,
        tenant: cleanTenant,
        mode: mode === 'approot' ? 'approot' : 'folder',
        redirectUri: cleanRedirect,
        createdAt: Date.now()
      })
    );
  }

  const params = new URLSearchParams({
    client_id: cleanClientId,
    response_type: 'code',
    redirect_uri: cleanRedirect,
    response_mode: 'query',
    scope,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account'
  });

  return {
    url: `https://login.microsoftonline.com/${encodeURIComponent(cleanTenant)}/oauth2/v2.0/authorize?${params.toString()}`,
    state,
    verifier,
    redirectUri: cleanRedirect
  };
}

export async function completeOneDriveOAuth({
  searchParams,
  fetchImpl = globalThis.fetch.bind(globalThis),
  tokenStorage = null,
  sessionStore = null
}) {
  const params =
    searchParams instanceof URLSearchParams
      ? searchParams
      : new URLSearchParams(searchParams || '');

  const error = params.get('error');
  if (error) {
    throw new Error(params.get('error_description') || `Microsoft sign-in failed: ${error}`);
  }

  const code = params.get('code');
  const state = params.get('state');
  if (!code) return null;

  const session =
    sessionStore ||
    (typeof globalThis.sessionStorage !== 'undefined' ? globalThis.sessionStorage : null);
  const rawPending = session ? session.getItem(ONEDRIVE_PKCE_SESSION_KEY) : null;
  if (!rawPending) {
    throw new Error('Missing OneDrive PKCE sign-in state. Please start sign-in again.');
  }
  const pending = JSON.parse(rawPending);
  if (pending.state !== state) {
    throw new Error('OneDrive OAuth state mismatch; sign-in aborted.');
  }
  session.removeItem(ONEDRIVE_PKCE_SESSION_KEY);

  const body = new URLSearchParams({
    client_id: pending.clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: pending.redirectUri,
    code_verifier: pending.verifier,
    scope: buildOneDriveScopes(pending.mode)
  });

  const resp = await fetchImpl(
    `https://login.microsoftonline.com/${encodeURIComponent(pending.tenant)}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    }
  );
  const data = await resp.json();
  if (!resp.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || 'Microsoft token exchange failed.');
  }

  const record = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    clientId: pending.clientId,
    tenant: pending.tenant,
    mode: pending.mode,
    scope: data.scope || ''
  };
  getOneDriveTokenStore(tokenStorage).save(record);
  return record;
}

export async function getValidOneDriveToken({
  fetchImpl = globalThis.fetch.bind(globalThis),
  tokenStorage = null
} = {}) {
  const tokenStore = getOneDriveTokenStore(tokenStorage);
  const tokens = tokenStore.load();
  if (!tokens || !tokens.accessToken) return null;

  if (Date.now() < (tokens.expiresAt || 0) - 60_000) {
    return tokens.accessToken;
  }

  if (!tokens.refreshToken) {
    tokenStore.save(null);
    return null;
  }

  const body = new URLSearchParams({
    client_id: tokens.clientId,
    grant_type: 'refresh_token',
    refresh_token: tokens.refreshToken,
    scope: buildOneDriveScopes(tokens.mode)
  });
  const resp = await fetchImpl(
    `https://login.microsoftonline.com/${encodeURIComponent(tokens.tenant || 'common')}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    }
  );
  const data = await resp.json();
  if (!resp.ok || !data.access_token) {
    tokenStore.save(null);
    throw new Error(data.error_description || 'OneDrive session expired; please reconnect.');
  }

  const updated = {
    ...tokens,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || tokens.refreshToken,
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000
  };
  tokenStore.save(updated);
  return updated.accessToken;
}

export async function fetchMicrosoftProfile(accessToken, fetchImpl = globalThis.fetch.bind(globalThis)) {
  const resp = await fetchImpl(`${GRAPH_BASE}/me?$select=displayName,userPrincipalName,mail`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!resp.ok) {
    throw new Error(`Could not load Microsoft profile (HTTP ${resp.status})`);
  }
  return resp.json();
}

function getRootEndpoint(mode = 'folder') {
  return mode === 'approot'
    ? `${GRAPH_BASE}/me/drive/special/approot`
    : `${GRAPH_BASE}/me/drive/root`;
}

export async function ensureOneDriveFolder({
  folderPath = DEFAULT_ONEDRIVE_FOLDER,
  mode = 'folder',
  accessToken,
  fetchImpl = globalThis.fetch.bind(globalThis)
}) {
  const segments = normalizeOneDriveFolderSegments(folderPath);
  const rootEndpoint = getRootEndpoint(mode);

  if (segments.length === 0) {
    const rootResp = await fetchImpl(rootEndpoint, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!rootResp.ok) {
      throw new Error(`Could not access OneDrive root folder (HTTP ${rootResp.status})`);
    }
    const rootObj = await rootResp.json();
    return { id: rootObj.id, path: '/' };
  }

  let parentId = null;
  let currentPath = '';
  for (const segment of segments) {
    currentPath = currentPath ? `${currentPath}/${segment}` : segment;
    const encodedPath = currentPath.split('/').map(encodeURIComponent).join('/');
    const checkResp = await fetchImpl(`${rootEndpoint}:/${encodedPath}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (checkResp.ok) {
      const existing = await checkResp.json();
      parentId = existing.id;
      continue;
    }
    if (checkResp.status !== 404) {
      throw new Error(`OneDrive folder lookup failed (HTTP ${checkResp.status})`);
    }

    const createEndpoint = parentId
      ? `${GRAPH_BASE}/me/drive/items/${encodeURIComponent(parentId)}/children`
      : `${rootEndpoint}/children`;
    const createResp = await fetchImpl(createEndpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        name: segment,
        folder: {},
        '@microsoft.graph.conflictBehavior': 'fail'
      })
    });
    if (createResp.ok) {
      const created = await createResp.json();
      parentId = created.id;
    } else if (createResp.status === 409) {
      const retryResp = await fetchImpl(`${rootEndpoint}:/${encodedPath}`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (!retryResp.ok) throw new Error(`OneDrive folder conflict for "${segment}"`);
      const retryObj = await retryResp.json();
      parentId = retryObj.id;
    } else {
      throw new Error(`Could not create OneDrive folder "${segment}" (HTTP ${createResp.status})`);
    }
  }

  return { id: parentId, path: `/${segments.join('/')}` };
}

export async function listOneDriveFiles({
  folderPath = DEFAULT_ONEDRIVE_FOLDER,
  mode = 'folder',
  createIfMissing = true,
  accessToken,
  fetchImpl = globalThis.fetch.bind(globalThis)
}) {
  const segments = normalizeOneDriveFolderSegments(folderPath);
  const rootEndpoint = getRootEndpoint(mode);
  let targetUrl;
  let resolvedPath = segments.length ? `/${segments.join('/')}` : '/';

  if (createIfMissing) {
    const folder = await ensureOneDriveFolder({ folderPath, mode, accessToken, fetchImpl });
    targetUrl = `${GRAPH_BASE}/me/drive/items/${encodeURIComponent(folder.id)}/children?$top=200&$orderby=name`;
    resolvedPath = folder.path;
  } else if (segments.length === 0) {
    targetUrl = `${rootEndpoint}/children?$top=200&$orderby=name`;
  } else {
    const encoded = segments.map(encodeURIComponent).join('/');
    targetUrl = `${rootEndpoint}:/${encoded}:/children?$top=200&$orderby=name`;
  }

  const resp = await fetchImpl(targetUrl, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (resp.status === 404) {
    return { path: resolvedPath, items: [] };
  }
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Failed to list OneDrive folder (HTTP ${resp.status}): ${errText}`);
  }
  const data = await resp.json();
  const rawItems = Array.isArray(data.value) ? data.value : [];
  const items = rawItems
    .map((item) => ({
      id: item.id,
      name: item.name,
      size: Number(item.size) || 0,
      isFolder: Boolean(item.folder),
      childCount: item.folder?.childCount ?? 0,
      lastModified: item.lastModifiedDateTime || '',
      webUrl: item.webUrl || '',
      downloadUrl: item['@microsoft.graph.downloadUrl'] || ''
    }))
    .sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

  return { path: resolvedPath, items };
}

export async function uploadOneDriveFile({
  folderPath = DEFAULT_ONEDRIVE_FOLDER,
  mode = 'folder',
  fileName,
  content,
  contentType = 'application/octet-stream',
  accessToken,
  fetchImpl = globalThis.fetch.bind(globalThis)
}) {
  const cleanName = String(fileName || '').trim().replace(/[\\/]/g, '_');
  if (!cleanName) {
    throw new Error('File name is required for OneDrive upload.');
  }
  const folder = await ensureOneDriveFolder({ folderPath, mode, accessToken, fetchImpl });
  const endpoint = `${GRAPH_BASE}/me/drive/items/${encodeURIComponent(folder.id)}:/${encodeURIComponent(cleanName)}:/content`;

  const resp = await fetchImpl(endpoint, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': contentType
    },
    body: content
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`OneDrive upload failed (HTTP ${resp.status}): ${errText}`);
  }
  const meta = await resp.json();
  return {
    id: meta.id,
    name: meta.name,
    size: Number(meta.size) || 0,
    path: `${folder.path === '/' ? '' : folder.path}/${meta.name}`,
    webUrl: meta.webUrl || '',
    lastModified: meta.lastModifiedDateTime || new Date().toISOString()
  };
}

export async function downloadOneDriveFile({
  itemId,
  downloadUrl = '',
  asArrayBuffer = false,
  accessToken,
  fetchImpl = globalThis.fetch.bind(globalThis)
}) {
  let targetUrl = downloadUrl;
  let metaName = '';

  if (!targetUrl) {
    const metaResp = await fetchImpl(`${GRAPH_BASE}/me/drive/items/${encodeURIComponent(itemId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!metaResp.ok) {
      throw new Error(`OneDrive item lookup failed (HTTP ${metaResp.status})`);
    }
    const meta = await metaResp.json();
    metaName = meta.name || '';
    targetUrl = meta['@microsoft.graph.downloadUrl'] || '';
  }

  const resp = targetUrl
    ? await fetchImpl(targetUrl)
    : await fetchImpl(`${GRAPH_BASE}/me/drive/items/${encodeURIComponent(itemId)}/content`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });

  if (!resp.ok) {
    throw new Error(`OneDrive download failed (HTTP ${resp.status})`);
  }
  return {
    name: metaName,
    content: asArrayBuffer ? await resp.arrayBuffer() : await resp.text()
  };
}

export async function deleteOneDriveFile({
  itemId,
  accessToken,
  fetchImpl = globalThis.fetch.bind(globalThis)
}) {
  const resp = await fetchImpl(`${GRAPH_BASE}/me/drive/items/${encodeURIComponent(itemId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!resp.ok && resp.status !== 204) {
    throw new Error(`OneDrive delete failed (HTTP ${resp.status})`);
  }
  return true;
}

export async function createOneDriveShareLink({
  itemId,
  type = 'view',
  scope = 'organization',
  accessToken,
  fetchImpl = globalThis.fetch.bind(globalThis)
}) {
  const resp = await fetchImpl(`${GRAPH_BASE}/me/drive/items/${encodeURIComponent(itemId)}/createLink`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ type, scope })
  });
  if (!resp.ok) {
    throw new Error(`Could not create OneDrive share link (HTTP ${resp.status})`);
  }
  const data = await resp.json();
  return data?.link?.webUrl || '';
}

export async function backupProjectToOneDrive({
  bundle,
  projectSlug,
  folderPath = DEFAULT_ONEDRIVE_FOLDER,
  mode = 'folder',
  accessToken,
  fetchImpl = globalThis.fetch.bind(globalThis)
}) {
  const slug = String(projectSlug || 'project')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'project';
  const fileName = `${slug}-fieldops-backup.json`;
  const payload = JSON.stringify(bundle, null, 2);
  return uploadOneDriveFile({
    folderPath: `${normalizeOneDriveFolderPath(folderPath)}/Backups`,
    mode,
    fileName,
    content: payload,
    contentType: 'application/json',
    accessToken,
    fetchImpl
  });
}

/* =========================================================
 * Local OneDrive Sync Folder Helpers (File System Access API)
 * ========================================================= */

export function isLocalFolderPickerSupported() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

export async function saveFileToLocalFolder({ dirHandle, subfolder = '', fileName, content }) {
  if (!dirHandle) throw new Error('No local OneDrive folder selected.');
  let targetDir = dirHandle;
  const segments = normalizeOneDriveFolderSegments(subfolder);
  for (const seg of segments) {
    targetDir = await targetDir.getDirectoryHandle(seg, { create: true });
  }
  const cleanName = String(fileName || '').trim().replace(/[\\/]/g, '_');
  const fileHandle = await targetDir.getFileHandle(cleanName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(content);
  await writable.close();
  return { name: cleanName, path: segments.length ? `${segments.join('/')}/${cleanName}` : cleanName };
}

export async function listLocalFolderFiles({ dirHandle, subfolder = '' }) {
  if (!dirHandle) return [];
  let targetDir = dirHandle;
  const segments = normalizeOneDriveFolderSegments(subfolder);
  for (const seg of segments) {
    try {
      targetDir = await targetDir.getDirectoryHandle(seg, { create: false });
    } catch {
      return [];
    }
  }
  const items = [];
  for await (const [name, handle] of targetDir.entries()) {
    if (handle.kind === 'directory') {
      items.push({ name, isFolder: true, size: 0, lastModified: '', handle });
    } else {
      let size = 0;
      let lastModified = '';
      try {
        const f = await handle.getFile();
        size = f.size;
        lastModified = f.lastModified ? new Date(f.lastModified).toISOString() : '';
      } catch {
        // ignore stat errors
      }
      items.push({ name, isFolder: false, size, lastModified, handle });
    }
  }
  return items.sort((a, b) => {
    if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}
