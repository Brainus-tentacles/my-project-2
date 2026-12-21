import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SYNC_GROUP_ID,
  detectPlatform,
  getPlatformInfo,
  saveDeviceLabel
} from '../src/dashboard/platform.js';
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

test('platform: detects independent Desktop, Android, iOS & Web apps sharing SYNC_GROUP_ID', () => {
  assert.equal(detectPlatform({ jsiPlatform: { isDesktop: true } }), 'desktop');
  assert.equal(detectPlatform({ Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true } }), 'android');
  assert.equal(detectPlatform({ Capacitor: { getPlatform: () => 'ios', isNativePlatform: () => true } }), 'ios');
  assert.equal(detectPlatform({ navigator: { userAgent: 'Mozilla/5.0 Chrome/120' } }), 'web');

  const dStorage = makeMemoryStorage();
  const aStorage = makeMemoryStorage();
  const iStorage = makeMemoryStorage();

  const desk = getPlatformInfo(dStorage, { jsiPlatform: { isDesktop: true, isNative: true } });
  const droid = getPlatformInfo(aStorage, { Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true } });
  const ios = getPlatformInfo(iStorage, { Capacitor: { getPlatform: () => 'ios', isNativePlatform: () => true } });

  assert.equal(desk.appId, 'com.johnstonssurveying.fieldops.desktop');
  assert.equal(droid.appId, 'com.johnstonssurveying.fieldops.android');
  assert.equal(ios.appId, 'com.johnstonssurveying.fieldops.ios');

  // All 3 independent apps share the exact same sync group
  assert.equal(desk.syncGroupId, SYNC_GROUP_ID);
  assert.equal(droid.syncGroupId, SYNC_GROUP_ID);
  assert.equal(ios.syncGroupId, SYNC_GROUP_ID);

  // Device labels persist independently
  saveDeviceLabel('Crew 1 Pixel', aStorage, { Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true } });
  assert.equal(
    getPlatformInfo(aStorage, { Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true } }).deviceLabel,
    'Crew 1 Pixel'
  );
});

test('sync: Desktop, Android & iOS sync projects, Messenger channels/messages & fleet devices together', async () => {
  // In-memory shared relay representing cloud storage shared by all 3 apps
  let sharedRemoteEnvelope = null;
  const mockRelayFetch = async (_url, init = {}) => {
    if ((init.method || 'GET') === 'GET') {
      if (!sharedRemoteEnvelope) return { ok: false, status: 404 };
      return { ok: true, status: 200, json: async () => JSON.parse(sharedRemoteEnvelope) };
    }
    sharedRemoteEnvelope = init.body;
    return { ok: true, status: 200 };
  };

  const desktopStore = createStore(makeMemoryStorage());
  const androidStore = createStore(makeMemoryStorage());
  const iosStore = createStore(makeMemoryStorage());

  const relayUrl = 'https://sync.example.com/jsi-fieldops-sync-v1';
  desktopStore.updateOneDriveConfig({ syncEndpointUrl: relayUrl });
  androidStore.updateOneDriveConfig({ syncEndpointUrl: relayUrl });
  iosStore.updateOneDriveConfig({ syncEndpointUrl: relayUrl });

  const deskInfo = getPlatformInfo(makeMemoryStorage(), { jsiPlatform: { isDesktop: true, isNative: true } });
  const droidInfo = getPlatformInfo(makeMemoryStorage(), { Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true } });
  const iosInfo = getPlatformInfo(makeMemoryStorage(), { Capacitor: { getPlatform: () => 'ios', isNativePlatform: () => true } });

  const deskSync = createAutoSyncController({ store: desktopStore, fetchImpl: mockRelayFetch, isConnectedFn: () => false, getDeviceInfoFn: () => deskInfo });
  const droidSync = createAutoSyncController({ store: androidStore, fetchImpl: mockRelayFetch, isConnectedFn: () => false, getDeviceInfoFn: () => droidInfo });
  const iosSync = createAutoSyncController({ store: iosStore, fetchImpl: mockRelayFetch, isConnectedFn: () => false, getDeviceInfoFn: () => iosInfo });

  // Android creates a field project and sends a Messenger message
  const fieldProj = androidStore.addProject({ name: 'Highway 9 Stakeout', jobNumber: '#2026-303', setActive: true });
  const fieldCh = androidStore.addChannel('hwy9-crew');
  androidStore.sendMessage({ channelId: fieldCh.id, text: 'Hub set at Sta 12+50', pointRef: 100 });
  await droidSync.syncNow({ force: true });

  // Desktop syncs and receives Android's project, channel, message & device heartbeat
  await deskSync.syncNow({ force: true });
  assert.ok(desktopStore.getState().projects.some((p) => p.id === fieldProj.id));
  assert.ok(desktopStore.getState().channels.some((c) => c.name === '#hwy9-crew'));
  assert.ok(desktopStore.getState().messages.some((m) => m.text === 'Hub set at Sta 12+50'));
  assert.ok(desktopStore.getSyncedDevices().some((d) => d.platform === 'android'));

  // Desktop replies on Messenger & updates the project
  desktopStore.sendMessage({ channelId: fieldCh.id, text: 'Copy — updating CAD sheet now' });
  desktopStore.updateProject(fieldProj.id, { status: 'Review' });
  await deskSync.syncNow({ force: true });

  // iOS syncs and sees both Android + Desktop devices, updated project & full conversation
  await iosSync.syncNow({ force: true });
  const iosProj = iosStore.getState().projects.find((p) => p.id === fieldProj.id);
  assert.equal(iosProj?.status, 'Review');
  assert.ok(iosStore.getState().messages.some((m) => m.text === 'Hub set at Sta 12+50'));
  assert.ok(iosStore.getState().messages.some((m) => m.text === 'Copy — updating CAD sheet now'));

  const platforms = new Set(iosStore.getSyncedDevices().map((d) => d.platform));
  assert.ok(platforms.has('desktop'));
  assert.ok(platforms.has('android'));
  assert.ok(platforms.has('ios'));

  deskSync.destroy();
  droidSync.destroy();
  iosSync.destroy();
});
