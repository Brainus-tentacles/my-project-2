import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildOneDriveScopes,
  normalizeOneDriveFolderPath,
  normalizeOneDriveFolderSegments,
  formatFileSize,
  buildOneDriveAuthUrl,
  completeOneDriveOAuth,
  getValidOneDriveToken,
  isOneDriveConnected,
  disconnectOneDrive,
  ensureOneDriveFolder,
  listOneDriveFiles,
  uploadOneDriveFile,
  downloadOneDriveFile,
  deleteOneDriveFile,
  createOneDriveShareLink,
  backupProjectToOneDrive
} from '../src/dashboard/onedrive.js';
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

test('onedrive: scopes, path normalization, and file size formatting', () => {
  assert.equal(buildOneDriveScopes('folder'), 'offline_access User.Read Files.ReadWrite');
  assert.equal(buildOneDriveScopes('approot'), 'offline_access User.Read Files.ReadWrite.AppFolder');

  assert.deepEqual(
    normalizeOneDriveFolderSegments('/JSI-FieldOps/../2026\\Oakridge/'),
    ['JSI-FieldOps', '2026', 'Oakridge']
  );
  assert.equal(normalizeOneDriveFolderPath('JSI-FieldOps/Backups'), '/JSI-FieldOps/Backups');
  assert.equal(normalizeOneDriveFolderPath('/'), '/');

  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(2 * 1024 * 1024), '2.00 MB');
});

test('onedrive: OAuth 2.0 + PKCE build, exchange, state guard, refresh & disconnect', async () => {
  const tokenStorage = makeMemoryStorage();
  const sessionStore = makeMemoryStorage();

  const { url, state } = await buildOneDriveAuthUrl({
    clientId: 'test-client-id-123',
    tenant: 'common',
    mode: 'folder',
    redirectUri: 'https://fieldops.example.com/',
    sessionStore
  });
  assert.ok(url.includes('login.microsoftonline.com/common/oauth2/v2.0/authorize'));
  assert.ok(url.includes('code_challenge_method=S256'));
  assert.ok(url.includes('client_id=test-client-id-123'));

  // Reject mismatched OAuth state
  const badSession = makeMemoryStorage();
  await buildOneDriveAuthUrl({
    clientId: 'test-client-id-123',
    redirectUri: 'https://fieldops.example.com/',
    sessionStore: badSession
  });
  await assert.rejects(
    () =>
      completeOneDriveOAuth({
        searchParams: new URLSearchParams({ code: 'abc', state: 'wrong_state' }),
        sessionStore: badSession,
        tokenStorage
      }),
    /state mismatch/i
  );

  // Successful code exchange
  const mockTokenFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      access_token: 'tok_initial',
      refresh_token: 'ref_initial',
      expires_in: 3600,
      scope: 'Files.ReadWrite User.Read'
    })
  });

  const saved = await completeOneDriveOAuth({
    searchParams: new URLSearchParams({ code: 'auth_code_xyz', state }),
    fetchImpl: mockTokenFetch,
    tokenStorage,
    sessionStore
  });
  assert.equal(saved.accessToken, 'tok_initial');
  assert.equal(isOneDriveConnected(tokenStorage), true);

  // Valid token returned without refresh
  const validTok = await getValidOneDriveToken({ tokenStorage, fetchImpl: mockTokenFetch });
  assert.equal(validTok, 'tok_initial');

  // Force expiration -> refresh
  const expiredRecord = { ...saved, expiresAt: Date.now() - 5000 };
  tokenStorage.setItem('jsi_fieldops_onedrive_tokens_v1', JSON.stringify(expiredRecord));
  const refreshed = await getValidOneDriveToken({
    tokenStorage,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: 'tok_refreshed',
        refresh_token: 'ref_updated',
        expires_in: 3600
      })
    })
  });
  assert.equal(refreshed, 'tok_refreshed');

  // Disconnect clears token
  disconnectOneDrive(tokenStorage);
  assert.equal(isOneDriveConnected(tokenStorage), false);
});

test('onedrive: Graph folder creation, listing, upload, download, share link, delete & backup', async () => {
  const calls = [];
  const mockFetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    calls.push({ url, method });

    if (url.endsWith('/root:/JSI-FieldOps') && method === 'GET') {
      return { ok: false, status: 404, text: async () => 'Not found' };
    }
    if (url.endsWith('/root/children') && method === 'POST') {
      return { ok: true, status: 201, json: async () => ({ id: 'fld_jsi', name: 'JSI-FieldOps' }) };
    }
    if (url.endsWith('/root:/JSI-FieldOps/Backups') && method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ id: 'fld_backups', name: 'Backups' }) };
    }
    if (url.includes('/items/fld_jsi/children') && method === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          value: [
            { id: 'f_2', name: 'points.csv', size: 1200, lastModifiedDateTime: '2026-12-21T20:00:00Z' },
            { id: 'd_1', name: 'Backups', folder: { childCount: 1 }, size: 0 }
          ]
        })
      };
    }
    if (url.includes(':/content') && method === 'PUT') {
      return {
        ok: true,
        status: 201,
        json: async () => ({
          id: 'item_new',
          name: 'oakridge-fieldops-backup.json',
          size: 4096,
          webUrl: 'https://onedrive.live.com/item_new'
        })
      };
    }
    if (url.endsWith('/items/f_2') && method === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 'f_2',
          name: 'points.csv',
          '@microsoft.graph.downloadUrl': 'https://download.example.com/points.csv'
        })
      };
    }
    if (url === 'https://download.example.com/points.csv') {
      return { ok: true, status: 200, text: async () => '1,5000,6000,400,BM' };
    }
    if (url.endsWith('/items/f_2/createLink') && method === 'POST') {
      return {
        ok: true,
        status: 201,
        json: async () => ({ link: { webUrl: 'https://onedrive.live.com/share/f_2' } })
      };
    }
    if (url.endsWith('/items/f_2') && method === 'DELETE') {
      return { ok: true, status: 204 };
    }
    return { ok: false, status: 404, text: async () => `Unexpected ${method} ${url}` };
  };

  const folder = await ensureOneDriveFolder({
    folderPath: '/JSI-FieldOps',
    mode: 'folder',
    accessToken: 'tok',
    fetchImpl: mockFetch
  });
  assert.equal(folder.id, 'fld_jsi');

  const list = await listOneDriveFiles({
    folderPath: '/JSI-FieldOps',
    mode: 'folder',
    createIfMissing: true,
    accessToken: 'tok',
    fetchImpl: mockFetch
  });
  assert.equal(list.items.length, 2);
  // Folders sorted first
  assert.equal(list.items[0].name, 'Backups');
  assert.equal(list.items[0].isFolder, true);

  const uploaded = await uploadOneDriveFile({
    folderPath: '/JSI-FieldOps/Backups',
    mode: 'folder',
    fileName: 'oakridge-fieldops-backup.json',
    content: '{}',
    contentType: 'application/json',
    accessToken: 'tok',
    fetchImpl: mockFetch
  });
  assert.equal(uploaded.id, 'item_new');

  const backup = await backupProjectToOneDrive({
    bundle: { format: 'fieldops-project-bundle', project: { name: 'Oakridge' } },
    projectSlug: '2026-104 Oakridge',
    folderPath: '/JSI-FieldOps',
    mode: 'folder',
    accessToken: 'tok',
    fetchImpl: mockFetch
  });
  assert.equal(backup.path, '/JSI-FieldOps/Backups/oakridge-fieldops-backup.json');

  const dl = await downloadOneDriveFile({ itemId: 'f_2', accessToken: 'tok', fetchImpl: mockFetch });
  assert.equal(dl.content, '1,5000,6000,400,BM');

  const shareUrl = await createOneDriveShareLink({ itemId: 'f_2', accessToken: 'tok', fetchImpl: mockFetch });
  assert.equal(shareUrl, 'https://onedrive.live.com/share/f_2');

  const deleted = await deleteOneDriveFile({ itemId: 'f_2', accessToken: 'tok', fetchImpl: mockFetch });
  assert.equal(deleted, true);
});

test('store: OneDrive config persists locally and never leaks into project exports', () => {
  const storage = makeMemoryStorage();
  const store = createStore(storage);

  const def = store.getOneDriveConfig();
  assert.equal(def.folderPath, '/JSI-FieldOps');
  assert.equal(def.mode, 'folder');

  store.updateOneDriveConfig({
    clientId: 'my-azure-app-id',
    tenant: 'organizations',
    folderPath: '/Surveys/2026',
    accountName: 'A. Rivera',
    accountEmail: 'arivera@example.com'
  });

  const reloaded = createStore(storage);
  assert.equal(reloaded.getOneDriveConfig().clientId, 'my-azure-app-id');
  assert.equal(reloaded.getOneDriveConfig().folderPath, '/Surveys/2026');

  const proj = store.addProject({ name: 'Sync Test Job', jobNumber: '#2026-102', setActive: true });
  const bundle = reloaded.exportProjectBundle(proj.id);
  assert.ok(!JSON.stringify(bundle).includes('my-azure-app-id'));
});
