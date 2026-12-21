/**
 * Independent Platform Identity & Shared Sync Protocol Metadata for JSI FieldOps.
 *
 * Each app (Desktop, Android, iOS, Web PWA) builds independently with its own
 * appId and platform config, while sharing SYNC_GROUP_ID so all devices stay
 * synchronized together seamlessly.
 */

export const SYNC_GROUP_ID = 'jsi-fieldops-sync-v1';
export const SYNC_PROTOCOL_VERSION = 2;
export const APP_VERSION = '1.0.0';
export const DEVICE_STORAGE_KEY = 'jsi_fieldops_device_v1';

export const PLATFORM_META = {
  desktop: {
    id: 'desktop',
    name: 'Desktop App',
    shortName: 'Desktop',
    icon: '🖥️',
    appId: 'com.johnstonssurveying.fieldops.desktop',
    defaultLabel: 'Office Desktop'
  },
  android: {
    id: 'android',
    name: 'Android App',
    shortName: 'Android',
    icon: '🤖',
    appId: 'com.johnstonssurveying.fieldops.android',
    defaultLabel: 'Field Android'
  },
  ios: {
    id: 'ios',
    name: 'iOS App',
    shortName: 'iOS',
    icon: '📱',
    appId: 'com.johnstonssurveying.fieldops.ios',
    defaultLabel: 'Field iOS'
  },
  web: {
    id: 'web',
    name: 'Web App (PWA)',
    shortName: 'Web',
    icon: '🌐',
    appId: 'com.johnstonssurveying.fieldops.web',
    defaultLabel: 'Web Browser'
  }
};

export function detectPlatform(win = typeof window !== 'undefined' ? window : null) {
  if (win?.jsiPlatform?.isDesktop) return 'desktop';
  if (win?.jsiPlatform?.platformId && PLATFORM_META[win.jsiPlatform.platformId]) {
    return win.jsiPlatform.platformId;
  }

  // Capacitor native runtime detection
  const capPlatform =
    typeof win?.Capacitor?.getPlatform === 'function' ? win.Capacitor.getPlatform() : '';
  if (capPlatform === 'android') return 'android';
  if (capPlatform === 'ios') return 'ios';

  const ua = String(win?.navigator?.userAgent || '').toLowerCase();
  if (ua.includes('electron')) return 'desktop';
  if (win?.Capacitor?.isNativePlatform?.()) {
    if (ua.includes('android')) return 'android';
    if (ua.includes('iphone') || ua.includes('ipad') || ua.includes('ipod')) return 'ios';
  }

  return 'web';
}

function makeDeviceId(platformId) {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36).slice(-5);
  return `dev_${platformId}_${ts}${rand}`;
}

export function getOrCreateDeviceIdentity(
  storage = typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null,
  win = typeof window !== 'undefined' ? window : null
) {
  const platformId = detectPlatform(win);
  const meta = PLATFORM_META[platformId] || PLATFORM_META.web;

  if (storage) {
    try {
      const raw = storage.getItem(DEVICE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.deviceId === 'string' && parsed.deviceId.trim()) {
          return {
            deviceId: parsed.deviceId.trim(),
            deviceLabel:
              typeof parsed.deviceLabel === 'string' && parsed.deviceLabel.trim()
                ? parsed.deviceLabel.trim()
                : meta.defaultLabel,
            platform: platformId
          };
        }
      }
    } catch {
      // Regenerate below
    }
  }

  const identity = {
    deviceId: makeDeviceId(platformId),
    deviceLabel: meta.defaultLabel,
    platform: platformId
  };

  if (storage) {
    try {
      storage.setItem(DEVICE_STORAGE_KEY, JSON.stringify(identity));
    } catch {
      // Ignore storage errors
    }
  }
  return identity;
}

export function saveDeviceLabel(
  newLabel,
  storage = typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null,
  win = typeof window !== 'undefined' ? window : null
) {
  const identity = getOrCreateDeviceIdentity(storage, win);
  const meta = PLATFORM_META[identity.platform] || PLATFORM_META.web;
  const clean = String(newLabel || '').trim() || meta.defaultLabel;
  const updated = {
    ...identity,
    deviceLabel: clean.slice(0, 60)
  };
  if (storage) {
    try {
      storage.setItem(DEVICE_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // Ignore storage errors
    }
  }
  return updated;
}

export function getPlatformInfo(
  storage = typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null,
  win = typeof window !== 'undefined' ? window : null
) {
  const identity = getOrCreateDeviceIdentity(storage, win);
  const meta = PLATFORM_META[identity.platform] || PLATFORM_META.web;
  return {
    platform: identity.platform,
    name: meta.name,
    shortName: meta.shortName,
    icon: meta.icon,
    appId: win?.jsiPlatform?.appId || meta.appId,
    version: win?.jsiPlatform?.version || APP_VERSION,
    syncGroupId: win?.jsiPlatform?.syncGroupId || SYNC_GROUP_ID,
    syncProtocolVersion: SYNC_PROTOCOL_VERSION,
    deviceId: identity.deviceId,
    deviceLabel: identity.deviceLabel,
    isNative: Boolean(win?.jsiPlatform?.isNative || win?.Capacitor?.isNativePlatform?.())
  };
}
