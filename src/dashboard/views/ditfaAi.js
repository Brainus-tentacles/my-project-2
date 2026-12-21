import {
  escapeHtml,
  formatRelativeTime,
  serializeCsvPoints,
  serializeDxf,
  serializeGeoJson
} from '../geo.js';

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
import {
  DITFA_CHAT_URL,
  DITFA_HOME_URL,
  DITFA_PLATFORM_URL,
  DITFA_GATEWAY_BASE,
  DITFA_WORKSPACE_PRESETS,
  DITFA_SURVEY_PROMPTS,
  SURVEY_SYSTEM_PROMPT,
  normalizeGatewayUrl,
  normalizeWorkspaceUrl,
  buildProjectContextSummary,
  fetchDitfaModels,
  streamDitfaChat,
  renderMarkdownSafe
} from '../ditfa.js';
import {
  OFFLINE_HELPER_QUICK_ACTIONS,
  runOfflineSurveyHelper
} from '../surveyHelper.js';

function isElectronWebviewSupported() {
  return Boolean(typeof window !== 'undefined' && window.jsiPlatform && window.jsiPlatform.supportsWebview);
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
 * Mounts the persistent Ditfa AI view once into its dedicated workspace host so
 * switching between JSI FieldOps modules never reloads the active Ditfa session.
 */
export function mountDitfaAi(container, { store, toast }) {
  const useWebview = isElectronWebviewSupported();
  let isFullscreen = false;
  let showApiSettings = false;
  let showContextPreview = false;
  let modelsLoading = false;
  let modelsError = '';
  let models = [];
  let isStreaming = false;
  let streamDraftText = '';
  let streamAbortController = null;
  let frameMountedUrl = '';
  let frameLoading = true;

  const initialCfg = store.getDitfaConfig();
  const initialUrl = normalizeWorkspaceUrl(initialCfg.workspaceUrl);
  const visiblePresets = DITFA_WORKSPACE_PRESETS.filter(
    (preset) => !preset.desktopOnly || useWebview
  );

  container.innerHTML = `
    <div class="ditfa-shell" id="ditfa-shell">
      <div class="ditfa-topbar">
        <div class="ditfa-mode-tabs" role="tablist" aria-label="Assistant modes">
          <button type="button" class="ditfa-tab" data-ditfa-mode="helper" role="tab">
            <span class="ditfa-tab-dot"></span>
            Offline Survey Helper
          </button>
          <button type="button" class="ditfa-tab" data-ditfa-mode="workspace" role="tab">
            Ditfa Workspace
          </button>
          <button type="button" class="ditfa-tab" data-ditfa-mode="assistant" role="tab">
            Ditfa AI Chat (API)
          </button>
        </div>

        <div class="ditfa-toolbar-actions" id="ditfa-helper-actions" hidden>
          <button type="button" class="btn btn-sm btn-secondary" id="ditfa-helper-copy-ctx-btn">
            Copy Project Data
          </button>
          <button type="button" class="btn btn-sm btn-secondary" id="ditfa-helper-clear-btn">
            Clear Chat
          </button>
        </div>

        <div class="ditfa-toolbar-actions" id="ditfa-ws-actions">
          <div class="ditfa-preset-group" role="group" aria-label="Ditfa workspace view">
            ${visiblePresets.map(
              (preset) => `
              <button type="button" class="btn btn-sm btn-secondary ditfa-preset-btn" data-ditfa-url="${escapeHtml(preset.url)}">
                ${escapeHtml(preset.label)}
              </button>
            `
            ).join('')}
          </div>

          ${useWebview ? `
            <div class="ditfa-nav-btns">
              <button type="button" class="btn btn-sm btn-secondary" id="ditfa-wv-back" title="Back">&larr;</button>
              <button type="button" class="btn btn-sm btn-secondary" id="ditfa-wv-fwd" title="Forward">&rarr;</button>
            </div>
          ` : ''}

          <button type="button" class="btn btn-sm btn-secondary" id="ditfa-reload-btn" title="Reload Ditfa">Reload</button>
          <button type="button" class="btn btn-sm btn-secondary" id="ditfa-copy-ctx-btn" title="Copy active project coordinates, bearings, area & notes to paste into Ditfa">
            Copy Project Data
          </button>

          <div class="ditfa-export-wrap">
            <select class="input ditfa-export-select" id="ditfa-export-select" aria-label="Export active project for Ditfa CAD">
              <option value="">Export for Ditfa CAD…</option>
              <option value="csv">Download Points (.CSV)</option>
              <option value="dxf">Download CAD (.DXF)</option>
              <option value="geojson">Download Parcel (.GeoJSON)</option>
            </select>
          </div>

          <button type="button" class="btn btn-sm btn-primary" id="ditfa-fullscreen-btn" title="Expand Ditfa across app window">
            Expand
          </button>
        </div>

        <div class="ditfa-toolbar-actions" id="ditfa-api-actions" hidden>
          <button type="button" class="btn btn-sm btn-secondary" id="ditfa-toggle-settings-btn">
            API Settings
          </button>
          <button type="button" class="btn btn-sm btn-secondary" id="ditfa-preview-ctx-btn">
            Project Context
          </button>
          <button type="button" class="btn btn-sm btn-secondary" id="ditfa-clear-chat-btn">
            Clear Chat
          </button>
        </div>
      </div>

      <!-- Mode 0: 100% Offline Survey Helper (No Login / No API Key) -->
      <section class="ditfa-assistant-pane" id="ditfa-helper-pane" hidden>
        <div class="ditfa-api-bar">
          <div class="ditfa-api-bar-left">
            <span class="ditfa-live-pill">OFFLINE • NO LOGIN</span>
            <span class="ditfa-proj-tag" id="ditfa-helper-proj-tag"></span>
          </div>
          <div class="ditfa-api-bar-right ditfa-inverse-bar">
            <label class="ditfa-inline-field">
              <span>Inverse</span>
              <select class="input ditfa-inv-select" id="ditfa-inv-from" aria-label="From point"></select>
            </label>
            <span class="muted-small">→</span>
            <select class="input ditfa-inv-select" id="ditfa-inv-to" aria-label="To point"></select>
            <button type="button" class="btn btn-sm btn-primary" id="ditfa-inv-run-btn">Compute</button>
          </div>
        </div>

        <div class="ditfa-prompts-row" id="ditfa-helper-chips">
          ${OFFLINE_HELPER_QUICK_ACTIONS.map(
            (a) => `
            <button type="button" class="ditfa-prompt-chip" data-helper-prompt="${escapeHtml(a.prompt)}">
              ${escapeHtml(a.label)}
            </button>
          `
          ).join('')}
        </div>

        <div class="ditfa-chat-stream" id="ditfa-helper-stream" aria-live="polite"></div>

        <form class="ditfa-composer" id="ditfa-helper-composer">
          <textarea
            class="input ditfa-composer-input"
            id="ditfa-helper-input"
            rows="2"
            placeholder="Ask offline: e.g. 'inverse 101 to 102', 'metes and bounds', 'traverse qa', 'area', 'setbacks front 25 side 10 rear 20', 'convert 250 ft to m', 'pt 104', 'help'…"
          ></textarea>
          <div class="ditfa-composer-actions">
            <button type="submit" class="btn btn-primary">Run</button>
          </div>
        </form>
      </section>

      <!-- Mode 1: Live Embedded Ditfa AI Workspace (stays mounted to preserve session) -->
      <section class="ditfa-workspace-pane" id="ditfa-workspace-pane">
        <div class="ditfa-status-strip" id="ditfa-status-strip">
          <div class="ditfa-status-left">
            <span class="ditfa-live-pill" id="ditfa-live-pill">IN-APP</span>
            <form class="ditfa-url-form" id="ditfa-url-form">
              <input
                type="url"
                class="input mono ditfa-url-input"
                id="ditfa-url-input"
                value="${escapeHtml(initialUrl)}"
                aria-label="Ditfa AI workspace URL"
                placeholder="https://chat.ditfa.com/"
              />
              <button type="submit" class="btn btn-sm btn-secondary ditfa-url-go">Go</button>
            </form>
            <span class="ditfa-proj-tag" id="ditfa-ws-proj-tag"></span>
          </div>
          <div class="ditfa-status-right">
            <span class="ditfa-hint-text">Tip: Use <strong>Copy Project Data</strong> or <strong>Export for Ditfa CAD</strong> to bring your active JSI survey straight into Ditfa.</span>
          </div>
        </div>

        <div class="ditfa-offline-banner" id="ditfa-offline-banner" hidden>
          <strong>Offline detected:</strong> Ditfa AI requires an internet connection. Your JSI FieldOps notes, points, viewer, and sketches remain fully available offline — Ditfa will reconnect automatically when you are back online.
        </div>

        <div class="ditfa-frame-wrap" id="ditfa-frame-wrap">
          <div class="ditfa-loading-overlay" id="ditfa-loading-overlay">
            <div class="ditfa-spinner" aria-hidden="true"></div>
            <div>
              <strong>Loading Ditfa AI inside JSI FieldOps…</strong>
              <p class="muted-small">Signing in or using CAD &amp; Studio happens right inside the app.</p>
            </div>
          </div>
        </div>
      </section>

      <!-- Mode 2: Native Survey AI Chat powered by Ditfa Gateway API -->
      <section class="ditfa-assistant-pane" id="ditfa-assistant-pane" hidden>
        <div class="ditfa-api-bar">
          <div class="ditfa-api-bar-left">
            <label class="ditfa-inline-field">
              <span>Model</span>
              <select class="input ditfa-model-select" id="ditfa-model-select" aria-label="Ditfa AI Model"></select>
            </label>
            <label class="ditfa-check-pill">
              <input type="checkbox" id="ditfa-free-only" />
              <span>Free only</span>
            </label>
            <label class="ditfa-check-pill" title="Show every model returned by Ditfa Gateway (including audio, vision, and batch endpoints)">
              <input type="checkbox" id="ditfa-all-models" />
              <span>All models</span>
            </label>
            <button type="button" class="btn btn-sm btn-secondary" id="ditfa-refresh-models-btn" title="Refresh Ditfa model list">
              Refresh
            </button>
          </div>
          <div class="ditfa-api-bar-right">
            <label class="ditfa-inline-field">
              <span>Mode</span>
              <select class="input ditfa-prompt-mode-select" id="ditfa-prompt-mode-select" aria-label="Ditfa system prompt mode">
                <option value="none">Unrestricted (No preset)</option>
                <option value="survey">Survey Assistant</option>
                <option value="custom">Custom Prompt</option>
              </select>
            </label>
            <label class="ditfa-check-pill ditfa-ctx-pill">
              <input type="checkbox" id="ditfa-include-ctx" checked />
              <span id="ditfa-ctx-pill-label">Include Active Project</span>
            </label>
            <button type="button" class="ditfa-key-badge" id="ditfa-key-status-btn"></button>
          </div>
        </div>

        <div class="ditfa-settings-drawer" id="ditfa-settings-drawer" hidden>
          <form class="ditfa-settings-form" id="ditfa-settings-form">
            <div class="ditfa-settings-grid">
              <label class="field">
                <span>Ditfa Platform API Key (<code>sk-dp-...</code>)</span>
                <div class="ditfa-key-input-row">
                  <input type="password" class="input mono" id="ditfa-api-key-input" placeholder="sk-dp-..." autocomplete="off" />
                  <button type="button" class="btn btn-sm btn-secondary" id="ditfa-toggle-key-vis">Show</button>
                </div>
              </label>
              <label class="field">
                <span>Ditfa Gateway Base URL</span>
                <input type="url" class="input mono" id="ditfa-gateway-input" placeholder="${escapeHtml(DITFA_GATEWAY_BASE)}" />
              </label>
              <label class="field">
                <span>Temperature (blank = model default)</span>
                <input type="number" step="0.05" min="0" max="2" class="input mono" id="ditfa-temp-input" placeholder="Model default" />
              </label>
              <label class="field">
                <span>Max Output Tokens (blank = unlimited)</span>
                <input type="number" step="1" min="1" class="input mono" id="ditfa-max-tokens-input" placeholder="Unlimited" />
              </label>
              <label class="field">
                <span>History Messages (0 = unlimited)</span>
                <input type="number" step="1" min="0" class="input mono" id="ditfa-history-limit-input" placeholder="0 (unlimited)" />
              </label>
            </div>
            <label class="field ditfa-custom-prompt-field" id="ditfa-custom-prompt-wrap" hidden>
              <span>Custom System Prompt</span>
              <textarea class="input" id="ditfa-custom-prompt-input" rows="3" placeholder="Optional custom instructions for Ditfa AI…"></textarea>
            </label>
            <div class="ditfa-settings-footer">
              <p class="muted-small">
                All app-side limits (model filter, history cap, token cap, preset prompt) are configurable or unrestricted.
                Keys are stored locally on this device only (excluded from project exports). Get an API key at
                <a href="${escapeHtml(DITFA_PLATFORM_URL)}" target="_blank" rel="noopener noreferrer">platform.ditfa.com</a>,
                or switch to <strong>Ditfa Workspace</strong> to use your Ditfa account directly.
              </p>
              <div class="ditfa-settings-btns">
                <button type="button" class="btn btn-sm btn-secondary" id="ditfa-clear-key-btn">Remove Key</button>
                <button type="submit" class="btn btn-sm btn-primary">Save Settings</button>
              </div>
            </div>
          </form>
        </div>

        <div class="ditfa-context-drawer" id="ditfa-context-drawer" hidden>
          <div class="ditfa-context-head">
            <strong>Active Survey Project Context Sent to Ditfa AI</strong>
            <div class="ditfa-context-head-actions">
              <button type="button" class="btn btn-sm btn-secondary" id="ditfa-copy-preview-btn">Copy</button>
              <button type="button" class="btn btn-sm btn-secondary" id="ditfa-close-preview-btn">Close</button>
            </div>
          </div>
          <pre class="ditfa-context-pre mono" id="ditfa-context-pre"></pre>
        </div>

        <div class="ditfa-prompts-row" id="ditfa-prompts-row">
          ${DITFA_SURVEY_PROMPTS.map(
            (p) => `
            <button type="button" class="ditfa-prompt-chip" data-prompt-id="${escapeHtml(p.id)}">
              ${escapeHtml(p.label)}
            </button>
          `
          ).join('')}
        </div>

        <div class="ditfa-chat-stream" id="ditfa-chat-stream" aria-live="polite"></div>

        <form class="ditfa-composer" id="ditfa-composer">
          <textarea
            class="input ditfa-composer-input"
            id="ditfa-composer-input"
            rows="2"
            placeholder="Ask Ditfa AI anything — general tasks, coding, writing, bearings, metes &amp; bounds, setbacks, Civil 3D, or field notes… (Enter to send, Shift+Enter for new line)"
          ></textarea>
          <div class="ditfa-composer-actions">
            <button type="button" class="btn btn-danger" id="ditfa-stop-btn" hidden>Stop</button>
            <button type="submit" class="btn btn-primary" id="ditfa-send-btn">Send</button>
          </div>
        </form>
      </section>
    </div>
  `;

  const shellEl = container.querySelector('#ditfa-shell');
  const helperPane = container.querySelector('#ditfa-helper-pane');
  const wsPane = container.querySelector('#ditfa-workspace-pane');
  const apiPane = container.querySelector('#ditfa-assistant-pane');
  const helperActions = container.querySelector('#ditfa-helper-actions');
  const wsActions = container.querySelector('#ditfa-ws-actions');
  const apiActions = container.querySelector('#ditfa-api-actions');
  const helperProjTag = container.querySelector('#ditfa-helper-proj-tag');
  const invFromSelect = container.querySelector('#ditfa-inv-from');
  const invToSelect = container.querySelector('#ditfa-inv-to');
  const helperStream = container.querySelector('#ditfa-helper-stream');
  const helperInput = container.querySelector('#ditfa-helper-input');
  const frameWrap = container.querySelector('#ditfa-frame-wrap');
  const loadingOverlay = container.querySelector('#ditfa-loading-overlay');
  const offlineBanner = container.querySelector('#ditfa-offline-banner');
  const urlForm = container.querySelector('#ditfa-url-form');
  const urlInput = container.querySelector('#ditfa-url-input');
  const wsProjTag = container.querySelector('#ditfa-ws-proj-tag');
  const fullscreenBtn = container.querySelector('#ditfa-fullscreen-btn');
  const exportSelect = container.querySelector('#ditfa-export-select');

  const modelSelect = container.querySelector('#ditfa-model-select');
  const freeOnlyCheckbox = container.querySelector('#ditfa-free-only');
  const allModelsCheckbox = container.querySelector('#ditfa-all-models');
  const promptModeSelect = container.querySelector('#ditfa-prompt-mode-select');
  const includeCtxCheckbox = container.querySelector('#ditfa-include-ctx');
  const ctxPillLabel = container.querySelector('#ditfa-ctx-pill-label');
  const keyStatusBtn = container.querySelector('#ditfa-key-status-btn');
  const settingsDrawer = container.querySelector('#ditfa-settings-drawer');
  const apiKeyInput = container.querySelector('#ditfa-api-key-input');
  const gatewayInput = container.querySelector('#ditfa-gateway-input');
  const tempInput = container.querySelector('#ditfa-temp-input');
  const maxTokensInput = container.querySelector('#ditfa-max-tokens-input');
  const historyLimitInput = container.querySelector('#ditfa-history-limit-input');
  const customPromptWrap = container.querySelector('#ditfa-custom-prompt-wrap');
  const customPromptInput = container.querySelector('#ditfa-custom-prompt-input');
  const contextDrawer = container.querySelector('#ditfa-context-drawer');
  const contextPre = container.querySelector('#ditfa-context-pre');
  const chatStream = container.querySelector('#ditfa-chat-stream');
  const composerInput = container.querySelector('#ditfa-composer-input');
  const sendBtn = container.querySelector('#ditfa-send-btn');
  const stopBtn = container.querySelector('#ditfa-stop-btn');

  let embedEl = null;

  function updateOnlineBanner() {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    offlineBanner.hidden = !offline;
  }

  function mountOrNavigateEmbed(targetUrl, forceReload = false) {
    const safeUrl = normalizeWorkspaceUrl(targetUrl);
    if (urlInput && document.activeElement !== urlInput) {
      urlInput.value = safeUrl;
    }

    container.querySelectorAll('.ditfa-preset-btn').forEach((btn) => {
      const btnUrl = btn.getAttribute('data-ditfa-url');
      btn.classList.toggle('is-active', safeUrl.startsWith(btnUrl.replace(/\/$/, '')));
    });

    if (!embedEl) {
      frameLoading = true;
      loadingOverlay.hidden = false;

      if (useWebview) {
        embedEl = document.createElement('webview');
        embedEl.className = 'ditfa-embed-frame';
        embedEl.setAttribute('src', safeUrl);
        embedEl.setAttribute('partition', 'persist:ditfa');
        embedEl.setAttribute('allowpopups', '');
        embedEl.addEventListener('did-start-loading', () => {
          frameLoading = true;
          loadingOverlay.hidden = false;
        });
        embedEl.addEventListener('did-stop-loading', () => {
          frameLoading = false;
          loadingOverlay.hidden = true;
          try {
            const cur = embedEl.getURL();
            if (cur && urlInput && document.activeElement !== urlInput) {
              urlInput.value = cur;
            }
          } catch {
            // ignore
          }
        });
        embedEl.addEventListener('did-fail-load', () => {
          frameLoading = false;
          loadingOverlay.hidden = true;
        });
      } else {
        embedEl = document.createElement('iframe');
        embedEl.className = 'ditfa-embed-frame';
        embedEl.setAttribute('title', 'Ditfa AI In-App Workspace');
        embedEl.setAttribute('src', safeUrl);
        embedEl.setAttribute(
          'allow',
          'clipboard-read; clipboard-write; camera; microphone; fullscreen; geolocation; autoplay; display-capture'
        );
        embedEl.setAttribute('referrerpolicy', 'no-referrer-when-downgrade');
        embedEl.addEventListener('load', () => {
          frameLoading = false;
          loadingOverlay.hidden = true;
        });
        // Fallback timeout so spinner never stays stuck if cross-origin events delay
        setTimeout(() => {
          if (frameLoading) {
            frameLoading = false;
            loadingOverlay.hidden = true;
          }
        }, 7000);
      }

      frameWrap.appendChild(embedEl);
      frameMountedUrl = safeUrl;
      return;
    }

    if (forceReload) {
      frameLoading = true;
      loadingOverlay.hidden = false;
      if (useWebview && typeof embedEl.reload === 'function') {
        embedEl.reload();
      } else {
        embedEl.setAttribute('src', safeUrl);
      }
      setTimeout(() => {
        frameLoading = false;
        loadingOverlay.hidden = true;
      }, 6000);
      return;
    }

    if (frameMountedUrl !== safeUrl) {
      frameLoading = true;
      loadingOverlay.hidden = false;
      if (useWebview && typeof embedEl.loadURL === 'function') {
        embedEl.loadURL(safeUrl);
      } else {
        embedEl.setAttribute('src', safeUrl);
      }
      frameMountedUrl = safeUrl;
      setTimeout(() => {
        frameLoading = false;
        loadingOverlay.hidden = true;
      }, 6000);
    }
  }

  function syncModeUI() {
    const cfg = store.getDitfaConfig();
    const activeMode =
      cfg.mode === 'workspace' || cfg.mode === 'assistant' ? cfg.mode : 'helper';

    container.querySelectorAll('[data-ditfa-mode]').forEach((btn) => {
      const active = btn.getAttribute('data-ditfa-mode') === activeMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    helperPane.hidden = activeMode !== 'helper';
    wsPane.hidden = activeMode !== 'workspace';
    apiPane.hidden = activeMode !== 'assistant';
    helperActions.hidden = activeMode !== 'helper';
    wsActions.hidden = activeMode !== 'workspace';
    apiActions.hidden = activeMode !== 'assistant';

    if (activeMode === 'workspace') {
      mountOrNavigateEmbed(cfg.workspaceUrl || DITFA_CHAT_URL);
    } else if (activeMode === 'assistant') {
      if (models.length === 0 && !modelsLoading) {
        loadModels();
      }
      renderAssistantChrome();
      renderChatMessages();
    } else {
      syncHelperPointSelects();
      renderHelperMessages();
    }
  }

  function syncHelperPointSelects() {
    if (!invFromSelect || !invToSelect) return;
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
    if (pts.some((p) => String(p.number) === prevFrom)) {
      invFromSelect.value = prevFrom;
    } else {
      invFromSelect.value = String(pts[0].number);
    }
    if (pts.some((p) => String(p.number) === prevTo)) {
      invToSelect.value = prevTo;
    } else {
      invToSelect.value = String((pts[1] || pts[0]).number);
    }
  }

  function renderHelperMessages() {
    if (!helperStream) return;
    const project = store.getActiveProject();
    const messages = store.getHelperMessages(project?.id);

    if (messages.length === 0) {
      helperStream.innerHTML = `
        <div class="ditfa-chat-empty">
          <h3>Offline Survey Helper</h3>
          <p>
            <strong>Ready right now — no sign-in, no account, no API key, and works 100% offline.</strong>
            Computes exact bearings, distances, inverses, traverse closure QA, metes-and-bounds drafts,
            parcel area, setbacks, elevation checks, and unit conversions straight from
            <strong>${escapeHtml(project ? `${project.jobNumber} • ${project.name}` : 'your active project')}</strong>.
          </p>
          <div class="ditfa-empty-callout">
            <strong>Quick Tips:</strong>
            <ul>
              <li>Tap any chip above (like <strong>Metes &amp; Bounds</strong> or <strong>Traverse &amp; Closure QA</strong>) for an instant report.</li>
              <li>Use the <strong>Inverse</strong> picker in the bar above, or type <code>inverse 101 to 102</code>.</li>
              <li>Save any result straight to <strong>Field Notes</strong> or share it to crew <strong>Messenger</strong>.</li>
            </ul>
          </div>
        </div>
      `;
      return;
    }

    helperStream.innerHTML = messages
      .map((m) => {
        const isUser = m.role === 'user';
        return `
          <article class="ditfa-msg ${isUser ? 'is-user' : 'is-assistant'}" data-helper-id="${escapeHtml(m.id)}">
            <div class="ditfa-msg-head">
              <strong>${isUser ? 'You' : 'Offline Survey Helper'}</strong>
              <span class="ditfa-msg-meta">${escapeHtml(formatRelativeTime(m.createdAt))}</span>
            </div>
            <div class="ditfa-msg-body">${isUser ? `<p>${escapeHtml(m.content).replace(/\n/g, '<br>')}</p>` : renderMarkdownSafe(m.content)}</div>
            ${!isUser ? `
              <div class="ditfa-msg-actions">
                <button type="button" class="btn-link" data-helper-action="copy" data-helper-id="${escapeHtml(m.id)}">Copy</button>
                <button type="button" class="btn-link" data-helper-action="save-note" data-helper-id="${escapeHtml(m.id)}">Save to Field Notes</button>
                <button type="button" class="btn-link" data-helper-action="send-messenger" data-helper-id="${escapeHtml(m.id)}">Share to Messenger</button>
              </div>
            ` : ''}
          </article>
        `;
      })
      .join('');
    helperStream.scrollTop = helperStream.scrollHeight;

    helperStream.querySelectorAll('[data-helper-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const action = btn.getAttribute('data-helper-action');
        const msgId = btn.getAttribute('data-helper-id');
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
          if (!activeProj) return;
          const firstLine = msg.content
            .replace(/[#*`]/g, '')
            .split('\n')
            .map((l) => l.trim())
            .find(Boolean) || 'Survey Helper Result';
          store.addNote({
            title: firstLine.slice(0, 60),
            category: 'General',
            body: msg.content,
            crew: 'Offline Survey Helper'
          });
          toast(`Saved to Field Notes (${activeProj.jobNumber})`);
        } else if (action === 'send-messenger') {
          store.sendMessage({ text: `[Survey Helper] ${msg.content}` });
          toast('Shared result to active Messenger channel');
        }
      });
    });
  }

  function runHelperQuery(promptText) {
    const text = String(promptText || '').trim();
    if (!text) return;
    const project = store.getActiveProject();
    store.appendHelperMessage({ role: 'user', content: text }, project?.id);
    const reply = runOfflineSurveyHelper(text, project);
    store.appendHelperMessage({ role: 'assistant', content: reply }, project?.id);
    if (helperInput) helperInput.value = '';
    renderHelperMessages();
  }

  function syncProjectBadges() {
    const project = store.getActiveProject();
    if (project) {
      wsProjTag.textContent = `Active: ${project.jobNumber} • ${project.points.length} pts`;
      if (helperProjTag) helperProjTag.textContent = `${project.jobNumber} • ${project.points.length} pts`;
      ctxPillLabel.textContent = `Include Project (${project.jobNumber} • ${project.points.length} pts)`;
    } else {
      wsProjTag.textContent = 'No active project';
      if (helperProjTag) helperProjTag.textContent = 'No active project';
      ctxPillLabel.textContent = 'Include Active Project';
    }

    if (showContextPreview) {
      contextPre.textContent = buildProjectContextSummary(project);
    }
  }

  function renderModelSelect() {
    const cfg = store.getDitfaConfig();
    const visibleModels = cfg.freeModelsOnly ? models.filter((m) => m.isFree) : models;

    if (modelsLoading) {
      modelSelect.innerHTML = `<option value="">Loading Ditfa models…</option>`;
      return;
    }

    if (modelsError && visibleModels.length === 0) {
      modelSelect.innerHTML = `<option value="${escapeHtml(cfg.model || 'recursive/flint-v1.0:free')}">${escapeHtml(cfg.model || 'recursive/flint-v1.0:free')} (offline fallback)</option>`;
      return;
    }

    const list = visibleModels.length > 0 ? visibleModels : models;
    if (list.length === 0) {
      modelSelect.innerHTML = `<option value="recursive/flint-v1.0:free">Flint (free)</option>`;
      return;
    }

    const selectedId =
      list.some((m) => m.id === cfg.model) ? cfg.model : list[0].id;
    if (selectedId && selectedId !== cfg.model) {
      store.updateDitfaConfig({ model: selectedId });
    }

    modelSelect.innerHTML = list
      .map(
        (m) => `
        <option value="${escapeHtml(m.id)}" ${m.id === selectedId ? 'selected' : ''}>
          ${escapeHtml(m.name)}${m.isFree ? ' [Free]' : ''} — ${escapeHtml(m.author)}
        </option>
      `
      )
      .join('');
  }

  async function loadModels() {
    const cfg = store.getDitfaConfig();
    modelsLoading = true;
    modelsError = '';
    renderModelSelect();
    try {
      models = await fetchDitfaModels({
        gatewayUrl: cfg.gatewayUrl,
        apiKey: cfg.apiKey,
        includeAll: Boolean(cfg.includeAllModels)
      });
    } catch (err) {
      modelsError = err?.message || 'Unable to fetch models';
    } finally {
      modelsLoading = false;
      renderModelSelect();
    }
  }

  function renderAssistantChrome() {
    const cfg = store.getDitfaConfig();
    includeCtxCheckbox.checked = cfg.includeProjectContext !== false;
    freeOnlyCheckbox.checked = Boolean(cfg.freeModelsOnly);
    allModelsCheckbox.checked = Boolean(cfg.includeAllModels);
    promptModeSelect.value = cfg.systemPromptMode || 'none';
    settingsDrawer.hidden = !showApiSettings;
    contextDrawer.hidden = !showContextPreview;
    if (customPromptWrap) {
      customPromptWrap.hidden = cfg.systemPromptMode !== 'custom';
    }

    if (showApiSettings) {
      apiKeyInput.value = cfg.apiKey || '';
      gatewayInput.value = cfg.gatewayUrl || DITFA_GATEWAY_BASE;
      tempInput.value = cfg.temperature ?? '';
      maxTokensInput.value = cfg.maxTokens ?? '';
      historyLimitInput.value = String(cfg.maxHistoryMessages ?? 0);
      customPromptInput.value = cfg.customSystemPrompt || '';
    }

    const hasKey = Boolean(String(cfg.apiKey || '').trim());
    keyStatusBtn.textContent = hasKey ? 'API Key Connected' : 'Connect Ditfa API Key';
    keyStatusBtn.classList.toggle('is-connected', hasKey);

    sendBtn.disabled = isStreaming;
    stopBtn.hidden = !isStreaming;
    syncProjectBadges();
    renderModelSelect();
  }

  function renderChatMessages() {
    const project = store.getActiveProject();
    const cfg = store.getDitfaConfig();
    const messages = store.getDitfaMessages(project?.id);

    if (messages.length === 0 && !isStreaming) {
      const hasKey = Boolean(String(cfg.apiKey || '').trim());
      chatStream.innerHTML = `
        <div class="ditfa-chat-empty">
          <h3>Ditfa AI Assistant (Unrestricted Mode)</h3>
          <p>
            Use any model on Ditfa Gateway directly inside JSI FieldOps with no app-side prompt, history, or token caps.
            Optionally attach live context from
            <strong>${escapeHtml(project ? `${project.jobNumber} • ${project.name}` : 'your active survey project')}</strong>,
            and save any reply straight to <strong>Field Notes</strong> or share it to crew <strong>Messenger</strong>.
          </p>
          ${!hasKey ? `
            <div class="ditfa-empty-callout">
              <strong>Two ways to use Ditfa AI in-app:</strong>
              <ul>
                <li><strong>No API key needed:</strong> Click <strong>Ditfa Workspace</strong> above to open full Ditfa Chat &amp; CAD Studio inside the app with your Ditfa login.</li>
                <li><strong>Direct API Chat:</strong> Click <strong>Connect Ditfa API Key</strong> to paste your <code>sk-dp-...</code> key from <code>platform.ditfa.com</code> and access every model in your Ditfa account with optional live project context.</li>
              </ul>
              <div class="ditfa-empty-actions">
                <button type="button" class="btn btn-sm btn-primary" data-empty-action="open-settings">Enter Ditfa API Key</button>
                <button type="button" class="btn btn-sm btn-secondary" data-empty-action="open-workspace">Switch to Ditfa Workspace</button>
              </div>
            </div>
          ` : `
            <p class="muted-small">Ask anything below, or pick a quick survey prompt above to begin.</p>
          `}
        </div>
      `;

      chatStream.querySelector('[data-empty-action="open-settings"]')?.addEventListener('click', () => {
        showApiSettings = true;
        renderAssistantChrome();
        apiKeyInput.focus();
      });
      chatStream.querySelector('[data-empty-action="open-workspace"]')?.addEventListener('click', () => {
        store.updateDitfaConfig({ mode: 'workspace' });
        syncModeUI();
      });
      return;
    }

    const itemsHtml = messages
      .map((m) => {
        const isUser = m.role === 'user';
        return `
          <article class="ditfa-msg ${isUser ? 'is-user' : 'is-assistant'}" data-msg-id="${escapeHtml(m.id)}">
            <div class="ditfa-msg-head">
              <strong>${isUser ? 'You' : 'Ditfa AI'}</strong>
              <span class="ditfa-msg-meta">
                ${!isUser && m.model ? `<span class="mono">${escapeHtml(m.model)}</span> • ` : ''}
                ${escapeHtml(formatRelativeTime(m.createdAt))}
              </span>
            </div>
            <div class="ditfa-msg-body">${isUser ? `<p>${escapeHtml(m.content).replace(/\n/g, '<br>')}</p>` : renderMarkdownSafe(m.content)}</div>
            ${!isUser ? `
              <div class="ditfa-msg-actions">
                <button type="button" class="btn-link" data-ai-action="copy" data-msg-id="${escapeHtml(m.id)}">Copy</button>
                <button type="button" class="btn-link" data-ai-action="save-note" data-msg-id="${escapeHtml(m.id)}">Save to Field Notes</button>
                <button type="button" class="btn-link" data-ai-action="send-messenger" data-msg-id="${escapeHtml(m.id)}">Share to Messenger</button>
              </div>
            ` : ''}
          </article>
        `;
      })
      .join('');

    const streamingHtml = isStreaming
      ? `
        <article class="ditfa-msg is-assistant is-streaming">
          <div class="ditfa-msg-head">
            <strong>Ditfa AI</strong>
            <span class="ditfa-msg-meta">Generating…</span>
          </div>
          <div class="ditfa-msg-body">
            ${streamDraftText ? renderMarkdownSafe(streamDraftText) : '<span class="ditfa-typing-dots">Thinking…</span>'}
          </div>
        </article>
      `
      : '';

    chatStream.innerHTML = itemsHtml + streamingHtml;
    chatStream.scrollTop = chatStream.scrollHeight;

    chatStream.querySelectorAll('[data-ai-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const action = btn.getAttribute('data-ai-action');
        const msgId = btn.getAttribute('data-msg-id');
        const msg = messages.find((item) => item.id === msgId);
        if (!msg) return;

        if (action === 'copy') {
          try {
            await copyToClipboard(msg.content);
            toast('AI response copied to clipboard');
          } catch {
            toast('Could not copy to clipboard');
          }
          return;
        }

        if (action === 'save-note') {
          const activeProj = store.getActiveProject();
          if (!activeProj) return;
          const firstLine = msg.content
            .replace(/[#*`]/g, '')
            .split('\n')
            .map((l) => l.trim())
            .find(Boolean) || 'Ditfa AI Survey Note';
          store.addNote({
            title: `Ditfa AI: ${firstLine.slice(0, 56)}`,
            category: 'General',
            body: msg.content,
            crew: 'Ditfa AI Assistant'
          });
          toast(`Saved to Field Notes (${activeProj.jobNumber})`);
          return;
        }

        if (action === 'send-messenger') {
          store.sendMessage({
            text: `[Ditfa AI] ${msg.content}`
          });
          toast('Shared full AI response to active Messenger channel');
        }
      });
    });
  }

  async function sendPrompt(promptText) {
    const text = String(promptText || '').trim();
    if (!text || isStreaming) return;

    const cfg = store.getDitfaConfig();
    const project = store.getActiveProject();
    if (!String(cfg.apiKey || '').trim()) {
      showApiSettings = true;
      renderAssistantChrome();
      apiKeyInput.focus();
      toast('Enter your Ditfa API key (sk-dp-...) or switch to Ditfa Workspace');
      return;
    }

    const activeModel = modelSelect.value || cfg.model || 'recursive/flint-v1.0:free';
    if (activeModel !== cfg.model) {
      store.updateDitfaConfig({ model: activeModel });
    }

    const history = store.getDitfaMessages(project?.id);
    store.appendDitfaMessage({ role: 'user', content: text }, project?.id);
    composerInput.value = '';

    const systemParts = [];
    if (cfg.systemPromptMode === 'survey') {
      systemParts.push(SURVEY_SYSTEM_PROMPT);
    } else if (cfg.systemPromptMode === 'custom' && String(cfg.customSystemPrompt || '').trim()) {
      systemParts.push(String(cfg.customSystemPrompt).trim());
    }
    if (cfg.includeProjectContext) {
      systemParts.push(buildProjectContextSummary(project, { unlimited: true }));
    }

    const historyLimit = Number(cfg.maxHistoryMessages) || 0;
    const historySlice = historyLimit > 0 ? history.slice(-historyLimit) : history;

    const apiMessages = [
      ...(systemParts.length > 0 ? [{ role: 'system', content: systemParts.join('\n\n') }] : []),
      ...historySlice.map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: text }
    ];

    isStreaming = true;
    streamDraftText = '';
    streamAbortController = new AbortController();
    renderAssistantChrome();
    renderChatMessages();

    try {
      const result = await streamDitfaChat({
        gatewayUrl: cfg.gatewayUrl,
        apiKey: cfg.apiKey,
        model: activeModel,
        messages: apiMessages,
        temperature: cfg.temperature,
        maxTokens: cfg.maxTokens,
        signal: streamAbortController.signal,
        onDelta: (_, fullText) => {
          streamDraftText = fullText;
          renderChatMessages();
        }
      });

      const finalContent = (result.content || streamDraftText || '').trim();
      if (finalContent) {
        store.appendDitfaMessage(
          { role: 'assistant', content: finalContent, model: result.model || activeModel },
          project?.id
        );
      } else {
        toast('Ditfa returned an empty response');
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        if (streamDraftText.trim()) {
          store.appendDitfaMessage(
            { role: 'assistant', content: `${streamDraftText.trim()}\n\n_(Stopped)_`, model: activeModel },
            project?.id
          );
        }
        toast('Generation stopped');
      } else {
        const errMsg = err?.message || 'Failed to contact Ditfa Gateway';
        store.appendDitfaMessage(
          { role: 'assistant', content: `**Connection Notice:** ${errMsg}`, model: activeModel },
          project?.id
        );
        toast(errMsg);
      }
    } finally {
      isStreaming = false;
      streamDraftText = '';
      streamAbortController = null;
      renderAssistantChrome();
      renderChatMessages();
    }
  }

  // --- Wire Event Handlers ---
  container.querySelectorAll('[data-ditfa-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextMode = btn.getAttribute('data-ditfa-mode');
      store.updateDitfaConfig({ mode: nextMode });
      syncModeUI();
    });
  });

  // Offline Survey Helper events
  container.querySelector('#ditfa-helper-copy-ctx-btn')?.addEventListener('click', async () => {
    const project = store.getActiveProject();
    try {
      await copyToClipboard(buildProjectContextSummary(project));
      toast(`Copied ${project ? project.jobNumber : 'project'} survey data`);
    } catch {
      toast('Clipboard access blocked');
    }
  });

  container.querySelector('#ditfa-helper-clear-btn')?.addEventListener('click', () => {
    const project = store.getActiveProject();
    store.clearHelperMessages(project?.id);
    toast('Cleared Offline Survey Helper chat');
    renderHelperMessages();
  });

  container.querySelector('#ditfa-inv-run-btn')?.addEventListener('click', () => {
    const fromPt = invFromSelect?.value;
    const toPt = invToSelect?.value;
    if (!fromPt || !toPt) {
      toast('Select two survey points first');
      return;
    }
    runHelperQuery(`inverse ${fromPt} to ${toPt}`);
  });

  container.querySelectorAll('[data-helper-prompt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      runHelperQuery(btn.getAttribute('data-helper-prompt'));
    });
  });

  container.querySelector('#ditfa-helper-composer')?.addEventListener('submit', (e) => {
    e.preventDefault();
    runHelperQuery(helperInput?.value);
  });

  helperInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      runHelperQuery(helperInput.value);
    }
  });

  container.querySelectorAll('.ditfa-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetUrl = btn.getAttribute('data-ditfa-url');
      store.updateDitfaConfig({ workspaceUrl: targetUrl });
      mountOrNavigateEmbed(targetUrl);
    });
  });

  urlForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = String(urlInput?.value || '').trim();
    const safeUrl = normalizeWorkspaceUrl(raw);
    if (raw && safeUrl === DITFA_CHAT_URL && !raw.startsWith('https://chat.ditfa.com')) {
      toast('Only https:// ditfa.com URLs can be embedded inside the workspace.');
    }
    store.updateDitfaConfig({ workspaceUrl: safeUrl });
    mountOrNavigateEmbed(safeUrl);
    if (urlInput) urlInput.value = safeUrl;
  });

  container.querySelector('#ditfa-wv-back')?.addEventListener('click', () => {
    if (embedEl && typeof embedEl.canGoBack === 'function' && embedEl.canGoBack()) {
      embedEl.goBack();
    }
  });

  container.querySelector('#ditfa-wv-fwd')?.addEventListener('click', () => {
    if (embedEl && typeof embedEl.canGoForward === 'function' && embedEl.canGoForward()) {
      embedEl.goForward();
    }
  });

  container.querySelector('#ditfa-reload-btn')?.addEventListener('click', () => {
    const cfg = store.getDitfaConfig();
    mountOrNavigateEmbed(cfg.workspaceUrl || DITFA_CHAT_URL, true);
    toast('Reloading Ditfa AI…');
  });

  container.querySelector('#ditfa-copy-ctx-btn')?.addEventListener('click', async () => {
    const project = store.getActiveProject();
    const summary = buildProjectContextSummary(project);
    try {
      await copyToClipboard(summary);
      toast(`Copied ${project ? project.jobNumber : 'project'} survey data — paste directly into Ditfa!`);
    } catch {
      toast('Clipboard access blocked by browser');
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
      const csv = serializeCsvPoints(project.points || []);
      downloadFile(`${base}-points.csv`, csv, 'text/csv;charset=utf-8');
      toast('Downloaded CSV — upload into Ditfa CAD & Site Plans');
    } else if (fmt === 'dxf') {
      const dxf = serializeDxf(project);
      downloadFile(`${base}.dxf`, dxf, 'application/dxf');
      toast('Downloaded DXF — upload into Ditfa CAD & Site Plans');
    } else if (fmt === 'geojson') {
      const gj = JSON.stringify(serializeGeoJson(project), null, 2);
      downloadFile(`${base}.geojson`, gj, 'application/geo+json');
      toast('Downloaded GeoJSON — upload into Ditfa CAD & Site Plans');
    }
  });

  function setFullscreen(next) {
    isFullscreen = Boolean(next);
    shellEl.classList.toggle('is-fullscreen', isFullscreen);
    fullscreenBtn.textContent = isFullscreen ? 'Exit Expand' : 'Expand';
  }

  fullscreenBtn?.addEventListener('click', () => setFullscreen(!isFullscreen));

  container.querySelector('#ditfa-toggle-settings-btn')?.addEventListener('click', () => {
    showApiSettings = !showApiSettings;
    renderAssistantChrome();
  });

  keyStatusBtn?.addEventListener('click', () => {
    showApiSettings = !showApiSettings;
    renderAssistantChrome();
    if (showApiSettings) apiKeyInput.focus();
  });

  container.querySelector('#ditfa-toggle-key-vis')?.addEventListener('click', (e) => {
    const isPass = apiKeyInput.type === 'password';
    apiKeyInput.type = isPass ? 'text' : 'password';
    e.currentTarget.textContent = isPass ? 'Hide' : 'Show';
  });

  container.querySelector('#ditfa-settings-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const nextKey = String(apiKeyInput.value || '').trim();
    const nextGw = normalizeGatewayUrl(gatewayInput.value);
    const nextTemp = String(tempInput.value || '').trim();
    const nextMaxTokens = String(maxTokensInput.value || '').trim();
    const nextHist = Math.max(0, Math.floor(Number(historyLimitInput.value) || 0));
    const nextCustomPrompt = String(customPromptInput.value || '');
    store.updateDitfaConfig({
      apiKey: nextKey,
      gatewayUrl: nextGw,
      temperature: nextTemp,
      maxTokens: nextMaxTokens,
      maxHistoryMessages: nextHist,
      customSystemPrompt: nextCustomPrompt
    });
    showApiSettings = false;
    toast('Ditfa API settings saved locally');
    loadModels();
    renderAssistantChrome();
    renderChatMessages();
  });

  container.querySelector('#ditfa-clear-key-btn')?.addEventListener('click', () => {
    store.updateDitfaConfig({ apiKey: '' });
    apiKeyInput.value = '';
    toast('Ditfa API key removed from this device');
    renderAssistantChrome();
    renderChatMessages();
  });

  container.querySelector('#ditfa-preview-ctx-btn')?.addEventListener('click', () => {
    showContextPreview = !showContextPreview;
    renderAssistantChrome();
  });

  container.querySelector('#ditfa-close-preview-btn')?.addEventListener('click', () => {
    showContextPreview = false;
    renderAssistantChrome();
  });

  container.querySelector('#ditfa-copy-preview-btn')?.addEventListener('click', async () => {
    try {
      await copyToClipboard(contextPre.textContent || '');
      toast('Project context copied');
    } catch {
      toast('Could not copy');
    }
  });

  container.querySelector('#ditfa-clear-chat-btn')?.addEventListener('click', () => {
    const project = store.getActiveProject();
    store.clearDitfaMessages(project?.id);
    toast('Cleared AI chat for active project');
    renderChatMessages();
  });

  modelSelect?.addEventListener('change', () => {
    if (modelSelect.value) {
      store.updateDitfaConfig({ model: modelSelect.value });
    }
  });

  freeOnlyCheckbox?.addEventListener('change', () => {
    store.updateDitfaConfig({ freeModelsOnly: freeOnlyCheckbox.checked });
    renderModelSelect();
  });

  allModelsCheckbox?.addEventListener('change', () => {
    store.updateDitfaConfig({ includeAllModels: allModelsCheckbox.checked });
    loadModels();
    toast(allModelsCheckbox.checked ? 'Showing full Ditfa model catalog' : 'Filtering to chat models');
  });

  promptModeSelect?.addEventListener('change', () => {
    const mode = promptModeSelect.value;
    store.updateDitfaConfig({ systemPromptMode: mode });
    if (mode === 'custom') {
      showApiSettings = true;
    }
    renderAssistantChrome();
    if (mode === 'custom') {
      customPromptInput?.focus();
    }
  });

  includeCtxCheckbox?.addEventListener('change', () => {
    store.updateDitfaConfig({ includeProjectContext: includeCtxCheckbox.checked });
  });

  container.querySelector('#ditfa-refresh-models-btn')?.addEventListener('click', () => {
    loadModels();
    toast('Refreshing Ditfa model catalog…');
  });

  container.querySelectorAll('[data-prompt-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = DITFA_SURVEY_PROMPTS.find((p) => p.id === btn.getAttribute('data-prompt-id'));
      if (!preset) return;
      const cfg = store.getDitfaConfig();
      if (String(cfg.apiKey || '').trim()) {
        sendPrompt(preset.prompt);
      } else {
        composerInput.value = preset.prompt;
        composerInput.focus();
        toast('Prompt loaded — enter your Ditfa API key or copy to Ditfa Workspace');
      }
    });
  });

  container.querySelector('#ditfa-composer')?.addEventListener('submit', (e) => {
    e.preventDefault();
    sendPrompt(composerInput.value);
  });

  composerInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendPrompt(composerInput.value);
    }
  });

  stopBtn?.addEventListener('click', () => {
    if (streamAbortController) {
      streamAbortController.abort();
    }
  });

  const onOnlineChange = () => updateOnlineBanner();
  const onEsc = (e) => {
    if (e.key === 'Escape' && isFullscreen) {
      setFullscreen(false);
    }
  };
  window.addEventListener('online', onOnlineChange);
  window.addEventListener('offline', onOnlineChange);
  window.addEventListener('keydown', onEsc);

  const unsubscribe = store.subscribe(() => {
    syncProjectBadges();
    const cfg = store.getDitfaConfig();
    if (cfg.mode === 'assistant' && !isStreaming) {
      renderChatMessages();
    } else if (cfg.mode === 'helper') {
      syncHelperPointSelects();
      renderHelperMessages();
    }
  });

  // Initial render
  updateOnlineBanner();
  syncProjectBadges();
  syncModeUI();

  return {
    onActivate() {
      updateOnlineBanner();
      syncProjectBadges();
      const cfg = store.getDitfaConfig();
      if (cfg.mode === 'assistant') {
        renderAssistantChrome();
        renderChatMessages();
      } else if (cfg.mode === 'helper') {
        syncHelperPointSelects();
        renderHelperMessages();
      }
    },
    destroy() {
      if (streamAbortController) streamAbortController.abort();
      window.removeEventListener('online', onOnlineChange);
      window.removeEventListener('offline', onOnlineChange);
      window.removeEventListener('keydown', onEsc);
      unsubscribe();
    }
  };
}
