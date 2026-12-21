import {
  bytesToBase64Url,
  decryptEnvelope,
  deriveCircleKey,
  encryptEnvelope,
  generateRandomId,
  randomBytes
} from './crypto.js';

const TOKEN_STORAGE_KEY = 'closed_aim_onedrive_tokens_v1';
const PKCE_SESSION_KEY = 'closed_aim_onedrive_pkce_v1';

export function buildOneDriveScopes(mode = 'approot') {
  if (mode === 'shared') {
    return 'offline_access User.Read Files.ReadWrite';
  }
  return 'offline_access User.Read Files.ReadWrite.AppFolder';
}

export async function createPkceChallenge(verifier) {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier)
  );
  return bytesToBase64Url(new Uint8Array(digest));
}

export function getTokenStore(storage = null) {
  const target =
    storage ||
    (typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null);
  return {
    load() {
      if (!target) return null;
      try {
        const raw = target.getItem(TOKEN_STORAGE_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    },
    save(tokens) {
      if (!target) return;
      try {
        if (!tokens) {
          target.removeItem(TOKEN_STORAGE_KEY);
        } else {
          target.setItem(TOKEN_STORAGE_KEY, JSON.stringify(tokens));
        }
      } catch {
        // ignore storage errors
      }
    }
  };
}

export async function buildAuthorizationUrl({
  clientId,
  tenant = 'common',
  mode = 'approot',
  redirectUri,
  sessionStore = null
}) {
  if (!clientId || !clientId.trim()) {
    throw new Error('Microsoft Azure App Client ID is required');
  }
  const cleanClientId = clientId.trim();
  const cleanTenant = (tenant || 'common').trim();
  const cleanRedirect = redirectUri || `${window.location.origin}${window.location.pathname}`;
  const verifier = bytesToBase64Url(randomBytes(48));
  const challenge = await createPkceChallenge(verifier);
  const state = generateRandomId('odstate');
  const scope = buildOneDriveScopes(mode);

  const session =
    sessionStore ||
    (typeof globalThis.sessionStorage !== 'undefined' ? globalThis.sessionStorage : null);
  if (session) {
    session.setItem(
      PKCE_SESSION_KEY,
      JSON.stringify({
        verifier,
        state,
        clientId: cleanClientId,
        tenant: cleanTenant,
        mode,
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
    verifier
  };
}

export async function completeOAuthRedirect({
  searchParams,
  fetchImpl = globalThis.fetch.bind(globalThis),
  tokenStorage = null,
  sessionStore = null
}) {
  const params = searchParams instanceof URLSearchParams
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
  const rawPending = session ? session.getItem(PKCE_SESSION_KEY) : null;
  if (!rawPending) {
    throw new Error('Missing PKCE session state; please start OneDrive sign-in again.');
  }
  const pending = JSON.parse(rawPending);
  if (pending.state !== state) {
    throw new Error('OAuth state mismatch; aborted OneDrive sign-in.');
  }
  session.removeItem(PKCE_SESSION_KEY);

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
    throw new Error(data.error_description || data.error || 'Token exchange with Microsoft failed');
  }

  const tokenRecord = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    clientId: pending.clientId,
    tenant: pending.tenant,
    mode: pending.mode,
    scope: data.scope || ''
  };
  getTokenStore(tokenStorage).save(tokenRecord);
  return tokenRecord;
}

export async function getValidAccessToken({
  fetchImpl = globalThis.fetch.bind(globalThis),
  tokenStorage = null
} = {}) {
  const store = getTokenStore(tokenStorage);
  const tokens = store.load();
  if (!tokens || !tokens.accessToken) {
    return null;
  }
  if (Date.now() < (tokens.expiresAt || 0) - 60_000) {
    return tokens.accessToken;
  }
  if (!tokens.refreshToken) {
    store.save(null);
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
    store.save(null);
    throw new Error(data.error_description || 'OneDrive session expired; please reconnect.');
  }

  const updated = {
    ...tokens,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || tokens.refreshToken,
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000
  };
  store.save(updated);
  return updated.accessToken;
}

export function disconnectOneDrive(tokenStorage = null) {
  getTokenStore(tokenStorage).save(null);
}

export async function fetchMicrosoftProfile(accessToken, fetchImpl = globalThis.fetch.bind(globalThis)) {
  const resp = await fetchImpl('https://graph.microsoft.com/v1.0/me?$select=displayName,userPrincipalName,mail', {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!resp.ok) {
    throw new Error(`Failed to load Microsoft profile (${resp.status})`);
  }
  return resp.json();
}

function normalizeFolderPath(folderPath) {
  return String(folderPath || '/ClosedAIM-Shared')
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean);
}

async function fetchGraphItemJson(itemUrl, accessToken, fetchImpl) {
  const metaResp = await fetchImpl(itemUrl, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (metaResp.status === 404) {
    return null;
  }
  if (!metaResp.ok) {
    const errText = await metaResp.text();
    throw new Error(`OneDrive metadata read error (${metaResp.status}): ${errText}`);
  }
  const meta = await metaResp.json();
  const downloadUrl = meta['@microsoft.graph.downloadUrl'];
  let contentResp;
  if (downloadUrl) {
    // Download directly from pre-authenticated Graph downloadUrl without Authorization header (CORS safe)
    contentResp = await fetchImpl(downloadUrl);
  } else {
    contentResp = await fetchImpl(`${itemUrl}:/content`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
  }
  if (!contentResp.ok) {
    throw new Error(`OneDrive file download failed (${contentResp.status})`);
  }
  const json = await contentResp.json();
  return {
    etag: meta.eTag || meta['@odata.etag'] || '',
    data: json
  };
}

export async function ensureOneDriveFolder(folderSegments, accessToken, fetchImpl = globalThis.fetch.bind(globalThis)) {
  let parentId = 'root';
  let currentPath = '';
  for (const segment of folderSegments) {
    currentPath = currentPath ? `${currentPath}/${segment}` : segment;
    const encodedPath = currentPath.split('/').map(encodeURIComponent).join('/');
    const checkResp = await fetchImpl(
      `https://graph.microsoft.com/v1.0/me/drive/root:/${encodedPath}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (checkResp.ok) {
      const existing = await checkResp.json();
      parentId = existing.id;
      continue;
    }
    if (checkResp.status !== 404) {
      throw new Error(`OneDrive folder check failed (${checkResp.status})`);
    }
    const createEndpoint =
      parentId === 'root'
        ? 'https://graph.microsoft.com/v1.0/me/drive/root/children'
        : `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(parentId)}/children`;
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
      const retryResp = await fetchImpl(
        `https://graph.microsoft.com/v1.0/me/drive/root:/${encodedPath}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (!retryResp.ok) throw new Error('OneDrive folder creation conflict');
      const retryObj = await retryResp.json();
      parentId = retryObj.id;
    } else {
      throw new Error(`Could not create OneDrive folder "${segment}" (${createResp.status})`);
    }
  }
  return parentId;
}

/**
 * Mode 1: Personal Encrypted Vault in OneDrive AppFolder (/Apps/<App>/...)
 */
export async function syncOneDriveAppVault({
  accessToken,
  circle,
  exportSnapshotFn,
  mergeRemoteFn,
  fileName = `closed-aim-${circle.circleId}.aimvault.json`,
  fetchImpl = globalThis.fetch.bind(globalThis)
}) {
  const circleKey = await deriveCircleKey(circle.secretB64, circle.saltB64);
  const safeName = encodeURIComponent(fileName);
  const itemUrl = `https://graph.microsoft.com/v1.0/me/drive/special/approot:/${safeName}`;

  let totalNewMessages = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const remote = await fetchGraphItemJson(itemUrl, accessToken, fetchImpl);
    let etagHeader = {};
    if (remote && remote.data) {
      const decrypted = await decryptEnvelope(circleKey, remote.data);
      const { newlyAdded } = mergeRemoteFn(circle.circleId, decrypted);
      totalNewMessages += newlyAdded.length;
      if (remote.etag) {
        etagHeader = { 'If-Match': remote.etag };
      }
    }

    const latestSnapshot = exportSnapshotFn(circle.circleId);
    const encryptedVault = await encryptEnvelope(circleKey, latestSnapshot, {
      circleId: circle.circleId,
      packetId: generateRandomId('vault')
    });

    const uploadResp = await fetchImpl(`${itemUrl}:/content`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...etagHeader
      },
      body: JSON.stringify(encryptedVault)
    });

    if (uploadResp.status === 412 && attempt === 0) {
      // Another device uploaded concurrently; re-pull, merge, and retry once
      continue;
    }
    if (!uploadResp.ok) {
      const txt = await uploadResp.text();
      throw new Error(`OneDrive vault upload failed (${uploadResp.status}): ${txt}`);
    }
    return {
      mode: 'approot',
      fileName,
      downloadedMessages: totalNewMessages,
      uploadedMessages: latestSnapshot.messages.length
    };
  }
  return { mode: 'approot', fileName, downloadedMessages: totalNewMessages, uploadedMessages: 0 };
}

/**
 * Mode 2: Shared OneDrive Folder Sync (serverless multi-member closed circle)
 */
export async function syncOneDriveSharedFolder({
  accessToken,
  circle,
  sharedFolderPath = '/ClosedAIM-Shared',
  processedPackets = [],
  mergeRemoteFn,
  fetchImpl = globalThis.fetch.bind(globalThis)
}) {
  const circleKey = await deriveCircleKey(circle.secretB64, circle.saltB64);
  const folderSegments = [...normalizeFolderPath(sharedFolderPath), circle.circleId];
  const folderId = await ensureOneDriveFolder(folderSegments, accessToken, fetchImpl);

  const listResp = await fetchImpl(
    `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(folderId)}/children?$top=200`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!listResp.ok) {
    throw new Error(`Failed to list shared OneDrive folder (${listResp.status})`);
  }
  const listing = await listResp.json();
  const children = Array.isArray(listing.value) ? listing.value : [];

  const processedSet = new Set(processedPackets);
  const knownRemoteMessageIds = new Set();
  let downloadedPackets = 0;
  let downloadedMessages = 0;

  // Read any packet files we haven't processed yet
  for (const item of children) {
    if (!item.name || !item.name.endsWith('.aimpkt.json')) continue;
    if (processedSet.has(item.name)) continue;

    let downloadUrl = item['@microsoft.graph.downloadUrl'];
    if (!downloadUrl) {
      const metaResp = await fetchImpl(
        `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(item.id)}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (metaResp.ok) {
        const meta = await metaResp.json();
        downloadUrl = meta['@microsoft.graph.downloadUrl'];
      }
    }
    const pktResp = downloadUrl
      ? await fetchImpl(downloadUrl)
      : await fetchImpl(
          `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(item.id)}/content`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
    if (!pktResp.ok) continue;
    const envelope = await pktResp.json();
    try {
      const decrypted = await decryptEnvelope(circleKey, envelope);
      for (const m of decrypted.messages || []) {
        if (m.id) knownRemoteMessageIds.add(m.id);
      }
      const { newlyAdded } = mergeRemoteFn(circle.circleId, decrypted);
      downloadedMessages += newlyAdded.length;
      downloadedPackets += 1;
      processedSet.add(item.name);
    } catch {
      // Ignore packets encrypted with a different key or non-matching format
    }
  }

  // Upload any local messages not yet recorded in processed remote packets
  // Wait: track uploaded IDs in processedSet with `uploaded:` prefix so we only upload deltas
  const unsyncedMessages = (circle.messages || []).filter(
    (m) => !knownRemoteMessageIds.has(m.id) && !processedSet.has(`uploaded:${circle.circleId}:${m.id}`)
  );
  const rosterTag = `roster:${circle.circleId}:${(circle.members || []).length}:${(circle.rooms || []).length}`;
  const rosterChanged = !processedSet.has(rosterTag);

  let uploadedPackets = 0;
  let uploadedMessages = 0;
  if (unsyncedMessages.length > 0 || rosterChanged || children.length === 0) {
    const packetPayload = {
      v: 1,
      circleId: circle.circleId,
      name: circle.name,
      groups: circle.groups,
      members: circle.members,
      rooms: circle.rooms,
      messages: unsyncedMessages,
      sentAt: Date.now()
    };
    const packetId = generateRandomId('pkt');
    const pktFileName = `pkt-${Date.now()}-${packetId}.aimpkt.json`;
    const envelope = await encryptEnvelope(circleKey, packetPayload, {
      circleId: circle.circleId,
      packetId
    });
    const uploadResp = await fetchImpl(
      `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(folderId)}:/${encodeURIComponent(pktFileName)}:/content`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(envelope)
      }
    );
    if (!uploadResp.ok) {
      throw new Error(`Shared OneDrive packet upload failed (${uploadResp.status})`);
    }
    processedSet.add(pktFileName);
    processedSet.add(rosterTag);
    for (const m of unsyncedMessages) {
      processedSet.add(`uploaded:${circle.circleId}:${m.id}`);
    }
    uploadedPackets = 1;
    uploadedMessages = unsyncedMessages.length;
  }

  return {
    mode: 'shared',
    folderPath: `/${folderSegments.join('/')}`,
    downloadedPackets,
    downloadedMessages,
    uploadedPackets,
    uploadedMessages,
    processedPackets: Array.from(processedSet).slice(-5000)
  };
}

/**
 * Mode 3A: Local OneDrive Sync Folder (File System Access API DirectoryHandle)
 */
export async function syncWithLocalOneDriveDirectory({
  dirHandle,
  circle,
  processedPackets = [],
  mergeRemoteFn
}) {
  if (!dirHandle) {
    throw new Error('No local OneDrive folder selected');
  }
  const circleDir = await dirHandle.getDirectoryHandle(circle.circleId, { create: true });
  const circleKey = await deriveCircleKey(circle.secretB64, circle.saltB64);
  const processedSet = new Set(processedPackets);
  const knownRemoteIds = new Set();

  let downloadedPackets = 0;
  let downloadedMessages = 0;

  for await (const [name, handle] of circleDir.entries()) {
    if (handle.kind !== 'file' || !name.endsWith('.aimpkt.json')) continue;
    if (processedSet.has(name)) continue;
    try {
      const file = await handle.getFile();
      const envelope = JSON.parse(await file.text());
      const decrypted = await decryptEnvelope(circleKey, envelope);
      for (const m of decrypted.messages || []) {
        if (m.id) knownRemoteIds.add(m.id);
      }
      const { newlyAdded } = mergeRemoteFn(circle.circleId, decrypted);
      downloadedMessages += newlyAdded.length;
      downloadedPackets += 1;
      processedSet.add(name);
    } catch {
      // Skip unreadable or mismatched key files
    }
  }

  const unsyncedMessages = (circle.messages || []).filter(
    (m) => !knownRemoteIds.has(m.id) && !processedSet.has(`localup:${circle.circleId}:${m.id}`)
  );

  let uploadedPackets = 0;
  let uploadedMessages = 0;
  if (unsyncedMessages.length > 0 || downloadedPackets === 0) {
    const packetId = generateRandomId('pkt');
    const pktFileName = `pkt-${Date.now()}-${packetId}.aimpkt.json`;
    const envelope = await encryptEnvelope(
      circleKey,
      {
        v: 1,
        circleId: circle.circleId,
        name: circle.name,
        groups: circle.groups,
        members: circle.members,
        rooms: circle.rooms,
        messages: unsyncedMessages
      },
      { circleId: circle.circleId, packetId }
    );
    const fileHandle = await circleDir.getFileHandle(pktFileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(JSON.stringify(envelope, null, 2));
    await writable.close();

    processedSet.add(pktFileName);
    for (const m of unsyncedMessages) {
      processedSet.add(`localup:${circle.circleId}:${m.id}`);
    }
    uploadedPackets = 1;
    uploadedMessages = unsyncedMessages.length;
  }

  return {
    mode: 'local-folder',
    downloadedPackets,
    downloadedMessages,
    uploadedPackets,
    uploadedMessages,
    processedPackets: Array.from(processedSet).slice(-5000)
  };
}

/**
 * Mode 3B: Portable Encrypted Snapshot (.aimsync.json) for manual OneDrive file sync
 */
export async function exportEncryptedSyncSnapshot(circle, snapshot) {
  const circleKey = await deriveCircleKey(circle.secretB64, circle.saltB64);
  const envelope = await encryptEnvelope(circleKey, snapshot, {
    circleId: circle.circleId,
    packetId: generateRandomId('snap')
  });
  return JSON.stringify(envelope, null, 2);
}

export async function importEncryptedSyncSnapshot(jsonText, circle, mergeRemoteFn) {
  const envelope = JSON.parse(jsonText);
  const circleKey = await deriveCircleKey(circle.secretB64, circle.saltB64);
  const decrypted = await decryptEnvelope(circleKey, envelope);
  if (decrypted.circleId && decrypted.circleId !== circle.circleId) {
    throw new Error('This sync file belongs to a different Closed Circle');
  }
  const { newlyAdded } = mergeRemoteFn(circle.circleId, decrypted);
  return { newlyAddedCount: newlyAdded.length, totalMessages: (decrypted.messages || []).length };
}
