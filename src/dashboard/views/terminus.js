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
const CHAIN_SWING_MIN_MS = 950;

function getProcessingLabel(query) {
  const q = String(query || '').trim();
  if (/\b(inverse|dist(?:ance)?|bearing|azimuth|inv)\b/i.test(q)) return 'Computing inverse…';
  if (/\b(metes|bounds|legal|deed)\b/i.test(q)) return 'Drafting metes & bounds…';
  if (/\b(traverse|closure|courses?|qa|check|loop)\b/i.test(q)) return 'Checking traverse closure…';
  if (/\b(area|acres?|sq\s*ft|perimeter|size|dimensions?)\b/i.test(q)) return 'Measuring area & perimeter…';
  if (/\b(setbacks?|staking|stake|offsets?|envelope|buildable)\b/i.test(q)) return 'Calculating setbacks…';
  if (/\b(summary|summarize|handoff|memo|field\s*book|notes|report|status)\b/i.test(q)) return 'Summarizing field book…';
  if (/\b(elev\w*|grade|slope|relief|high|low|level|bench\w*)\b/i.test(q)) return 'Checking elevations…';
  if (/\b(convert|to|in|as)\b.*\d|\d.*\b(ft|usft|ift|m|meters?|acres?|ha|sqft|chains?)\b/i.test(q)) return 'Converting units…';
  if (/\b(pt|point|control|boundary|road|utility|topo|#\d+)\b/i.test(q)) return 'Looking up survey points…';
  if (/\b(magnet|rw5|mxl|civil\s*3d|landxml|fbk|dwg|dxf)\b/i.test(q)) return 'Loading workflow guide…';
  return 'Swinging the chain…';
}

function renderChainSwingAnimationHtml() {
  const link = (cx, cy, rot = 0, w = 13, h = 7.5) => `
    <g transform="translate(${cx} ${cy}) rotate(${rot})">
      <rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="none" stroke="#07070c" stroke-width="4.4"/>
      <rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="none" stroke="url(#term-chain-metal)" stroke-width="2.2"/>
      <path d="M${-w / 4} ${-h / 2 + 0.5} H${w / 4}" stroke="#ffffff" stroke-width="0.9" stroke-linecap="round" opacity="0.8"/>
    </g>
  `;

  return `
    <div class="terminus-swing-stage" aria-hidden="true">
      <svg class="terminus-swing-svg" viewBox="0 0 248 160" width="186" height="120" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="term-aura" cx="46%" cy="46%" r="52%">
            <stop offset="0%" stop-color="#facc15" stop-opacity="0.24"/>
            <stop offset="55%" stop-color="#4e3bc9" stop-opacity="0.16"/>
            <stop offset="100%" stop-color="#07070c" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="term-stone" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#9ca3a8"/>
            <stop offset="55%" stop-color="#6c7276"/>
            <stop offset="100%" stop-color="#454a4e"/>
          </linearGradient>
          <linearGradient id="term-tunic" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#3c4146"/>
            <stop offset="100%" stop-color="#1d2023"/>
          </linearGradient>
          <linearGradient id="term-brass" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#fde68a"/>
            <stop offset="48%" stop-color="#eab308"/>
            <stop offset="100%" stop-color="#9a6700"/>
          </linearGradient>
          <linearGradient id="term-chain-metal" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#f8fafc"/>
            <stop offset="50%" stop-color="#94a3b8"/>
            <stop offset="100%" stop-color="#475569"/>
          </linearGradient>
        </defs>

        <rect width="248" height="160" rx="12" fill="#07070c"/>
        <ellipse cx="116" cy="78" rx="96" ry="66" fill="url(#term-aura)"/>

        <!-- Subtle sweeping kinetic trail arcs behind the swinging chain -->
        <g class="t-swing-trails">
          <ellipse cx="164" cy="70" rx="64" ry="44" transform="rotate(-14 164 70)" fill="none" stroke="#e2e8f0" stroke-width="2" stroke-dasharray="48 160" stroke-linecap="round" opacity="0.55" class="t-trail-arc t-trail-1"/>
          <ellipse cx="164" cy="70" rx="56" ry="38" transform="rotate(-14 164 70)" fill="none" stroke="#facc15" stroke-width="1.6" stroke-dasharray="30 148" stroke-linecap="round" opacity="0.65" class="t-trail-arc t-trail-2"/>
        </g>

        <!-- Rock plinth -->
        <g stroke="#050507" stroke-width="2" stroke-linejoin="round">
          <path d="M32 135 L134 133 L123 149 L92 153 L50 148 Z" fill="#6b4423"/>
          <path d="M32 135 L84 134 L72 146 L50 148 Z" fill="#8d5d33"/>
          <path d="M84 134 L134 133 L123 149 L92 153 Z" fill="#523217"/>
          <path d="M40 135 L126 133" stroke="#b9834b" stroke-width="1.5" opacity="0.7"/>
        </g>

        <!-- Grounded chain loop coiled at edge of plinth -->
        <g opacity="0.9">
          ${link(43, 134, 14, 11, 6.2)}
          ${link(52, 136, -8, 11, 6.2)}
          ${link(37, 142, 76, 10, 6)}
          ${link(122, 135, -18, 10, 6)}
        </g>

        <!-- Terminus figure -->
        <g class="t-body">
          <!-- Brass range pole held in right hand (counterbalance) -->
          <g class="t-pole">
            <line x1="70" y1="108" x2="17" y2="21" stroke="#050507" stroke-width="5.2" stroke-linecap="round"/>
            <line x1="70" y1="108" x2="17" y2="21" stroke="url(#term-brass)" stroke-width="2.7" stroke-linecap="round"/>
            <circle cx="17" cy="21" r="2.6" fill="#fde68a" stroke="#050507" stroke-width="1"/>
          </g>

          <!-- Legs -->
          <g stroke="#050507" stroke-width="1.8" stroke-linejoin="round">
            <path d="M70 100 L82 100 L80 132 L64 133 L64 128 L69 124 Z" fill="url(#term-stone)"/>
            <path d="M89 100 L103 100 L108 124 L112 129 L111 133 L95 132 Z" fill="url(#term-stone)"/>
          </g>
          <!-- Glowing golden leg fissures -->
          <g class="t-cracks" fill="none" stroke="#facc15" stroke-width="1.25" stroke-linecap="round">
            <path d="M73 105 L76 113 L71 120 L74 127"/>
            <path d="M76 113 L80 116"/>
            <path d="M96 105 L99 114 L104 119 L101 128"/>
            <path d="M99 114 L94 118"/>
          </g>

          <!-- Tunic skirt -->
          <g stroke="#050507" stroke-width="1.8" stroke-linejoin="round">
            <path d="M63 76 L109 76 L114 112 L94 106 L82 106 L58 112 Z" fill="url(#term-tunic)"/>
            <path d="M74 78 L71 109 M87 78 L93 106 M100 78 L104 108" stroke="#111316" stroke-width="1.2"/>
          </g>

          <!-- Torso & tunic wrap -->
          <g stroke="#050507" stroke-width="1.9" stroke-linejoin="round">
            <path d="M62 43 L86 38 L110 43 L108 77 L64 77 Z" fill="url(#term-tunic)"/>
            <path d="M74 41 L97 73 M98 41 L78 65" stroke="#111316" stroke-width="1.5"/>
          </g>

          <!-- Diagonal leather strap, belt, brass buckle & calipers -->
          <path d="M72 41 L107 72" stroke="#050507" stroke-width="6.2" stroke-linecap="round"/>
          <path d="M72 41 L107 72" stroke="#8c5229" stroke-width="3.6" stroke-linecap="round"/>
          <rect x="78" y="47" width="8" height="4" rx="1" transform="rotate(41 82 49)" fill="url(#term-brass)" stroke="#050507" stroke-width="0.9"/>
          <rect x="63" y="70" width="46" height="7.5" rx="1.5" fill="#7c4722" stroke="#050507" stroke-width="1.5"/>
          <rect x="73" y="69.2" width="10" height="9" rx="1.2" fill="url(#term-brass)" stroke="#050507" stroke-width="1.2"/>
          <!-- Brass calipers on belt -->
          <path d="M92 70 L89 83 M92 70 L95 82" stroke="#facc15" stroke-width="1.4" stroke-linecap="round"/>
          <rect x="99" y="72" width="8.5" height="9.5" rx="2" fill="#9a5d2f" stroke="#050507" stroke-width="1.2"/>

          <!-- Right arm (holding pole) -->
          <g stroke="#050507" stroke-width="1.8" stroke-linejoin="round">
            <path d="M62 45 L49 62 L52 80 L59 81 L58 65 L68 52 Z" fill="url(#term-stone)"/>
            <circle cx="55" cy="82" r="4.8" fill="#7b8287"/>
          </g>
          <path class="t-cracks" d="M55 60 L54 69 L57 76" fill="none" stroke="#facc15" stroke-width="1.15" stroke-linecap="round"/>

          <!-- Head & neck -->
          <rect x="81" y="34" width="11" height="7" fill="url(#term-stone)" stroke="#050507" stroke-width="1.4"/>
          <path class="t-cracks" d="M84 35 L86 40 M89 35 L88 40" fill="none" stroke="#facc15" stroke-width="1.1"/>
          <ellipse cx="86.5" cy="24.5" rx="9.5" ry="11.5" fill="url(#term-stone)" stroke="#050507" stroke-width="1.9"/>
          <!-- Stern brow & jaw -->
          <path d="M80 22 H93 M81.5 28 H91.5 M86.5 22 V26" stroke="#181a1d" stroke-width="1.4" stroke-linecap="round"/>
          <path d="M82.5 24 H84.5 M88.5 24 H90.5" stroke="#050507" stroke-width="1.7" stroke-linecap="round"/>
          <path class="t-cracks" d="M80 18 L83 21 M92 19 L90 21" fill="none" stroke="#facc15" stroke-width="0.95" opacity="0.85"/>

          <!-- Articulated left arm gripping & swinging the heavy surveyor's chain -->
          <g class="t-swing-arm">
            <path d="M108 46 L126 39 L139 32 L143 39 L129 48 L110 55 Z" fill="url(#term-stone)" stroke="#050507" stroke-width="1.8" stroke-linejoin="round"/>
            <path class="t-cracks" d="M117 47 L126 42 L134 39" fill="none" stroke="#facc15" stroke-width="1.2" stroke-linecap="round"/>
            <!-- Fist -->
            <circle cx="141" cy="34" r="5.2" fill="#8c9296" stroke="#050507" stroke-width="1.7"/>

            <!-- Segment 1 of articulated chain (attached directly to fist) -->
            <g class="t-chain-seg-1">
              ${link(141, 41, 90, 13, 7.2)}
              ${link(141, 52, 82, 13, 7.2)}
              ${link(142, 63, 76, 13, 7.2)}

              <!-- Segment 2 (whip lag) -->
              <g class="t-chain-seg-2">
                ${link(144, 74, 72, 13.5, 7.4)}
                ${link(147, 85, 68, 13.5, 7.4)}
                ${link(151, 96, 65, 13.5, 7.4)}

                <!-- Segment 3 (tip whip + heavy brass surveyor handle/weight) -->
                <g class="t-chain-seg-3">
                  ${link(156, 107, 62, 14, 7.6)}
                  ${link(161, 118, 58, 14, 7.6)}
                  <!-- Brass surveyor's chain end handle / bob -->
                  <g transform="translate(166 128) rotate(-28)">
                    <path d="M-5 0 H5 L7 10 H-7 Z" fill="url(#term-brass)" stroke="#050507" stroke-width="1.6" stroke-linejoin="round"/>
                    <path d="M-2 10 L0 16 L2 10" fill="#fde68a" stroke="#050507" stroke-width="1.1" stroke-linejoin="round"/>
                  </g>
                </g>
              </g>
            </g>
          </g>
        </g>

        <!-- Kinetic golden sparks -->
        <g class="t-sparks" fill="#fde047">
          <circle cx="198" cy="40" r="2.2" class="t-spark t-spark-1"/>
          <circle cx="212" cy="86" r="1.8" class="t-spark t-spark-2"/>
          <circle cx="152" cy="140" r="2" class="t-spark t-spark-3"/>
          <circle cx="182" cy="24" r="1.6" class="t-spark t-spark-4"/>
        </g>
      </svg>
    </div>
  `;
}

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
  let pendingTimer = null;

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

  let lastBadgeSig = '';
  let lastPtsSig = '';
  let lastMsgSig = '';

  function syncProjectBadges(force = false) {
    const project = store.getActiveProject();
    const sig = project ? `${project.id}|${project.jobNumber}|${project.points.length}` : 'none';
    if (!force && sig === lastBadgeSig) return;
    lastBadgeSig = sig;
    if (projTag) {
      projTag.textContent = project
        ? `${project.jobNumber} • ${project.points.length} pts`
        : 'No active project';
    }
  }

  function syncPointSelects(force = false) {
    const project = store.getActiveProject();
    const pts = project?.points || [];
    const sig = `${project?.id || ''}|${pts.length}|${pts[0]?.number ?? ''}|${pts[pts.length - 1]?.number ?? ''}`;
    if (!force && sig === lastPtsSig) return;
    lastPtsSig = sig;
    if (pts.length === 0) {
      invFromSelect.innerHTML = `<option value="">No pts</option>`;
      invToSelect.innerHTML = `<option value="">No pts</option>`;
      return;
    }
    const prevFrom = invFromSelect.value;
    const prevTo = invToSelect.value;
    const capped = pts.slice(0, 500);
    const optsHtml = capped
      .map((p) => `<option value="${escapeHtml(p.number)}">Pt ${escapeHtml(p.number)}</option>`)
      .join('');
    invFromSelect.innerHTML = optsHtml;
    invToSelect.innerHTML = optsHtml;
    invFromSelect.value = capped.some((p) => String(p.number) === prevFrom)
      ? prevFrom
      : String(capped[0].number);
    invToSelect.value = capped.some((p) => String(p.number) === prevTo)
      ? prevTo
      : String((capped[1] || capped[0]).number);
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

  function renderMessages(force = false) {
    const project = store.getActiveProject();
    const messages = store.getHelperMessages(project?.id);
    const sig = `${project?.id || ''}|${messages.length}|${messages[messages.length - 1]?.id || ''}|${pendingStatus}`;
    if (!force && sig === lastMsgSig) return;
    lastMsgSig = sig;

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
        <article class="ditfa-msg is-assistant terminus-processing-msg" role="status" aria-live="polite">
          <div class="ditfa-msg-head">
            <span class="terminus-msg-author"><img class="terminus-msg-icon" src="${TERMINUS_ICON_SRC}" alt="" /><strong>Terminus</strong></span>
          </div>
          <div class="terminus-processing-body">
            ${renderChainSwingAnimationHtml()}
            <div class="terminus-processing-meta">
              <span class="terminus-processing-label">${escapeHtml(pendingStatus)}</span>
              <span class="terminus-processing-dots" aria-hidden="true"><span></span><span></span><span></span></span>
            </div>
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
    if (!text || pendingStatus) return;
    if (inputEl) inputEl.value = '';

    if (isBenchmarkQuery(text)) {
      const coords = parseLatLonQuery(text);
      const includeMissing = /\b(missing|destroyed|not\s+found|all)\b/i.test(text);
      runBenchmarkLookup({ promptText: text, coords, includeMissing });
      return;
    }

    const project = store.getActiveProject();
    store.appendHelperMessage({ role: 'user', content: text }, project?.id);

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      const reply = runOfflineSurveyHelper(text, project);
      store.appendHelperMessage({ role: 'assistant', content: reply }, project?.id);
      renderMessages();
      return;
    }

    pendingStatus = getProcessingLabel(text);
    renderMessages();

    if (pendingTimer) clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      const latestProject = store.getActiveProject() || project;
      const reply = runOfflineSurveyHelper(text, latestProject);
      pendingStatus = '';
      store.appendHelperMessage({ role: 'assistant', content: reply }, project?.id);
      renderMessages();
    }, CHAIN_SWING_MIN_MS);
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
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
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

  let dirty = false;
  const unsubscribe = store.subscribe(() => {
    if (container.hidden) {
      dirty = true;
      return;
    }
    syncProjectBadges();
    syncPointSelects();
    renderMessages();
  });

  syncProjectBadges();
  syncPointSelects();
  renderMessages();

  return {
    onActivate() {
      if (dirty || !container.dataset.terminusReady) {
        dirty = false;
        container.dataset.terminusReady = '1';
        syncProjectBadges();
        syncPointSelects();
        renderMessages();
      }
    },
    destroy() {
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      unsubscribe();
    }
  };
}
