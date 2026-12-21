import {
  escapeHtml,
  formatRelativeTime,
  serializeCsvPoints,
  serializeDxf,
  serializeGeoJson
} from '../geo.js';
import {
  OFFLINE_HELPER_QUICK_ACTIONS,
  buildProjectContextSummary,
  renderMarkdownSafe,
  runOfflineSurveyHelper
} from '../surveyHelper.js';

function downloadFile(filename, content, mimeType) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyToClipboard(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    await navigator.clipboard.writeText(text);
    return true;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  return ok;
}

function safeSlug(str) {
  return String(str || 'project')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'project';
}

/**
 * Mounts Terminus — the 100% offline surveying & CAD assistant built into JSI FieldOps.
 * No account, no login, no API key, and no internet connection required.
 */
export function mountTerminus(container, { store, toast }) {
  let isFullscreen = false;

  container.innerHTML = `
    <div class="ditfa-shell" id="terminus-shell">
      <div class="ditfa-topbar">
        <div class="ditfa-status-left">
          <span class="ditfa-live-pill">100% OFFLINE • TERMINUS</span>
          <span class="ditfa-proj-tag" id="terminus-proj-tag"></span>
        </div>

        <div class="ditfa-toolbar-actions">
          <div class="ditfa-inverse-bar">
            <label class="ditfa-inline-field">
              <span>Inverse</span>
              <select class="input ditfa-inv-select" id="terminus-inv-from" aria-label="From point"></select>
            </label>
            <span class="muted-small">&rarr;</span>
            <select class="input ditfa-inv-select" id="terminus-inv-to" aria-label="To point"></select>
            <button type="button" class="btn btn-sm btn-primary" id="terminus-inv-run-btn">Compute</button>
          </div>

          <button type="button" class="btn btn-sm btn-secondary" id="terminus-copy-ctx-btn" title="Copy active project coordinates, bearings, area & notes">
            Copy Project Data
          </button>

          <select class="input ditfa-export-select" id="terminus-export-select" aria-label="Export active project">
            <option value="">Export CAD…</option>
            <option value="csv">Download Points (.CSV)</option>
            <option value="dxf">Download CAD (.DXF)</option>
            <option value="geojson">Download Parcel (.GeoJSON)</option>
          </select>

          <button type="button" class="btn btn-sm btn-secondary" id="terminus-clear-btn">
            Clear Chat
          </button>

          <button type="button" class="btn btn-sm btn-primary" id="terminus-fullscreen-btn">
            Expand
          </button>
        </div>
      </div>

      <section class="ditfa-assistant-pane">
        <div class="ditfa-prompts-row" id="terminus-chips">
          ${OFFLINE_HELPER_QUICK_ACTIONS.map(
            (a) => `
            <button type="button" class="ditfa-prompt-chip" data-terminus-prompt="${escapeHtml(a.prompt)}">
              ${escapeHtml(a.label)}
            </button>
          `
          ).join('')}
        </div>

        <div class="ditfa-chat-stream" id="terminus-stream" aria-live="polite"></div>

        <form class="ditfa-composer" id="terminus-composer">
          <textarea
            class="input ditfa-composer-input"
            id="terminus-input"
            rows="2"
            placeholder="Ask Terminus offline: 'inverse 101 to 102', 'metes and bounds', 'traverse qa', 'area', 'setbacks front 25 side 10 rear 20', 'convert 250 ft to m', 'pt 104', 'help'…"
          ></textarea>
          <div class="ditfa-composer-actions">
            <button type="submit" class="btn btn-primary">Run</button>
          </div>
        </form>
      </section>
    </div>
  `;

  const shellEl = container.querySelector('#terminus-shell');
  const projTag = container.querySelector('#terminus-proj-tag');
  const invFromSelect = container.querySelector('#terminus-inv-from');
  const invToSelect = container.querySelector('#terminus-inv-to');
  const streamEl = container.querySelector('#terminus-stream');
  const inputEl = container.querySelector('#terminus-input');
  const exportSelect = container.querySelector('#terminus-export-select');
  const fullscreenBtn = container.querySelector('#terminus-fullscreen-btn');

  function syncProjectBadges() {
    const project = store.getActiveProject();
    if (projTag) {
      projTag.textContent = project
        ? `${project.jobNumber} • ${project.points.length} pts`
        : 'No active project';
    }
  }

  function syncPointSelects() {
    const project = store.getActiveProject();
    const pts = project?.points || [];
    if (pts.length === 0) {
      invFromSelect.innerHTML = `<option value="">No pts</option>`;
      invToSelect.innerHTML = `<option value="">No pts</option>`;
      return;
    }
    const prevFrom = invFromSelect.value;
    const prevTo = invToSelect.value;
    const optsHtml = pts
      .map((p) => `<option value="${escapeHtml(p.number)}">Pt ${escapeHtml(p.number)}</option>`)
      .join('');
    invFromSelect.innerHTML = optsHtml;
    invToSelect.innerHTML = optsHtml;
    invFromSelect.value = pts.some((p) => String(p.number) === prevFrom)
      ? prevFrom
      : String(pts[0].number);
    invToSelect.value = pts.some((p) => String(p.number) === prevTo)
      ? prevTo
      : String((pts[1] || pts[0]).number);
  }

  function renderMessages() {
    const project = store.getActiveProject();
    const messages = store.getHelperMessages(project?.id);

    if (messages.length === 0) {
      streamEl.innerHTML = `
        <div class="ditfa-chat-empty">
          <h3>✦ Terminus — Offline Survey Assistant</h3>
          <p>
            <strong>100% offline — no login, no account, no API key, and no external servers.</strong>
            Computes exact bearings, distances, inverses, traverse closure QA, metes-and-bounds drafts,
            parcel area, setbacks, elevation checks, and unit conversions straight from
            <strong>${escapeHtml(project ? `${project.jobNumber} • ${project.name}` : 'your active project')}</strong>.
          </p>
          <div class="ditfa-empty-callout">
            <strong>Quick Tips:</strong>
            <ul>
              <li>Tap any chip above (such as <strong>Metes &amp; Bounds</strong> or <strong>Traverse &amp; Closure QA</strong>) for an instant report.</li>
              <li>Use the <strong>Inverse</strong> picker in the top bar, or type <code>inverse 101 to 102</code>.</li>
              <li>Save any result straight to <strong>Field Notes</strong> or share it to crew <strong>Messenger</strong>.</li>
            </ul>
          </div>
        </div>
      `;
      return;
    }

    streamEl.innerHTML = messages
      .map((m) => {
        const isUser = m.role === 'user';
        return `
          <article class="ditfa-msg ${isUser ? 'is-user' : 'is-assistant'}" data-msg-id="${escapeHtml(m.id)}">
            <div class="ditfa-msg-head">
              <strong>${isUser ? 'You' : 'Terminus'}</strong>
              <span class="ditfa-msg-meta">${escapeHtml(formatRelativeTime(m.createdAt))}</span>
            </div>
            <div class="ditfa-msg-body">${isUser ? `<p>${escapeHtml(m.content).replace(/\n/g, '<br>')}</p>` : renderMarkdownSafe(m.content)}</div>
            ${!isUser ? `
              <div class="ditfa-msg-actions">
                <button type="button" class="btn-link" data-t-action="copy" data-msg-id="${escapeHtml(m.id)}">Copy</button>
                <button type="button" class="btn-link" data-t-action="save-note" data-msg-id="${escapeHtml(m.id)}">Save to Field Notes</button>
                <button type="button" class="btn-link" data-t-action="send-messenger" data-msg-id="${escapeHtml(m.id)}">Share to Messenger</button>
              </div>
            ` : ''}
          </article>
        `;
      })
      .join('');
    streamEl.scrollTop = streamEl.scrollHeight;

    streamEl.querySelectorAll('[data-t-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const action = btn.getAttribute('data-t-action');
        const msgId = btn.getAttribute('data-msg-id');
        const msg = messages.find((item) => item.id === msgId);
        if (!msg) return;

        if (action === 'copy') {
          try {
            await copyToClipboard(msg.content);
            toast('Result copied to clipboard');
          } catch {
            toast('Could not copy to clipboard');
          }
        } else if (action === 'save-note') {
          const activeProj = store.getActiveProject();
          if (!activeProj) {
            toast('Create or select a project first');
            return;
          }
          const firstLine = msg.content
            .replace(/[#*`]/g, '')
            .split('\n')
            .map((l) => l.trim())
            .find(Boolean) || 'Terminus Result';
          store.addNote({
            title: `Terminus: ${firstLine.slice(0, 56)}`,
            category: 'General',
            body: msg.content,
            crew: 'Terminus (Offline)'
          });
          toast(`Saved to Field Notes (${activeProj.jobNumber})`);
        } else if (action === 'send-messenger') {
          if (!(store.getState().channels || []).length) {
            toast('Create a Messenger channel first');
            return;
          }
          store.sendMessage({ text: `[Terminus] ${msg.content}` });
          toast('Shared result to active Messenger channel');
        }
      });
    });
  }

  function runQuery(promptText) {
    const text = String(promptText || '').trim();
    if (!text) return;
    const project = store.getActiveProject();
    store.appendHelperMessage({ role: 'user', content: text }, project?.id);
    const reply = runOfflineSurveyHelper(text, project);
    store.appendHelperMessage({ role: 'assistant', content: reply }, project?.id);
    if (inputEl) inputEl.value = '';
    renderMessages();
  }

  container.querySelector('#terminus-inv-run-btn')?.addEventListener('click', () => {
    const fromPt = invFromSelect?.value;
    const toPt = invToSelect?.value;
    if (!fromPt || !toPt) {
      toast('Select two survey points first');
      return;
    }
    runQuery(`inverse ${fromPt} to ${toPt}`);
  });

  container.querySelector('#terminus-copy-ctx-btn')?.addEventListener('click', async () => {
    const project = store.getActiveProject();
    try {
      await copyToClipboard(buildProjectContextSummary(project));
      toast(`Copied ${project ? project.jobNumber : 'project'} survey data`);
    } catch {
      toast('Clipboard access blocked');
    }
  });

  exportSelect?.addEventListener('change', () => {
    const fmt = exportSelect.value;
    exportSelect.value = '';
    if (!fmt) return;
    const project = store.getActiveProject();
    if (!project) {
      toast('No active project to export');
      return;
    }
    const base = safeSlug(`${project.jobNumber}-${project.name}`);
    if (fmt === 'csv') {
      downloadFile(`${base}-points.csv`, serializeCsvPoints(project.points || []), 'text/csv;charset=utf-8');
      toast('Downloaded Points (.CSV)');
    } else if (fmt === 'dxf') {
      downloadFile(`${base}.dxf`, serializeDxf(project), 'application/dxf');
      toast('Downloaded CAD (.DXF)');
    } else if (fmt === 'geojson') {
      downloadFile(`${base}.geojson`, JSON.stringify(serializeGeoJson(project), null, 2), 'application/geo+json');
      toast('Downloaded Parcel (.GeoJSON)');
    }
  });

  container.querySelector('#terminus-clear-btn')?.addEventListener('click', () => {
    const project = store.getActiveProject();
    store.clearHelperMessages(project?.id);
    toast('Cleared Terminus chat');
    renderMessages();
  });

  function setFullscreen(next) {
    isFullscreen = Boolean(next);
    shellEl.classList.toggle('is-fullscreen', isFullscreen);
    fullscreenBtn.textContent = isFullscreen ? 'Exit Expand' : 'Expand';
  }

  fullscreenBtn?.addEventListener('click', () => setFullscreen(!isFullscreen));

  container.querySelectorAll('[data-terminus-prompt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      runQuery(btn.getAttribute('data-terminus-prompt'));
    });
  });

  container.querySelector('#terminus-composer')?.addEventListener('submit', (e) => {
    e.preventDefault();
    runQuery(inputEl?.value);
  });

  inputEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      runQuery(inputEl.value);
    }
  });

  const onEsc = (e) => {
    if (e.key === 'Escape' && isFullscreen) setFullscreen(false);
  };
  window.addEventListener('keydown', onEsc);

  const unsubscribe = store.subscribe(() => {
    syncProjectBadges();
    syncPointSelects();
    renderMessages();
  });

  syncProjectBadges();
  syncPointSelects();
  renderMessages();

  return {
    onActivate() {
      syncProjectBadges();
      syncPointSelects();
      renderMessages();
    },
    destroy() {
      window.removeEventListener('keydown', onEsc);
      unsubscribe();
    }
  };
}
