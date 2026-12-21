import {
  escapeHtml,
  formatRelativeTime
} from '../geo.js';
import {
  OFFLINE_HELPER_QUICK_ACTIONS,
  renderMarkdownSafe,
  runOfflineSurveyHelper
} from '../surveyHelper.js';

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

/**
 * Mounts Terminus — the built-in surveying & CAD assistant for JSI FieldOps.
 */
export function mountTerminus(container, { store, toast }) {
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
            placeholder="Ask Terminus… (e.g. 'inverse 101 to 102', 'area', 'pt 104', 'help')"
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

  function renderMessages() {
    const project = store.getActiveProject();
    const messages = store.getHelperMessages(project?.id);

    if (messages.length === 0) {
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

    streamEl.innerHTML = messages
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

  container.querySelector('#terminus-clear-btn')?.addEventListener('click', () => {
    const project = store.getActiveProject();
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
