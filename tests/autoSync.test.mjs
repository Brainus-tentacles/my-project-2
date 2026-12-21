import test from 'node:test';
import assert from 'node:assert/strict';

import { createStore } from '../src/dashboard/store.js';
import { createAutoSyncController } from '../src/dashboard/autoSync.js';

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

function makeFakeDirHandle(initialFiles = {}) {
  const dirs = new Map();
  const files = new Map(Object.entries(initialFiles));

  return {
    name: 'OneDrive',
    async getDirectoryHandle(name, { create = false } = {}) {
      if (!dirs.has(name)) {
        if (!create) throw new Error('Not found');
        dirs.set(name, makeFakeDirHandle());
      }
      return dirs.get(name);
    },
    async getFileHandle(name, { create = false } = {}) {
      if (!files.has(name) && !create) throw new Error('Not found');
      return {
        kind: 'file',
        name,
        async getFile() {
          const text = files.get(name) ?? '';
          return {
            size: text.length,
            lastModified: Date.now(),
            async text() {
              return text;
            }
          };
        },
        async createWritable() {
          let buf = '';
          return {
            async write(data) {
              buf += String(data);
            },
            async close() {
              files.set(name, buf);
            }
          };
        }
      };
    },
    async *entries() {
      for (const [name, content] of files.entries()) {
        yield [
          name,
          {
            kind: 'file',
            name,
            async getFile() {
              return {
                size: content.length,
                lastModified: Date.now(),
                async text() {
                  return content;
                }
              };
            }
          }
        ];
      }
      for (const [name, dir] of dirs.entries()) {
        yield [name, { kind: 'directory', name, ...dir }];
      }
    },
    _dumpFiles() {
      return Object.fromEntries(files.entries());
    },
    _getSubdir(name) {
      return dirs.get(name);
    }
  };
}

test('store: upsertSyncedProject merges newer remote projects and ignores stale ones', () => {
  const storage = makeMemoryStorage();
  const store = createStore(storage);
  const existing = store.addProject({ name: 'Local Base Job', jobNumber: '#2026-100', setActive: true });

  // Stale remote update should be ignored
  const staleRes = store.upsertSyncedProject({
    ...existing,
    name: 'Old Name',
    updatedAt: existing.updatedAt - 10_000
  });
  assert.equal(staleRes.action, 'unchanged');
  assert.equal(store.getActiveProject().name, existing.name);

  // Newer remote update should apply cleanly
  const newerRes = store.upsertSyncedProject({
    ...existing,
    name: 'Updated From Field',
    updatedAt: existing.updatedAt + 60_000
  });
  assert.equal(newerRes.action, 'updated');
  assert.equal(store.getActiveProject().name, 'Updated From Field');

  // New remote project should be added
  const addRes = store.upsertSyncedProject({
    id: 'proj_remote_999',
    name: 'Remote Survey',
    jobNumber: '#2026-999',
    updatedAt: Date.now()
  });
  assert.equal(addRes.action, 'added');
  assert.equal(store.getState().projects.length, 2);
});

test('autoSync: local OneDrive folder syncs bidirectionally & auto-pushes after edits', async () => {
  const storage = makeMemoryStorage();
  const store = createStore(storage);
  const statuses = [];

  const rootDir = makeFakeDirHandle();
  const backupsDir = await rootDir.getDirectoryHandle('Backups', { create: true });
  const activeProj = store.addProject({ name: 'Field Lot A', jobNumber: '#2026-101', setActive: true });
  const remoteBundle = {
    format: 'fieldops-project-bundle',
    version: 1,
    project: {
      id: 'proj_from_tablet',
      name: 'Tablet Topo Job',
      jobNumber: '#2026-888',
      status: 'Active',
      updatedAt: Date.now() + 5000,
      points: [{ number: 1, northing: 100, easting: 200, elevation: 50, code: 'BM', layer: 'Control' }],
      linework: [],
      notes: []
    }
  };
  const wf = await backupsDir.getFileHandle('2026-888-tablet-topo-job-fieldops-backup.json', { create: true });
  const w = await wf.createWritable();
  await w.write(JSON.stringify(remoteBundle));
  await w.close();

  const controller = createAutoSyncController({
    store,
    onStatus: (s) => statuses.push(s),
    pushDebounceMs: 30,
    isConnectedFn: () => false,
    isOnlineFn: () => true
  });

  try {
    // Attaching local folder triggers immediate bidirectional sync
    controller.setLocalDirHandle(rootDir);
    await new Promise((r) => setTimeout(r, 80));

    // Pulled remote project
    assert.ok(store.getState().projects.some((p) => p.id === 'proj_from_tablet'));
    // Pushed existing local project
    const written = Object.keys(backupsDir._dumpFiles());
    assert.ok(written.some((name) => name.includes('field-lot-a')));

    // Edit local project -> triggers debounced auto-push
    store.updateProject(activeProj.id, { name: 'Field Lot A Edited' });
    await new Promise((r) => setTimeout(r, 120));

    const latestRaw = Object.entries(backupsDir._dumpFiles()).find(([k]) => k.includes('field-lot-a-edited'));
    assert.ok(latestRaw);
    assert.ok(latestRaw[1].includes('Field Lot A Edited'));
    assert.ok(statuses.some((s) => s.state === 'synced'));
  } finally {
    controller.destroy();
  }
});

test('autoSync: reports offline status when cloud-only and disconnected from internet', async () => {
  const storage = makeMemoryStorage();
  const store = createStore(storage);
  let lastStatus = null;

  const controller = createAutoSyncController({
    store,
    onStatus: (s) => {
      lastStatus = s;
    },
    isConnectedFn: () => true,
    isOnlineFn: () => false,
    getTokenFn: async () => 'tok'
  });

  const res = await controller.syncNow({ reason: 'manual' });
  assert.equal(res.offline, true);
  assert.equal(lastStatus.state, 'offline');

  // Pausing auto sync stops non-forced sync
  store.updateOneDriveConfig({ autoSyncEnabled: false });
  const paused = await controller.syncNow({ reason: 'interval' });
  assert.equal(paused.skipped, true);
  assert.equal(lastStatus.state, 'off');

  controller.destroy();
});
