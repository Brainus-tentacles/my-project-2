import { escapeHtml } from './geo.js';
import { createStore } from './store.js';
import { renderOverview } from './views/overview.js';
import { renderFieldNotes } from './views/fieldNotes.js';
import { renderProjects } from './views/projects.js';
import { renderMessenger } from './views/messenger.js';
import { renderImportExport } from './views/importExport.js';
import { renderViewer } from './views/viewer.js';
import { renderLineworkPoints } from './views/lineworkPoints.js';
import { mountTerminus } from './views/terminus.js';
import { completeOneDriveOAuth, fetchMicrosoftProfile, isOneDriveConnected } from './onedrive.js';
import { createFirebaseClient, isFirebaseConfigValid } from './firebase.js';
import { createAutoSyncController } from './autoSync.js';

/**
 * Core navigation items on the sleek JSI FieldOps sidebar.
 */
const NAV_ITEMS = [
  { id: 'field-notes', labelHtml: 'Field Notes', title: 'Field Notes', subtitle: 'Observations, stations, sketches & field book logs' },
  { id: 'projects', labelHtml: 'Projects', title: 'Projects', subtitle: 'Jobs, datums, active project & Field/CAD roster' },
  { id: 'messenger', labelHtml: 'Messenger', title: 'Messenger', subtitle: 'Field & office CAD coordination channels' },
  { id: 'import-export', labelHtml: 'Import / Export', title: 'Import / Export', subtitle: 'Firebase Sync & Messaging, Supabase Storage, OneDrive, MAGNET Field, Civil 3D, DWG/DXF & LandXML' },
  { id: 'viewer', labelHtml: 'CAD Viewer', title: 'CAD Viewer', subtitle: 'Interactive 2D plot & CAD layer inspection' },
  { id: 'linework-points', labelHtml: 'Linework & Points', title: 'Linework & Points', subtitle: 'Separate points by code, isolate & connect linework, closure & parcel area' }
];

const CHEVRON_SVG = `
  <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M7.5 4.5L13 10L7.5 15.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>
`;

const store = createStore();
const appShell = document.getElementById('app-shell');
const dashCard = document.getElementById('dash-card');
const mobileStrip = document.getElementById('mobile-project-strip');
const wsTitle = document.getElementById('ws-title');
const wsSubtitle = document.getElementById('ws-subtitle');
const wsProjectBtn = document.getElementById('ws-project-btn');
const wsSyncBtn = document.getElementById('ws-sync-btn');
const wsTerminusBtn = document.getElementById('ws-terminus-btn');
const wsBody = document.getElementById('workspace-body');
const terminusHost = document.getElementById('terminus-workspace-host');
const backBtn = document.getElementById('back-btn');
const railOverviewBtn = document.getElementById('rail-overview-btn');
const toastContainer = document.getElementById('toast-container');

let activeView = window.innerWidth >= 900 ? 'overview' : 'home';

let lastSyncPillSig = '';
function renderSyncPill(status) {
  if (!wsSyncBtn || !status) return;
  const className = `sync-status-pill is-${status.state || 'idle'}${status.firebaseLive ? ' is-firebase-live' : ''}`;
  const labels = {
    off: '☁ Sync Off',
    idle: '☁ Sync',
    pending: '☁ Pending…',
    syncing: '☁ Syncing…',
    synced: status.firebaseLive ? '🔥 Live Sync' : '☁ Synced',
    offline: '☁ Offline',
    error: '☁ Sync Error'
  };
  const label = labels[status.state] || '☁ Sync';
  const title = status.message || 'Firebase & OneDrive Auto Sync — click to configure';
  const sig = `${className}|${label}|${title}`;
  if (sig === lastSyncPillSig) return;
  lastSyncPillSig = sig;
  wsSyncBtn.className = className;
  wsSyncBtn.textContent = label;
  wsSyncBtn.title = title;
}

const firebaseClient = createFirebaseClient();

async function showAppNotification({ title = 'JSI FieldOps', body = '', kind = 'sync', channelId = '', projectId = '' } = {}) {
  const summary = body ? `${title}: ${body}` : title;
  if (typeof document !== 'undefined' && !document.hidden) {
    toast(summary);
    return;
  }
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const view = kind === 'message' || channelId ? 'messenger' : projectId ? 'projects' : 'overview';
  const opts = {
    body,
    icon: './assets/jsi-logo.jpg',
    badge: './assets/jsi-logo.jpg',
    tag: `jsi-fieldops-${view}`,
    data: { view, channelId, projectId }
  };
  try {
    const reg = await navigator.serviceWorker?.getRegistration?.('./sw.js');
    if (reg?.showNotification) {
      await reg.showNotification(title, opts);
      return;
    }
  } catch {
    // Fallback to window Notification
  }
  try {
    new Notification(title, opts);
  } catch {
    // Ignore browser notification errors
  }
}

const autoSync = createAutoSyncController({
  store,
  firebaseClient,
  onStatus: renderSyncPill,
  onNotification: (alert) => {
    showAppNotification(alert);
  }
});

firebaseClient.onForegroundMessage((payload) => {
  const notif = payload?.notification || {};
  const data = payload?.data || {};
  const title = notif.title || data.title || 'JSI FieldOps';
  const body = notif.body || data.body || 'New field notification';
  toast(`${title}: ${body}`);
});

if (typeof navigator !== 'undefined' && navigator.serviceWorker?.addEventListener) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    const msg = event?.data;
    if (!msg || msg.type !== 'jsi:notification-click') return;
    if (msg.channelId) {
      store.setActiveChannel(msg.channelId);
      navigate('messenger');
    } else if (msg.projectId) {
      store.setActiveProject(msg.projectId);
      navigate('projects');
    } else if (msg.view) {
      navigate(msg.view);
    }
  });
}
let currentCleanup = null;
let terminusController = null;

function toast(message) {
  if (!toastContainer) return;
  while (toastContainer.children.length >= 4) {
    toastContainer.firstElementChild?.remove();
  }
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = String(message ?? '');
  toastContainer.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

let lastNavRailSig = '';

function renderNavRail(force = false) {
  const unread = store.getUnreadMessageCount();
  const project = store.getActiveProject();
  const sig = `${activeView}|${project?.id || ''}|${project?.jobNumber || ''}|${project?.name || ''}|${unread}`;
  if (!force && sig === lastNavRailSig) return;
  lastNavRailSig = sig;

  if (mobileStrip) {
    if (project) {
      mobileStrip.innerHTML = `
        <strong>${escapeHtml(project.jobNumber)} • ${escapeHtml(project.name)}</strong>
        <button type="button" class="mobile-strip-btn" id="mobile-overview-btn">Overview</button>
      `;
    } else {
      mobileStrip.innerHTML = `
        <strong>No active project</strong>
        <button type="button" class="mobile-strip-btn" id="mobile-overview-btn">+ Create</button>
      `;
    }
    mobileStrip.querySelector('#mobile-overview-btn')?.addEventListener('click', () => navigate(project ? 'overview' : 'projects'));
  }

  dashCard.innerHTML = NAV_ITEMS.map((item) => {
    const isActive = activeView === item.id;
    const badge = item.id === 'messenger' && unread > 0
      ? `<span class="dash-pill-count" aria-label="${unread} unread">${unread}</span>`
      : '';
    return `
      <button type="button" class="dash-pill ${isActive ? 'is-active' : ''}" data-view="${item.id}" aria-current="${isActive ? 'page' : 'false'}">
        <span class="dash-pill-label">${item.labelHtml}</span>
        ${badge}
        <span class="dash-pill-badge">${CHEVRON_SVG}</span>
      </button>
    `;
  }).join('');

  dashCard.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigate(btn.getAttribute('data-view'));
    });
  });

  if (railOverviewBtn) {
    railOverviewBtn.classList.toggle('is-active', activeView === 'overview');
  }
  if (wsProjectBtn) {
    wsProjectBtn.textContent = project
      ? `${project.jobNumber} • ${project.name}`
      : '+ Create Project';
  }

  if (wsTerminusBtn) {
    wsTerminusBtn.classList.toggle('is-active', activeView === 'terminus');
  }
}

function runCleanup() {
  if (typeof currentCleanup === 'function') {
    const fn = currentCleanup;
    currentCleanup = null;
    try {
      fn();
    } catch {
      // Ignore cleanup errors during view transitions
    }
  }
}

function navigate(viewId, options = {}) {
  runCleanup();
  activeView = viewId;

  if (viewId === 'home') {
    appShell.classList.remove('in-module');
    if (terminusHost) terminusHost.hidden = true;
    if (wsBody) wsBody.hidden = false;
    renderNavRail();
    return;
  }

  appShell.classList.add('in-module');
  renderNavRail();

  const meta = NAV_ITEMS.find((i) => i.id === viewId);
  if (viewId === 'overview') {
    wsTitle.textContent = 'Overview';
    wsSubtitle.textContent = 'Project summary, plot preview & recent activity';
  } else if (viewId === 'terminus') {
    wsTitle.textContent = 'Terminus';
    wsSubtitle.textContent = 'Survey & CAD assistant';
  } else if (meta) {
    wsTitle.textContent = meta.title;
    wsSubtitle.textContent = meta.subtitle;
  }

  const ctx = {
    store,
    navigate,
    openViewer: (ptNum = null, viewerOpts = {}) =>
      navigate('viewer', { focusPointNumber: ptNum, ...(viewerOpts || {}) }),
    toast
  };

  // Persistent host for Terminus so conversation state stays mounted across tab switches
  if (viewId === 'terminus') {
    if (wsBody) {
      wsBody.innerHTML = '';
      wsBody.hidden = true;
    }
    if (terminusHost) {
      terminusHost.hidden = false;
      if (!terminusController) {
        terminusController = mountTerminus(terminusHost, ctx);
      } else {
        terminusController.onActivate();
      }
    }
    const workspaceEl = document.querySelector('.workspace');
    if (workspaceEl) workspaceEl.scrollTop = 0;
    return;
  }

  if (terminusHost) terminusHost.hidden = true;
  if (wsBody) wsBody.hidden = false;
  wsBody.innerHTML = '';

  try {
    switch (viewId) {
      case 'overview':
        currentCleanup = renderOverview(wsBody, ctx) || null;
        break;
      case 'field-notes':
        currentCleanup = renderFieldNotes(wsBody, ctx) || null;
        break;
      case 'projects':
        currentCleanup = renderProjects(wsBody, ctx) || null;
        break;
      case 'messenger':
        currentCleanup = renderMessenger(wsBody, ctx) || null;
        break;
      case 'import-export':
        currentCleanup = renderImportExport(wsBody, {
          ...ctx,
          autoSync,
          firebaseClient,
          initialTab: options.tab || 'general'
        }) || null;
        break;
      case 'viewer':
        currentCleanup = renderViewer(wsBody, {
          ...ctx,
          focusPointNumber: options.focusPointNumber ?? null,
          initialIsolatedCodes: options.isolateCodes ?? null,
          initialCodeMode: options.codeMode ?? 'string',
          initialConnectMode: Boolean(options.connectMode)
        }) || null;
        break;
      case 'linework-points':
        currentCleanup = renderLineworkPoints(wsBody, {
          ...ctx,
          initialSubTab: options.subTab || 'points',
          initialIsolateCodes: options.isolateCodes ?? null
        }) || null;
        break;
      default:
        currentCleanup = renderOverview(wsBody, ctx) || null;
    }
  } catch (err) {
    console.error(`[JSI FieldOps] View "${viewId}" failed to render:`, err);
    wsBody.innerHTML = `
      <div class="panel empty-state" style="padding:28px 20px;">
        <h3 style="margin:0 0 8px;">Unable to render this view</h3>
        <p class="muted-text" style="margin:0 0 14px;">${escapeHtml(err?.message || 'An unexpected error occurred.')}</p>
        <button type="button" class="btn btn-primary" id="ws-recover-btn">Return to Overview</button>
      </div>
    `;
    wsBody.querySelector('#ws-recover-btn')?.addEventListener('click', () => navigate('overview'));
  }

  // Scroll workspace back to top on navigation
  const workspaceEl = document.querySelector('.workspace');
  if (workspaceEl) workspaceEl.scrollTop = 0;
}

backBtn?.addEventListener('click', () => navigate('home'));
railOverviewBtn?.addEventListener('click', () => navigate('overview'));
wsProjectBtn?.addEventListener('click', () => navigate('projects'));
wsSyncBtn?.addEventListener('click', () => {
  const fbCfg = store.getFirebaseConfig();
  const preferredTab = !isFirebaseConfigValid(fbCfg) && isOneDriveConnected() ? 'onedrive' : 'firebase';
  navigate('import-export', { tab: preferredTab });
});
wsTerminusBtn?.addEventListener('click', () => navigate('terminus'));

// Electron desktop menu "Cloud -> Sync Now" hook
window.addEventListener('jsi:sync-now', () => {
  autoSync.syncNow({ reason: 'menu', force: true }).then((res) => {
    if (res.ok) toast(`Sync complete: ${res.summary}`);
    else if (res.offline) toast('Offline — queued for auto sync');
    else if (res.error) toast(res.error);
  });
});

// Keep pill badges & active project header synchronized
store.subscribe(() => {
  renderNavRail();
});

// Handle crossing the desktop/mobile breakpoint gracefully
window.addEventListener('resize', () => {
  if (window.innerWidth >= 900 && activeView === 'home') {
    navigate('overview');
  }
});

// Initial mount
navigate(activeView);

// Complete Microsoft OneDrive OAuth 2.0 + PKCE redirect callback if present
if (window.location.search && (window.location.search.includes('code=') || window.location.search.includes('error='))) {
  const params = new URLSearchParams(window.location.search);
  const cleanUrl = `${window.location.origin}${window.location.pathname}${window.location.hash || ''}`;
  window.history.replaceState({}, document.title, cleanUrl);
  completeOneDriveOAuth({ searchParams: params })
    .then(async (tokens) => {
      if (!tokens) return;
      let accountName = '';
      let accountEmail = '';
      try {
        const profile = await fetchMicrosoftProfile(tokens.accessToken);
        accountName = profile.displayName || '';
        accountEmail = profile.mail || profile.userPrincipalName || '';
      } catch {
        // Non-fatal profile lookup
      }
      store.updateOneDriveConfig({
        clientId: tokens.clientId,
        tenant: tokens.tenant,
        mode: tokens.mode,
        accountName,
        accountEmail,
        lastSyncAt: Date.now(),
        lastSyncStatus: 'Connected'
      });
      toast(`Connected to Microsoft OneDrive${accountName ? ` as ${accountName}` : ''}`);
      navigate('import-export', { tab: 'onedrive' });
    })
    .catch((err) => {
      toast(err?.message || 'Microsoft OneDrive sign-in failed');
      navigate('import-export', { tab: 'onedrive' });
    });
}
