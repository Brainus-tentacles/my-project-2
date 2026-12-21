import {
  escapeHtml,
  formatNumber,
  formatRelativeTime
} from '../geo.js';
import {
  OFFLINE_HELPER_QUICK_ACTIONS,
  renderMarkdownSafe,
  runOfflineSurveyHelper
} from '../surveyHelper.js';
import {
  findClosestBenchmarks,
  formatBenchmarkMarkdownReport,
  formatDistanceLabel,
  getCurrentPosition,
  isBenchmarkQuery,
  parseLatLonQuery
} from '../benchmarks.js';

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

const TERMINUS_ICON_SRC = './assets/terminus-icon.jpg';

function renderBenchmarkCardsHtml(result, msgId) {
  const { origin, benchmarks = [], searchRadiusMi = 0, skippedMissingCount = 0 } = result || {};
  const originStr = origin
    ? `${origin.lat.toFixed(5)}°, ${origin.lon.toFixed(5)}°`
    : 'your location';

  if (benchmarks.length === 0) {
    return `
      <div class="bm-empty">
        <p>No published NOAA NGS benchmarks or survey markers found within <strong>${escapeHtml(formatNumber(searchRadiusMi, 1))} mi</strong> of ${escapeHtml(originStr)}.</p>
        <p class="bm-meta-note">Coverage includes the United States and US territories.</p>
        <form class="bm-manual-form" data-bm-manual-form>
          <input type="text" class="input bm-manual-input" placeholder="Try lat, lon (e.g. 28.2919, -81.4076)" aria-label="Latitude and longitude" />
          <button type="submit" class="btn btn-sm btn-primary">Search</button>
        </form>
      </div>
    `;
  }

  const cardsHtml = benchmarks
    .map((bm, idx) => {
      const statusLabel = bm.lastCond || (bm.conditionStatus === 'good' ? 'GOOD' : '');
      const badgeClass = `is-${bm.conditionStatus || 'unknown'}`;
      const canAddPoint = bm.spcNorthFt !== null && bm.spcEastFt !== null;
      return `
        <div class="bm-card ${idx === 0 ? 'is-closest' : ''}">
          <div class="bm-card-top">
            <div class="bm-title-wrap">
              <span class="bm-rank">${idx === 0 ? '#1 Closest' : `#${idx + 1}`}</span>
              <strong class="bm-name">${escapeHtml(bm.name)}</strong>
              ${bm.pid ? `<code class="ditfa-inline-code">PID ${escapeHtml(bm.pid)}</code>` : ''}
              ${bm.corsId ? `<code class="ditfa-inline-code">CORS ${escapeHtml(bm.corsId)}</code>` : ''}
            </div>
            ${statusLabel ? `<span class="bm-badge ${badgeClass}">${escapeHtml(statusLabel)}</span>` : ''}
          </div>

          <div class="bm-dist-row">
            <strong>${escapeHtml(formatDistanceLabel(bm))}</strong>
            <span class="bm-sep">&bull;</span>
            <span>${escapeHtml(bm.bearingText)}</span>
            ${bm.county || bm.state ? `<span class="bm-sep">&bull;</span><span class="bm-muted">${escapeHtml([bm.county, bm.state].filter(Boolean).join(', '))}</span>` : ''}
          </div>

          <div class="bm-grid">
            ${bm.orthoHtFt !== null ? `
              <div>
                <span class="bm-label">Elevation</span>
                <span class="bm-val">${escapeHtml(formatNumber(bm.orthoHtFt, 2))} ft (${escapeHtml(formatNumber(bm.orthoHtM, 3))} m)${bm.vertDatum ? ` ${escapeHtml(bm.vertDatum)}` : ''}</span>
              </div>
            ` : ''}
            ${bm.orderSummary ? `
              <div>
                <span class="bm-label">Order</span>
                <span class="bm-val">${escapeHtml(bm.orderSummary)}</span>
              </div>
            ` : ''}
            ${bm.marker || bm.setting ? `
              <div>
                <span class="bm-label">Monument</span>
                <span class="bm-val">${escapeHtml([bm.marker, bm.setting].filter(Boolean).join(' — '))}</span>
              </div>
            ` : ''}
            ${bm.stamping ? `
              <div>
                <span class="bm-label">Stamping</span>
                <span class="bm-val">${escapeHtml(bm.stamping)}</span>
              </div>
            ` : ''}
            ${bm.lastRecv ? `
              <div>
                <span class="bm-label">Last Recovered</span>
                <span class="bm-val">${escapeHtml(bm.lastRecv)}</span>
              </div>
            ` : ''}
            ${canAddPoint ? `
              <div>
                <span class="bm-label">State Plane (${escapeHtml(bm.spcZone || 'SPC')})</span>
                <span class="bm-val">N ${escapeHtml(formatNumber(bm.spcNorthFt, 2))} ft, E ${escapeHtml(formatNumber(bm.spcEastFt, 2))} ft</span>
              </div>
            ` : ''}
          </div>

          <div class="bm-card-actions">
            ${bm.datasheetUrl ? `<a class="btn btn-sm btn-secondary" href="${escapeHtml(bm.datasheetUrl)}" target="_blank" rel="noopener noreferrer">Datasheet &nearr;</a>` : ''}
            ${bm.mapsUrl ? `<a class="btn btn-sm btn-secondary" href="${escapeHtml(bm.mapsUrl)}" target="_blank" rel="noopener noreferrer">Directions &nearr;</a>` : ''}
            ${canAddPoint ? `<button type="button" class="btn btn-sm btn-primary" data-bm-add-pt data-msg-id="${escapeHtml(msgId)}" data-bm-idx="${idx}">+ Add Control Pt</button>` : ''}
          </div>
        </div>
      `;
    })
    .join('');

  return `
    <div class="bm-results">
      <div class="bm-summary-bar">
        <span>Nearest to <strong>${escapeHtml(originStr)}</strong> &bull; NOAA NGS (${escapeHtml(formatNumber(searchRadiusMi, 1))} mi search)</span>
        ${skippedMissingCount > 0 ? `<button type="button" class="btn-link" data-bm-show-missing data-lat="${origin?.lat ?? ''}" data-lon="${origin?.lon ?? ''}">Show ${skippedMissingCount} closer missing</button>` : ''}
      </div>
      ${cardsHtml}
    </div>
  `;
}

function renderBenchmarkFallbackHtml(message) {
  return `
    <div class="bm-fallback">
      <p>${escapeHtml(message)}</p>
      <form class="bm-manual-form" data-bm-manual-form>
        <input type="text" class="input bm-manual-input" placeholder="Lat, Lon (e.g. 28.2919, -81.4076)" aria-label="Latitude and longitude" />
        <button type="submit" class="btn btn-sm btn-primary">Find</button>
        <button type="button" class="btn btn-sm btn-secondary" data-bm-retry-gps>Retry GPS</button>
      </form>
    </div>
  `;
}

/**
 * Mounts Terminus — the built-in surveying & CAD assistant for JSI FieldOps.
 */
export function mountTerminus(container, { store, toast }) {
  let pendingStatus = '';

  container.innerHTML = `
    <div class="ditfa-shell" id="terminus-shell">
      <div class="ditfa-topbar">
        <div class="ditfa-status-left">
          <div class="terminus-brand">
            <img class="terminus-header-icon" src="${TERMINUS_ICON_SRC}" alt="Terminus" width="32" height="32" />
            <span class="terminus-brand-name">Terminus</span>
          </div>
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

          <button type="button" class="btn btn-sm btn-secondary" id="terminus-clear-btn">
            Clear Chat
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
            placeholder="Ask Terminus… (e.g. 'closest benchmark', 'inverse 101 to 102', 'area', 'help')"
          ></textarea>
          <div class="ditfa-composer-actions">
            <button type="submit" class="btn btn-primary">Send</button>
          </div>
        </form>
      </section>
    </div>
  `;

  const projTag = container.querySelector('#terminus-proj-tag');
  const invFromSelect = container.querySelector('#terminus-inv-from');
  const invToSelect = container.querySelector('#terminus-inv-to');
  const streamEl = container.querySelector('#terminus-stream');
  const inputEl = container.querySelector('#terminus-input');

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

  function renderMessageBody(msg) {
    if (msg.role === 'user') {
      return `<p>${escapeHtml(msg.content).replace(/\n/g, '<br>')}</p>`;
    }
    if (msg.meta?.type === 'benchmarks' && msg.meta.result) {
      return renderBenchmarkCardsHtml(msg.meta.result, msg.id);
    }
    if (msg.meta?.type === 'benchmark-error') {
      return renderBenchmarkFallbackHtml(msg.content);
    }
    return renderMarkdownSafe(msg.content);
  }

  function renderMessages() {
    const project = store.getActiveProject();
    const messages = store.getHelperMessages(project?.id);

    if (messages.length === 0 && !pendingStatus) {
      streamEl.innerHTML = `
        <div class="ditfa-chat-empty terminus-empty">
          <img class="terminus-empty-icon" src="${TERMINUS_ICON_SRC}" alt="Terminus" />
          <p class="terminus-empty-sub">
            Pick a help function above or ask a question about
            <strong>${escapeHtml(project ? `${project.jobNumber} • ${project.name}` : 'your active project')}</strong>.
          </p>
        </div>
      `;
      return;
    }

    const messagesHtml = messages
      .map((m) => {
        const isUser = m.role === 'user';
        return `
          <article class="ditfa-msg ${isUser ? 'is-user' : 'is-assistant'}" data-msg-id="${escapeHtml(m.id)}">
            <div class="ditfa-msg-head">
              ${isUser
                ? '<strong>You</strong>'
                : `<span class="terminus-msg-author"><img class="terminus-msg-icon" src="${TERMINUS_ICON_SRC}" alt="" /><strong>Terminus</strong></span>`
              }
              <span class="ditfa-msg-meta">${escapeHtml(formatRelativeTime(m.createdAt))}</span>
            </div>
            <div class="ditfa-msg-body">${renderMessageBody(m)}</div>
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

    const pendingHtml = pendingStatus
      ? `
        <article class="ditfa-msg is-assistant bm-loading-msg">
          <div class="ditfa-msg-head">
            <span class="terminus-msg-author"><img class="terminus-msg-icon" src="${TERMINUS_ICON_SRC}" alt="" /><strong>Terminus</strong></span>
          </div>
          <div class="ditfa-msg-body bm-loading-body">
            <span class="bm-spinner" aria-hidden="true"></span>
            <span>${escapeHtml(pendingStatus)}</span>
          </div>
        </article>
      `
      : '';

    streamEl.innerHTML = messagesHtml + pendingHtml;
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
            category: msg.meta?.type === 'benchmarks' ? 'Control' : 'General',
            body: msg.content,
            crew: 'Terminus'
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

    streamEl.querySelectorAll('[data-bm-add-pt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const activeProj = store.getActiveProject();
        if (!activeProj) {
          toast('Create or select a project first');
          return;
        }
        const msgId = btn.getAttribute('data-msg-id');
        const idx = Number(btn.getAttribute('data-bm-idx'));
        const msg = messages.find((item) => item.id === msgId);
        const bm = msg?.meta?.result?.benchmarks?.[idx];
        if (!bm || bm.spcNorthFt === null || bm.spcEastFt === null) return;
        const added = store.addPoint({
          northing: Number(bm.spcNorthFt.toFixed(3)),
          easting: Number(bm.spcEastFt.toFixed(3)),
          elevation: bm.orthoHtFt !== null ? Number(bm.orthoHtFt.toFixed(3)) : 0,
          code: `BM ${bm.pid ? `${bm.pid} ` : ''}${bm.name}`.trim(),
          layer: 'Control'
        }, activeProj.id);
        if (added) {
          toast(`Added Pt ${added.number} (${bm.pid || bm.name}) to Control`);
        }
      });
    });

    streamEl.querySelectorAll('[data-bm-show-missing]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lat = Number(btn.getAttribute('data-lat'));
        const lon = Number(btn.getAttribute('data-lon'));
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          runBenchmarkLookup({
            promptText: `Closest benchmarks (including missing) near ${lat.toFixed(5)}, ${lon.toFixed(5)}`,
            coords: { lat, lon },
            includeMissing: true
          });
        }
      });
    });

    streamEl.querySelectorAll('[data-bm-retry-gps]').forEach((btn) => {
      btn.addEventListener('click', () => {
        runBenchmarkLookup({
          promptText: 'Find the closest benchmark or survey marker to my location'
        });
      });
    });

    streamEl.querySelectorAll('[data-bm-manual-form]').forEach((form) => {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const raw = form.querySelector('.bm-manual-input')?.value || '';
        const coords = parseLatLonQuery(raw);
        if (!coords) {
          toast('Enter valid decimal lat, lon (e.g. 28.2919, -81.4076)');
          return;
        }
        runBenchmarkLookup({
          promptText: `Closest benchmark to ${coords.lat.toFixed(5)}, ${coords.lon.toFixed(5)}`,
          coords
        });
      });
    });
  }

  async function runBenchmarkLookup({ promptText, coords = null, includeMissing = false }) {
    if (pendingStatus) return;
    const project = store.getActiveProject();
    store.appendHelperMessage({ role: 'user', content: promptText }, project?.id);

    try {
      let target = coords;
      if (!target) {
        pendingStatus = 'Getting your GPS location…';
        renderMessages();
        target = await getCurrentPosition();
      }
      pendingStatus = 'Searching published NOAA NGS benchmarks…';
      renderMessages();
      const result = await findClosestBenchmarks({
        lat: target.lat,
        lon: target.lon,
        includeMissing,
        limit: 5
      });
      pendingStatus = '';
      store.appendHelperMessage({
        role: 'assistant',
        content: formatBenchmarkMarkdownReport(result),
        meta: { type: 'benchmarks', result }
      }, project?.id);
    } catch (err) {
      pendingStatus = '';
      const message = err?.message || 'Unable to look up nearby benchmarks right now.';
      store.appendHelperMessage({
        role: 'assistant',
        content: message,
        meta: { type: 'benchmark-error' }
      }, project?.id);
    }
    renderMessages();
  }

  function runQuery(promptText) {
    const text = String(promptText || '').trim();
    if (!text) return;
    if (inputEl) inputEl.value = '';

    if (isBenchmarkQuery(text)) {
      const coords = parseLatLonQuery(text);
      const includeMissing = /\b(missing|destroyed|not\s+found|all)\b/i.test(text);
      runBenchmarkLookup({ promptText: text, coords, includeMissing });
      return;
    }

    const project = store.getActiveProject();
    store.appendHelperMessage({ role: 'user', content: text }, project?.id);
    const reply = runOfflineSurveyHelper(text, project);
    store.appendHelperMessage({ role: 'assistant', content: reply }, project?.id);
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

  container.querySelector('#terminus-clear-btn')?.addEventListener('click', () => {
    const project = store.getActiveProject();
    pendingStatus = '';
    store.clearHelperMessages(project?.id);
    toast('Cleared Terminus chat');
    renderMessages();
  });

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
      unsubscribe();
    }
  };
}
