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
import { completeOneDriveOAuth, fetchMicrosoftProfile } from './onedrive.js';
import { createAutoSyncController } from './autoSync.js';

/**
 * Exact 6 orange pill navigation items on the purple JSI FieldOps dashboard card.
 */
const NAV_ITEMS = [
  { id: 'field-notes', labelHtml: 'FIELD<br>NOTES', title: 'FIELD NOTES', subtitle: 'Field book observations, stations & crew logs' },
  { id: 'projects', labelHtml: 'PROJECTS', title: 'PROJECTS', subtitle: 'Manage jobs, datums, crews & active project' },
  { id: 'messenger', labelHtml: 'MESSENGER', title: 'MESSENGER', subtitle: 'Live crew & office CAD coordination channels' },
  { id: 'import-export', labelHtml: 'IMPORT/<br>EXPORT', title: 'IMPORT / EXPORT', subtitle: 'OneDrive, Topcon MAGNET Field, Civil 3D, AutoCAD .DWG/.DXF, LandXML, .RW5, .MXL & .FBK' },
  { id: 'viewer', labelHtml: 'VIEWER', title: 'VIEWER', subtitle: 'Interactive 2D CAD & survey plot (.DWG, .DXF, LandXML, .FBK, .TXT)' },
  { id: 'linework-points', labelHtml: 'LINEWORK/<br>POINTS', title: 'LINEWORK / POINTS', subtitle: 'Coordinates, polylines, closure length & area' }
];

const DOUBLE_CHEVRON_SVG = `
  <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
    <path d="M7.5 6.5L17 16L7.5 25.5L11.8 25.5L21.3 16L11.8 6.5Z" fill="#FF6B24" stroke="#181615" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M15.2 6.5L24.7 16L15.2 25.5L19.5 25.5L29 16L19.5 6.5Z" fill="#FF6B24" stroke="#181615" stroke-width="1.6" stroke-linejoin="round"/>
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

function renderSyncPill(status) {
  if (!wsSyncBtn || !status) return;
  wsSyncBtn.className = `sync-status-pill is-${status.state || 'idle'}`;
  const labels = {
    off: '☁ Sync Off',
    idle: '☁ Sync',
    pending: '☁ Pending…',
    syncing: '☁ Syncing…',
    synced: '☁ Synced',
    offline: '☁ Offline',
    error: '☁ Sync Error'
  };
  wsSyncBtn.textContent = labels[status.state] || '☁ Sync';
  wsSyncBtn.title = status.message || 'OneDrive Auto Sync — click to configure';
}

const autoSync = createAutoSyncController({
  store,
  onStatus: renderSyncPill
});
let currentCleanup = null;
let terminusController = null;

function toast(message) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  toastContainer.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function renderNavRail() {
  const unread = store.getUnreadMessageCount();
  const project = store.getActiveProject();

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
        ${badge}
        <span class="dash-pill-label">${item.labelHtml}</span>
        <span class="dash-pill-badge">${DOUBLE_CHEVRON_SVG}</span>
      </button>
    `;
  }).join('');

  dashCard.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      navigate(btn.getAttribute('data-view'));
    });
  });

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
    currentCleanup();
    currentCleanup = null;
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
    wsTitle.textContent = 'DASHBOARD OVERVIEW';
    wsSubtitle.textContent = 'Active project KPIs, site plot preview & recent activity';
  } else if (viewId === 'terminus') {
    wsTitle.textContent = 'TERMINUS';
    wsSubtitle.textContent = '100% offline surveying & CAD assistant — no login, no API key';
  } else if (meta) {
    wsTitle.textContent = meta.title;
    wsSubtitle.textContent = meta.subtitle;
  }

  const ctx = {
    store,
    navigate,
    openViewer: (ptNum = null) => navigate('viewer', { focusPointNumber: ptNum }),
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

  switch (viewId) {
    case 'overview':
      renderOverview(wsBody, ctx);
      break;
    case 'field-notes':
      currentCleanup = renderFieldNotes(wsBody, ctx) || null;
      break;
    case 'projects':
      renderProjects(wsBody, ctx);
      break;
    case 'messenger':
      currentCleanup = renderMessenger(wsBody, ctx) || null;
      break;
    case 'import-export':
      renderImportExport(wsBody, {
        ...ctx,
        autoSync,
        initialTab: options.tab || 'general'
      });
      break;
    case 'viewer':
      currentCleanup = renderViewer(wsBody, {
        ...ctx,
        focusPointNumber: options.focusPointNumber ?? null
      }) || null;
      break;
    case 'linework-points':
      renderLineworkPoints(wsBody, {
        ...ctx,
        initialSubTab: options.subTab || 'points'
      });
      break;
    default:
      renderOverview(wsBody, ctx);
  }

  // Scroll workspace back to top on navigation
  const workspaceEl = document.querySelector('.workspace');
  if (workspaceEl) workspaceEl.scrollTop = 0;
}

backBtn?.addEventListener('click', () => navigate('home'));
railOverviewBtn?.addEventListener('click', () => navigate('overview'));
wsProjectBtn?.addEventListener('click', () => navigate('projects'));
wsSyncBtn?.addEventListener('click', () => navigate('import-export', { tab: 'onedrive' }));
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
