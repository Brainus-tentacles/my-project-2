/**
 * Offline Service Worker for JSI FieldOps (iOS, Android, macOS, Windows, Linux PWA).
 * Caches the app shell and all dashboard modules so field crews can work offline.
 */

const CACHE_NAME = 'jsi-fieldops-v32';
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/jsi-logo.jpg',
  './assets/terminus-icon.jpg',
  './styles/dashboard.css',
  './src/dashboard/main.js',
  './src/dashboard/store.js',
  './src/dashboard/avatars.js',
  './src/dashboard/geo.js',
  './src/dashboard/codeLinework.js',
  './src/dashboard/civilDesignRules.js',
  './src/dashboard/civilLineworkAI.js',
  './src/dashboard/lineworkReasoner.js',
  './src/dashboard/benchmarks.js',
  './src/dashboard/surveyHelper.js',
  './src/dashboard/platform.js',
  './src/dashboard/firebaseConfig.js',
  './src/dashboard/firebase.js',
  './src/dashboard/supabaseStorage.js',
  './src/dashboard/onedrive.js',
  './src/dashboard/autoSync.js',
  './src/dashboard/cadFormats.js',
  './src/dashboard/dwgBridge.js',
  './src/dashboard/sketchMath.js',
  './src/dashboard/integrations.js',
  './src/dashboard/views/overview.js',
  './src/dashboard/views/fieldNotes.js',
  './src/dashboard/views/fieldSketch.js',
  './src/dashboard/views/projects.js',
  './src/dashboard/views/messenger.js',
  './src/dashboard/views/importExport.js',
  './src/dashboard/views/viewer.js',
  './src/dashboard/views/lineworkPoints.js',
  './src/dashboard/views/terminus.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Network-first for HTML navigation so updates arrive promptly; fallback to cached shell offline
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Stale-while-revalidate for same-origin static assets & JS modules
  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      if (cached) {
        event.waitUntil(fetchPromise);
        return cached;
      }
      return fetchPromise;
    })
  );
});

// --- Firebase Cloud Messaging (FCM) / Web Push Notifications ---
self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json() || {};
    } catch {
      payload = { notification: { body: event.data.text() } };
    }
  }

  const notif = payload.notification || {};
  const data = payload.data || {};
  const title = notif.title || data.title || 'JSI FieldOps';
  const body = notif.body || data.body || 'New field update available.';
  const view = data.view || (data.channelId ? 'messenger' : data.projectId ? 'projects' : 'overview');
  const tag = notif.tag || data.tag || `jsi-fieldops-${view}`;

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: notif.icon || './assets/jsi-logo.jpg',
      badge: './assets/jsi-logo.jpg',
      tag,
      renotify: true,
      data: {
        url: data.url || './',
        view,
        channelId: data.channelId || '',
        projectId: data.projectId || ''
      }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = data.url || './';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          client.postMessage({
            type: 'jsi:notification-click',
            view: data.view || 'messenger',
            channelId: data.channelId || '',
            projectId: data.projectId || ''
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
