import { escapeHtml, formatRelativeTime } from '../geo.js';
import { NOTE_CATEGORIES } from '../store.js';
import { computeLevelingRows, formatFieldBookAscii } from '../sketchMath.js';
import { renderFieldSketch } from './fieldSketch.js';

function makeRowId(prefix = 'r') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function downloadText(filename, content) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function renderFieldNotes(container, { store, openViewer, toast }) {
  let activeTab = 'book'; // 'book' | 'sketch' | 'quick'
  let sketchCleanup = null;

  // Quick Notes state
  let search = '';
  let category = 'All';
  let editingId = null;
  let formOpen = false;
  let searchDebounceTimer = null;
  let flashTimer = null;
  let destroyed = false;

  // Track collapsed sections in Field Book
  const collapsedSections = new Set();

  function cleanupSketch() {
    if (typeof sketchCleanup === 'function') {
      sketchCleanup();
      sketchCleanup = null;
    }
  }

  function flashSaved() {
    const el = container.querySelector('#fb-saved-indicator');
    if (!el) return;
    const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    el.textContent = `✓ Saved ${t}`;
    el.classList.add('is-flash');
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      flashTimer = null;
      el.classList.remove('is-flash');
    }, 700);
  }

  function renderTabsHeader(project) {
    const fb = store.getFieldBook();
    const wallCount = (fb?.sketch?.walls || []).length;
    const noteCount = (project.notes || []).length;
    return `
      <div class="fn-top-bar">
        <div class="subtab-bar" role="tablist" aria-label="Field Notes mode">
          <button type="button" role="tab" aria-selected="${activeTab === 'book'}" class="subtab-btn ${activeTab === 'book' ? 'active' : ''}" data-fn-tab="book">📋 Field Book</button>
          <button type="button" role="tab" aria-selected="${activeTab === 'sketch'}" class="subtab-btn ${activeTab === 'sketch' ? 'active' : ''}" data-fn-tab="sketch">📐 Sketch Pad${wallCount > 0 ? ` (${wallCount})` : ''}</button>
          <button type="button" role="tab" aria-selected="${activeTab === 'quick'}" class="subtab-btn ${activeTab === 'quick' ? 'active' : ''}" data-fn-tab="quick">📝 Quick Notes (${noteCount})</button>
        </div>
        ${activeTab === 'book' ? `<span id="fb-saved-indicator" class="fb-saved-pill">Auto-save on</span>` : ''}
      </div>
    `;
  }

  function bindTabHeader() {
    container.querySelectorAll('[data-fn-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('data-fn-tab');
        if (next === activeTab) return;
        activeTab = next;
        draw();
      });
    });
  }

  function draw() {
    cleanupSketch();
    const project = store.getActiveProject();
    if (!project) {
      container.innerHTML = `<div class="empty-state">Select a project first.</div>`;
      return;
    }

    container.innerHTML = `
      ${renderTabsHeader(project)}
      <div id="fn-tab-content"></div>
    `;
    bindTabHeader();

    const body = container.querySelector('#fn-tab-content');
    if (activeTab === 'sketch') {
      sketchCleanup = renderFieldSketch(body, {
        store,
        toast,
        onBackToSheet: () => {
          activeTab = 'book';
          draw();
        }
      });
    } else if (activeTab === 'quick') {
      renderQuickNotes(body, project);
    } else {
      renderFieldBookSheet(body, project);
    }
  }

  /* =========================================================
   * TAB 1: Structured Fillable Field Book (MAGNET & Standard)
   * ========================================================= */
  function renderFieldBookSheet(host, project) {
    const fb = store.getFieldBook();
    const isMagnet = fb.template !== 'standard';
    const h = fb.header;
    const s = fb.setup;
    const b = fb.boundary;
    const lw = fb.lineworkNotes;
    const st = fb.staking;
    const so = fb.signOff;

    const sectionHead = (id, title, badgeText = '') => {
      const isCol = collapsedSections.has(id);
      return `
        <button type="button" class="fb-sec-toggle" data-toggle-sec="${id}" aria-expanded="${!isCol}">
          <span class="fb-sec-title">${escapeHtml(title)}</span>
          <span class="fb-sec-right">
            ${badgeText ? `<span class="fb-sec-badge">${escapeHtml(badgeText)}</span>` : ''}
            <span class="fb-chevron">${isCol ? '▸' : '▾'}</span>
          </span>
        </button>
      `;
    };

    host.innerHTML = `
      <div class="fb-controls-bar">
        <div class="fb-template-switch" role="group" aria-label="Field note template">
          <button type="button" class="filter-pill ${isMagnet ? 'active' : ''}" data-fb-template="magnet">MAGNET Field</button>
          <button type="button" class="filter-pill ${!isMagnet ? 'active' : ''}" data-fb-template="standard">Standard Field Book</button>
        </div>
        <div class="fb-export-actions">
          <button type="button" class="btn btn-sm btn-secondary" id="fb-go-sketch">📐 Open Sketch</button>
          <button type="button" class="btn btn-sm btn-secondary" id="fb-copy-txt">Copy Sheet</button>
          <button type="button" class="btn btn-sm btn-secondary" id="fb-export-txt">Export .TXT</button>
          <button type="button" class="btn btn-sm btn-primary" id="fb-print">Print</button>
        </div>
      </div>

      <nav class="fb-jump-strip" aria-label="Jump to section">
        <a href="#fb-sec-header" class="fb-jump-chip">Header</a>
        <a href="#fb-sec-1" class="fb-jump-chip">1. ${isMagnet ? 'Setup / BM' : 'Leveling'}</a>
        <a href="#fb-sec-2" class="fb-jump-chip">2. Boundary</a>
        <a href="#fb-sec-3" class="fb-jump-chip">3. ${isMagnet ? 'Linework / F2F' : 'Topo / F2F'}</a>
        <a href="#fb-sec-4" class="fb-jump-chip">4. Staking</a>
        <a href="#fb-sec-5" class="fb-jump-chip">${isMagnet ? '5. Export & Sign-Off' : 'Sign-Off'}</a>
      </nav>

      <div class="fb-paper">
        <!-- HEADER / JOB SETUP -->
        <section class="fb-section" id="fb-sec-header">
          ${sectionHead('header', isMagnet ? 'HEADER / MAGNET FIELD JOB SETUP' : 'HEADER / JOB INFO')}
          <div class="fb-sec-body ${collapsedSections.has('header') ? 'is-hidden' : ''}">
            <div class="fb-grid">
              <label class="fb-field">
                <span>${isMagnet ? 'JOB FILE (.MJF)' : 'JOB'}</span>
                <input class="fb-input mono" data-fb-path="header.jobFile" value="${escapeHtml(h.jobFile)}" placeholder="2026-104.MJF" />
              </label>
              <label class="fb-field">
                <span>DATE</span>
                <input type="date" class="fb-input mono" data-fb-path="header.date" value="${escapeHtml(h.date)}" />
              </label>
              <label class="fb-field fb-span-2">
                <span>SITE</span>
                <input class="fb-input" data-fb-path="header.site" value="${escapeHtml(h.site)}" placeholder="Address or parcel location" />
              </label>
              <label class="fb-field fb-span-2">
                <span>REF (${isMagnet ? 'PLAT BK / PG / LOT' : 'PLAT BOOK / PG / LOT / DEED / SURVEY REF'})</span>
                <input class="fb-input mono" data-fb-path="header.ref" value="${escapeHtml(h.ref)}" placeholder="PLAT BK __ PG __ / LOT __" />
              </label>
              <label class="fb-field">
                <span>CREW (INST)</span>
                <input class="fb-input" data-fb-path="header.crewInst" value="${escapeHtml(h.crewInst)}" placeholder="Initials / name" />
              </label>
              <label class="fb-field">
                <span>CREW (ROD)</span>
                <input class="fb-input" data-fb-path="header.crewRod" value="${escapeHtml(h.crewRod)}" placeholder="Initials / name" />
              </label>
              ${isMagnet ? `
                <label class="fb-field">
                  <span>TABLET / DC</span>
                  <input class="fb-input" data-fb-path="header.tabletDc" value="${escapeHtml(h.tabletDc)}" placeholder="e.g. FC-6000 #2" />
                </label>
              ` : ''}
              <label class="fb-field">
                <span>WEATHER (°F, CONDITION, WIND)</span>
                <input class="fb-input" data-fb-path="header.weather" value="${escapeHtml(h.weather)}" placeholder="68°F, Clear, 5 mph" />
              </label>
              <label class="fb-field">
                <span>${isMagnet ? 'INST / ROVER' : 'INST (#)'}</span>
                <input class="fb-input" data-fb-path="header.instRover" value="${escapeHtml(h.instRover)}" placeholder="GT-1203 / HiPer VR" />
              </label>
              <label class="fb-field">
                <span>${isMagnet ? 'COORD SYS' : 'DATUM'}</span>
                <input class="fb-input" data-fb-path="header.coordSys" value="${escapeHtml(h.coordSys)}" placeholder="NAD83 / State Plane" />
              </label>
              ${isMagnet ? `
                <label class="fb-field">
                  <span>GEOID</span>
                  <input class="fb-input mono" data-fb-path="header.geoid" value="${escapeHtml(h.geoid)}" placeholder="GEOID18" />
                </label>
              ` : ''}
              <label class="fb-field">
                <span>UNITS</span>
                <select class="fb-input mono" data-fb-path="header.units">
                  <option value="US SURVEY FT" ${h.units === 'US SURVEY FT' ? 'selected' : ''}>US SURVEY FT</option>
                  <option value="INTL FT" ${h.units === 'INTL FT' ? 'selected' : ''}>INTL FT</option>
                  <option value="METERS" ${h.units === 'METERS' ? 'selected' : ''}>METERS</option>
                </select>
              </label>
              <label class="fb-field">
                <span>${isMagnet ? 'CODE LIBRARY (.MXL)' : 'CODE LIST'}</span>
                <input class="fb-input mono" data-fb-path="header.codeLib" value="${escapeHtml(h.codeLib)}" placeholder="FIELDOPS.MXL" />
              </label>
              ${isMagnet ? `
                <label class="fb-field">
                  <span>ACTIVE LAYER PREFIX</span>
                  <input class="fb-input mono" data-fb-path="header.activeLayerPrefix" value="${escapeHtml(h.activeLayerPrefix)}" placeholder="e.g. V-" />
                </label>
              ` : `
                <label class="fb-field fb-span-2">
                  <span>SETUP (AT PT / BS)</span>
                  <input class="fb-input mono" data-fb-path="header.setupSummary" value="${escapeHtml(h.setupSummary)}" placeholder="PT 100 (BS 101, AZ ...)" />
                </label>
              `}
            </div>
          </div>
        </section>

        <!-- SECTION 1: SETUP / DIFFERENTIAL LEVELING & BENCHMARK CHECK -->
        <section class="fb-section" id="fb-sec-1">
          ${sectionHead('sec1', isMagnet ? '1. SETUP, LOCALIZATION & BENCHMARK CHECK' : '1. DIFFERENTIAL LEVELING / BENCHMARK RUN', `${(s.levelRows || []).length} rows`)}
          <div class="fb-sec-body ${collapsedSections.has('sec1') ? 'is-hidden' : ''}">
            ${isMagnet ? `
              <div class="fb-grid">
                <label class="fb-field">
                  <span>SETUP MODE</span>
                  <select class="fb-input mono" data-fb-path="setup.mode">
                    <option value="RTK FIXED" ${s.mode === 'RTK FIXED' ? 'selected' : ''}>RTK FIXED</option>
                    <option value="RESECTION" ${s.mode === 'RESECTION' ? 'selected' : ''}>RESECTION</option>
                    <option value="BACKSIGHT" ${s.mode === 'BACKSIGHT' ? 'selected' : ''}>BACKSIGHT</option>
                  </select>
                </label>
                <label class="fb-field fb-span-2">
                  <span>BASE / NETWORK</span>
                  <input class="fb-input" data-fb-path="setup.baseNetwork" value="${escapeHtml(s.baseNetwork)}" placeholder="CORS / Local Base" />
                </label>
                <label class="fb-field">
                  <span>OCCUPY PT</span>
                  <input class="fb-input mono" data-fb-path="setup.occupyPt" value="${escapeHtml(s.occupyPt)}" placeholder="100" />
                </label>
                <label class="fb-field">
                  <span>HI (ft)</span>
                  <input class="fb-input mono" data-fb-path="setup.hi" value="${escapeHtml(s.hi)}" placeholder="5.18" />
                </label>
                <label class="fb-field">
                  <span>BS PT(S)</span>
                  <input class="fb-input mono" data-fb-path="setup.bsPts" value="${escapeHtml(s.bsPts)}" placeholder="101" />
                </label>
                <label class="fb-field">
                  <span>HR (ft)</span>
                  <input class="fb-input mono" data-fb-path="setup.hr" value="${escapeHtml(s.hr)}" placeholder="5.00" />
                </label>
              </div>
              <div class="fb-inline-row">
                <span class="fb-inline-lbl">CHECK SHOT:</span>
                <label class="fb-mini"><span>PT</span><input class="fb-input mono" data-fb-path="setup.checkShotPt" value="${escapeHtml(s.checkShotPt)}" /></label>
                <label class="fb-mini"><span>ΔN'</span><input class="fb-input mono" data-fb-path="setup.deltaN" value="${escapeHtml(s.deltaN)}" /></label>
                <label class="fb-mini"><span>ΔE'</span><input class="fb-input mono" data-fb-path="setup.deltaE" value="${escapeHtml(s.deltaE)}" /></label>
                <label class="fb-mini"><span>ΔZ'</span><input class="fb-input mono" data-fb-path="setup.deltaZ" value="${escapeHtml(s.deltaZ)}" /></label>
                <label class="fb-mini">
                  <span>STATUS</span>
                  <select class="fb-input mono" data-fb-path="setup.status">
                    <option value="OK" ${s.status === 'OK' ? 'selected' : ''}>OK</option>
                    <option value="CHECK" ${s.status === 'CHECK' ? 'selected' : ''}>CHECK</option>
                    <option value="FAIL" ${s.status === 'FAIL' ? 'selected' : ''}>FAIL</option>
                  </select>
                </label>
              </div>
            ` : `
              <div class="fb-grid">
                <label class="fb-field fb-span-2">
                  <span>CLOSURE CHECK (OK / ERROR)</span>
                  <input class="fb-input mono" data-fb-path="setup.closureCheck" value="${escapeHtml(s.closureCheck)}" placeholder="OK / 0.01 ft" />
                </label>
              </div>
            `}

            <div class="fb-subhead-row">
              <span class="fb-subhead">Leveling / Benchmark Table</span>
              <div class="fb-mini-actions">
                <button type="button" class="btn btn-sm btn-secondary" id="fb-calc-level" title="Auto-compute HI = Elev + BS and Elev = HI - FS">Auto-Calc HI / Elev</button>
                <button type="button" class="btn btn-sm btn-secondary" data-add-row="levelRows">+ Add Row</button>
              </div>
            </div>
            <div class="fb-table-wrap">
              <table class="fb-table mono">
                <thead>
                  <tr>
                    <th>PT</th>
                    <th>BS (+)</th>
                    <th>HI</th>
                    <th>FS (−)</th>
                    <th>ELEV</th>
                    <th>DESC</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  ${(s.levelRows || []).map((r, i) => `
                    <tr>
                      <td><input class="fb-cell" data-arr="setup.levelRows" data-idx="${i}" data-key="pt" value="${escapeHtml(r.pt)}" placeholder="BM1" /></td>
                      <td><input class="fb-cell" data-arr="setup.levelRows" data-idx="${i}" data-key="bs" value="${escapeHtml(r.bs)}" placeholder="4.82" /></td>
                      <td><input class="fb-cell" data-arr="setup.levelRows" data-idx="${i}" data-key="hi" value="${escapeHtml(r.hi)}" placeholder="417.32" /></td>
                      <td><input class="fb-cell" data-arr="setup.levelRows" data-idx="${i}" data-key="fs" value="${escapeHtml(r.fs)}" placeholder="3.50" /></td>
                      <td><input class="fb-cell" data-arr="setup.levelRows" data-idx="${i}" data-key="elev" value="${escapeHtml(r.elev)}" placeholder="412.50" /></td>
                      <td><input class="fb-cell fb-cell-wide" data-arr="setup.levelRows" data-idx="${i}" data-key="desc" value="${escapeHtml(r.desc)}" placeholder="Description…" /></td>
                      <td><button type="button" class="sk-row-del" data-del-arr="setup.levelRows" data-idx="${i}" aria-label="Remove leveling row">×</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>

            <div class="fb-sketch-ref-box">
              <div class="fb-sketch-ref-top">
                <label class="fb-field fb-grow">
                  <span>SKETCH (RIGHT PAGE) TRAVERSE NOTE</span>
                  <input class="fb-input mono" data-fb-path="setup.sketchNote" value="${escapeHtml(s.sketchNote)}" placeholder="[NORTH ARROW] [PT] --(SETUP 1)--> [PT] --(SETUP 2)--> [PT]" />
                </label>
                <button type="button" class="btn btn-sm btn-primary" data-jump-sketch="1">Open Sketch Pad →</button>
              </div>
              <div class="fb-legend-line mono">
                <span>LEGEND:</span>
                <span>▲ BENCHMARK</span>
                <span>• TURNING POINT</span>
                <span>○ CONTROL</span>
              </div>
            </div>
          </div>
        </section>

        <!-- SECTION 2: BOUNDARY & MONUMENT RECOVERY NOTES -->
        <section class="fb-section" id="fb-sec-2">
          ${sectionHead('sec2', '2. BOUNDARY & MONUMENT RECOVERY NOTES', `${(b.monuments || []).length} entries`)}
          <div class="fb-sec-body ${collapsedSections.has('sec2') ? 'is-hidden' : ''}">
            <div class="fb-pt-ranges mono">PT RANGES: [1-99] CONTROL &nbsp;|&nbsp; [100-399] BOUNDARY MONS &nbsp;|&nbsp; [400-499] SEARCH CALCS</div>

            <div class="fb-repeat-list">
              ${(b.monuments || []).map((m, i) => `
                <div class="fb-repeat-card">
                  <div class="fb-repeat-head">
                    <strong>Monument Entry #${i + 1}</strong>
                    <button type="button" class="btn btn-sm btn-danger" data-del-arr="boundary.monuments" data-idx="${i}">Remove</button>
                  </div>
                  <div class="fb-grid">
                    <label class="fb-field">
                      <span>PT #</span>
                      <input class="fb-input mono" data-arr="boundary.monuments" data-idx="${i}" data-key="pt" value="${escapeHtml(m.pt)}" placeholder="101" />
                    </label>
                    <label class="fb-field">
                      <span>FND / SET</span>
                      <select class="fb-input mono" data-arr="boundary.monuments" data-idx="${i}" data-key="action">
                        <option value="FND" ${m.action === 'FND' ? 'selected' : ''}>FND</option>
                        <option value="SET" ${m.action === 'SET' ? 'selected' : ''}>SET</option>
                        <option value="NOT FND" ${m.action === 'NOT FND' ? 'selected' : ''}>NOT FND</option>
                      </select>
                    </label>
                    <label class="fb-field">
                      <span>SIZE / TYPE</span>
                      <input class="fb-input" data-arr="boundary.monuments" data-idx="${i}" data-key="sizeType" value="${escapeHtml(m.sizeType)}" placeholder='5/8" Rebar / Pipe' />
                    </label>
                    <label class="fb-field">
                      <span>W/ CAP</span>
                      <input class="fb-input mono" data-arr="boundary.monuments" data-idx="${i}" data-key="cap" value="${escapeHtml(m.cap)}" placeholder="LS-4419" />
                    </label>
                    <label class="fb-field">
                      <span>GRADE OFFSET (ft)</span>
                      <input class="fb-input mono" data-arr="boundary.monuments" data-idx="${i}" data-key="gradeAmt" value="${escapeHtml(m.gradeAmt)}" placeholder="0.2" />
                    </label>
                    <label class="fb-field">
                      <span>ABOVE / BELOW</span>
                      <select class="fb-input mono" data-arr="boundary.monuments" data-idx="${i}" data-key="gradeDir">
                        <option value="ABOVE" ${m.gradeDir === 'ABOVE' ? 'selected' : ''}>ABOVE</option>
                        <option value="BELOW" ${m.gradeDir === 'BELOW' ? 'selected' : ''}>BELOW</option>
                        <option value="FLUSH" ${m.gradeDir === 'FLUSH' ? 'selected' : ''}>FLUSH</option>
                      </select>
                    </label>
                    <label class="fb-field">
                      <span>TIE 1 DIST (ft)</span>
                      <input class="fb-input mono" data-arr="boundary.monuments" data-idx="${i}" data-key="tie1Dist" value="${escapeHtml(m.tie1Dist)}" placeholder="18.4" />
                    </label>
                    <label class="fb-field">
                      <span>TIE 1 TO</span>
                      <input class="fb-input" data-arr="boundary.monuments" data-idx="${i}" data-key="tie1To" value="${escapeHtml(m.tie1To)}" placeholder="Road CL / feature" />
                    </label>
                    <label class="fb-field">
                      <span>TIE 2 DIST (ft)</span>
                      <input class="fb-input mono" data-arr="boundary.monuments" data-idx="${i}" data-key="tie2Dist" value="${escapeHtml(m.tie2Dist)}" placeholder="42.0" />
                    </label>
                    <label class="fb-field">
                      <span>TIE 2 TO</span>
                      <input class="fb-input" data-arr="boundary.monuments" data-idx="${i}" data-key="tie2To" value="${escapeHtml(m.tie2To)}" placeholder="Bldg SW Cor" />
                    </label>
                    <label class="fb-field">
                      <span>RECORD BEARING DIFF</span>
                      <input class="fb-input mono" data-arr="boundary.monuments" data-idx="${i}" data-key="bearingDiff" value="${escapeHtml(m.bearingDiff)}" placeholder='00°01&#39;12"' />
                    </label>
                    <label class="fb-field">
                      <span>IF NOT FND / ACTION</span>
                      <input class="fb-input" data-arr="boundary.monuments" data-idx="${i}" data-key="notFoundAction" value="${escapeHtml(m.notFoundAction)}" placeholder="SET ___ / ACTION" />
                    </label>
                    <label class="fb-field fb-span-full">
                      <span>NOTE</span>
                      <input class="fb-input" data-arr="boundary.monuments" data-idx="${i}" data-key="note" value="${escapeHtml(m.note)}" placeholder="Condition, disturbance, fence proximity…" />
                    </label>
                  </div>
                </div>
              `).join('')}
            </div>

            <div class="fb-subhead-row">
              <label class="fb-field fb-grow">
                <span>GENERAL BOUNDARY NOTE</span>
                <textarea class="fb-input fb-textarea" rows="2" data-fb-path="boundary.generalNote" placeholder="Overall monument recovery remarks…">${escapeHtml(b.generalNote)}</textarea>
              </label>
            </div>
            <button type="button" class="btn btn-sm btn-secondary" data-add-row="monuments">+ Add Monument Entry</button>
          </div>
        </section>

        <!-- SECTION 3: LINEWORK & CODING EXCEPTIONS (TOPO / F2F) -->
        <section class="fb-section" id="fb-sec-3">
          ${sectionHead('sec3', isMagnet ? '3. MAGNET FIELD LINEWORK & CODING EXCEPTIONS (TOPO / F2F)' : '3. SUPPLEMENTAL TOPO / FIELD-TO-FINISH NOTES')}
          <div class="fb-sec-body ${collapsedSections.has('sec3') ? 'is-hidden' : ''}">
            ${isMagnet ? `
              <div class="fb-grid">
                <label class="fb-field fb-span-2">
                  <span>QUICK CODES / STRING #S USED</span>
                  <input class="fb-input mono" data-fb-path="lineworkNotes.quickCodes" value="${escapeHtml(lw.quickCodes)}" placeholder="EOP1, EOP2, FL1, BOC1, FNC1" />
                </label>
                <div class="fb-field fb-span-2">
                  <span>CONTROL CODES FLAGGED</span>
                  <div class="fb-checks-row mono">
                    <label><input type="checkbox" data-fb-check="lineworkNotes.controlFlags.start" ${lw.controlFlags?.start ? 'checked' : ''} /> START (ST)</label>
                    <label><input type="checkbox" data-fb-check="lineworkNotes.controlFlags.end" ${lw.controlFlags?.end ? 'checked' : ''} /> END (END)</label>
                    <label><input type="checkbox" data-fb-check="lineworkNotes.controlFlags.arc" ${lw.controlFlags?.arc ? 'checked' : ''} /> ARC (PC/PT)</label>
                    <label><input type="checkbox" data-fb-check="lineworkNotes.controlFlags.close" ${lw.controlFlags?.close ? 'checked' : ''} /> CLOSE</label>
                  </div>
                </div>
              </div>
            ` : ''}

            <div class="fb-subhead-row">
              <span class="fb-subhead">Point Range / Linework Coding</span>
              <button type="button" class="btn btn-sm btn-secondary" data-add-row="rangeEntries">+ Add Range</button>
            </div>
            <div class="fb-table-wrap">
              <table class="fb-table mono">
                <thead>
                  <tr><th>PTS RANGE</th><th>CODE / FEATURE</th><th>STR#</th><th>EVERY (ft)</th><th>PC/PT FLAG</th><th></th></tr>
                </thead>
                <tbody>
                  ${(lw.rangeEntries || []).map((r, i) => `
                    <tr>
                      <td><input class="fb-cell" data-arr="lineworkNotes.rangeEntries" data-idx="${i}" data-key="pts" value="${escapeHtml(r.pts)}" placeholder="106-109" /></td>
                      <td><input class="fb-cell fb-cell-wide" data-arr="lineworkNotes.rangeEntries" data-idx="${i}" data-key="code" value="${escapeHtml(r.code)}" placeholder="CL RD" /></td>
                      <td><input class="fb-cell" data-arr="lineworkNotes.rangeEntries" data-idx="${i}" data-key="strNum" value="${escapeHtml(r.strNum)}" placeholder="1" /></td>
                      <td><input class="fb-cell" data-arr="lineworkNotes.rangeEntries" data-idx="${i}" data-key="every" value="${escapeHtml(r.every)}" placeholder="50" /></td>
                      <td><input class="fb-cell" data-arr="lineworkNotes.rangeEntries" data-idx="${i}" data-key="pcPt" value="${escapeHtml(r.pcPt)}" placeholder="PC/PT" /></td>
                      <td><button type="button" class="sk-row-del" data-del-arr="lineworkNotes.rangeEntries" data-idx="${i}" aria-label="Remove range row">×</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>

            <div class="fb-subhead-row">
              <span class="fb-subhead">Manual Entry / Invert / Offset Notes</span>
              <button type="button" class="btn btn-sm btn-secondary" data-add-row="manualEntries">+ Add Manual</button>
            </div>
            <div class="fb-table-wrap">
              <table class="fb-table mono">
                <thead>
                  <tr><th>PT</th><th>HR (ft)</th><th>CODE</th><th>OFFSET (ft)</th><th>ROD HELD ON</th><th>NOTE / INVERT DESC</th><th></th></tr>
                </thead>
                <tbody>
                  ${(lw.manualEntries || []).map((r, i) => `
                    <tr>
                      <td><input class="fb-cell" data-arr="lineworkNotes.manualEntries" data-idx="${i}" data-key="pt" value="${escapeHtml(r.pt)}" placeholder="110" /></td>
                      <td><input class="fb-cell" data-arr="lineworkNotes.manualEntries" data-idx="${i}" data-key="hr" value="${escapeHtml(r.hr)}" placeholder="5.20" /></td>
                      <td><input class="fb-cell" data-arr="lineworkNotes.manualEntries" data-idx="${i}" data-key="code" value="${escapeHtml(r.code)}" placeholder="SD MH" /></td>
                      <td><input class="fb-cell" data-arr="lineworkNotes.manualEntries" data-idx="${i}" data-key="offset" value="${escapeHtml(r.offset)}" placeholder="0.0" /></td>
                      <td><input class="fb-cell" data-arr="lineworkNotes.manualEntries" data-idx="${i}" data-key="rodHeldOn" value="${escapeHtml(r.rodHeldOn)}" placeholder="RIM" /></td>
                      <td><input class="fb-cell fb-cell-wide" data-arr="lineworkNotes.manualEntries" data-idx="${i}" data-key="desc" value="${escapeHtml(r.desc)}" placeholder="Description…" /></td>
                      <td><button type="button" class="sk-row-del" data-del-arr="lineworkNotes.manualEntries" data-idx="${i}" aria-label="Remove manual entry">×</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>

            ${isMagnet ? `
              <div class="fb-subhead-row">
                <span class="fb-subhead">Linework Overrides (Drawn Manually in Map View)</span>
                <button type="button" class="btn btn-sm btn-secondary" data-add-row="overrides">+ Add Override</button>
              </div>
              <div class="fb-table-wrap">
                <table class="fb-table mono">
                  <thead>
                    <tr><th>FROM PT</th><th>TO PT</th><th>REASON</th><th></th></tr>
                  </thead>
                  <tbody>
                    ${(lw.overrides || []).map((r, i) => `
                      <tr>
                        <td><input class="fb-cell" data-arr="lineworkNotes.overrides" data-idx="${i}" data-key="fromPt" value="${escapeHtml(r.fromPt)}" placeholder="110" /></td>
                        <td><input class="fb-cell" data-arr="lineworkNotes.overrides" data-idx="${i}" data-key="toPt" value="${escapeHtml(r.toPt)}" placeholder="111" /></td>
                        <td><input class="fb-cell fb-cell-wide" data-arr="lineworkNotes.overrides" data-idx="${i}" data-key="reason" value="${escapeHtml(r.reason)}" placeholder="Reason for manual linework…" /></td>
                        <td><button type="button" class="sk-row-del" data-del-arr="lineworkNotes.overrides" data-idx="${i}" aria-label="Remove override">×</button></td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            ` : ''}

            <div class="fb-subhead-row">
              <span class="fb-subhead">Photo Log</span>
              <button type="button" class="btn btn-sm btn-secondary" data-add-row="photos">+ Add Photo Ref</button>
            </div>
            <div class="fb-table-wrap">
              <table class="fb-table mono">
                <thead>
                  <tr><th>PHOTO ID</th><th>DESCRIPTION &amp; LOCATION</th><th></th></tr>
                </thead>
                <tbody>
                  ${(lw.photos || []).map((r, i) => `
                    <tr>
                      <td><input class="fb-cell" data-arr="lineworkNotes.photos" data-idx="${i}" data-key="imgId" value="${escapeHtml(r.imgId)}" placeholder="IMG_0412" /></td>
                      <td><input class="fb-cell fb-cell-wide" data-arr="lineworkNotes.photos" data-idx="${i}" data-key="description" value="${escapeHtml(r.description)}" placeholder="Description &amp; nearby Pt#…" /></td>
                      <td><button type="button" class="sk-row-del" data-del-arr="lineworkNotes.photos" data-idx="${i}" aria-label="Remove photo ref">×</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <!-- SECTION 4: CONSTRUCTION STAKING / DESIGN REPORT LOG -->
        <section class="fb-section" id="fb-sec-4">
          ${sectionHead('sec4', isMagnet ? '4. CONSTRUCTION STAKING / DESIGN REPORT LOG' : '4. CONSTRUCTION STAKING / OFFSET NOTES', `${(st.entries || []).length} stakes`)}
          <div class="fb-sec-body ${collapsedSections.has('sec4') ? 'is-hidden' : ''}">
            <div class="fb-grid">
              ${isMagnet ? `
                <label class="fb-field">
                  <span>STAKE MODE</span>
                  <select class="fb-input mono" data-fb-path="staking.mode">
                    <option value="POINT" ${st.mode === 'POINT' ? 'selected' : ''}>POINT</option>
                    <option value="LINE" ${st.mode === 'LINE' ? 'selected' : ''}>LINE</option>
                    <option value="SURFACE" ${st.mode === 'SURFACE' ? 'selected' : ''}>SURFACE</option>
                    <option value="ROAD" ${st.mode === 'ROAD' ? 'selected' : ''}>ROAD</option>
                  </select>
                </label>
                <label class="fb-field fb-span-2">
                  <span>DESIGN FILE</span>
                  <input class="fb-input mono" data-fb-path="staking.designFile" value="${escapeHtml(st.designFile)}" placeholder="GRADING-PLAN.DWG" />
                </label>
              ` : ''}
              <label class="fb-field fb-span-2">
                <span>TASK</span>
                <input class="fb-input" data-fb-path="staking.task" value="${escapeHtml(st.task)}" placeholder="e.g. Building Pad Offset Stakes" />
              </label>
              <label class="fb-field">
                <span>STATION FROM</span>
                <input class="fb-input mono" data-fb-path="staking.staFrom" value="${escapeHtml(st.staFrom)}" placeholder="0+00" />
              </label>
              <label class="fb-field">
                <span>STATION TO</span>
                <input class="fb-input mono" data-fb-path="staking.staTo" value="${escapeHtml(st.staTo)}" placeholder="2+50" />
              </label>
            </div>

            <div class="fb-repeat-list" style="margin-top:12px;">
              ${(st.entries || []).map((e, i) => `
                <div class="fb-repeat-card">
                  <div class="fb-repeat-head">
                    <strong>Stake Entry #${i + 1}</strong>
                    <button type="button" class="btn btn-sm btn-danger" data-del-arr="staking.entries" data-idx="${i}">Remove</button>
                  </div>
                  <div class="fb-grid">
                    <label class="fb-field">
                      <span>STA</span>
                      <input class="fb-input mono" data-arr="staking.entries" data-idx="${i}" data-key="sta" value="${escapeHtml(e.sta)}" placeholder="0+40" />
                    </label>
                    <label class="fb-field">
                      <span>SIDE (LT / RT)</span>
                      <select class="fb-input mono" data-arr="staking.entries" data-idx="${i}" data-key="side">
                        <option value="LT" ${e.side === 'LT' ? 'selected' : ''}>LT</option>
                        <option value="RT" ${e.side === 'RT' ? 'selected' : ''}>RT</option>
                        <option value="CL" ${e.side === 'CL' ? 'selected' : ''}>CL</option>
                      </select>
                    </label>
                    <label class="fb-field">
                      <span>SET</span>
                      <select class="fb-input mono" data-arr="staking.entries" data-idx="${i}" data-key="setType">
                        <option value="HUB + TACK" ${e.setType === 'HUB + TACK' ? 'selected' : ''}>HUB + TACK</option>
                        <option value="LATH" ${e.setType === 'LATH' ? 'selected' : ''}>LATH</option>
                        <option value="HUB + LATH" ${e.setType === 'HUB + LATH' ? 'selected' : ''}>HUB + LATH</option>
                        <option value="NAIL" ${e.setType === 'NAIL' ? 'selected' : ''}>NAIL</option>
                      </select>
                    </label>
                    <label class="fb-field">
                      <span>OFFSET (ft)</span>
                      <input class="fb-input mono" data-arr="staking.entries" data-idx="${i}" data-key="offsetFt" value="${escapeHtml(e.offsetFt)}" placeholder="10.0" />
                    </label>
                    <label class="fb-field">
                      <span>OFFSET FROM</span>
                      <input class="fb-input" data-arr="staking.entries" data-idx="${i}" data-key="offsetFrom" value="${escapeHtml(e.offsetFrom)}" placeholder="BLDG N WALL" />
                    </label>
                    <label class="fb-field">
                      <span>CUT / FILL</span>
                      <select class="fb-input mono" data-arr="staking.entries" data-idx="${i}" data-key="cutFill">
                        <option value="CUT" ${e.cutFill === 'CUT' ? 'selected' : ''}>CUT</option>
                        <option value="FILL" ${e.cutFill === 'FILL' ? 'selected' : ''}>FILL</option>
                        <option value="GRADE" ${e.cutFill === 'GRADE' ? 'selected' : ''}>GRADE</option>
                      </select>
                    </label>
                    <label class="fb-field">
                      <span>AMT (ft)</span>
                      <input class="fb-input mono" data-arr="staking.entries" data-idx="${i}" data-key="cutFillAmt" value="${escapeHtml(e.cutFillAmt)}" placeholder="0.45" />
                    </label>
                    <label class="fb-field">
                      <span>TO (FG / INV / …)</span>
                      <input class="fb-input mono" data-arr="staking.entries" data-idx="${i}" data-key="toRef" value="${escapeHtml(e.toRef)}" placeholder="FG" />
                    </label>
                    <label class="fb-field fb-span-2">
                      <span>RESET / EXCEPTION NOTE</span>
                      <input class="fb-input" data-arr="staking.entries" data-idx="${i}" data-key="exceptionNote" value="${escapeHtml(e.exceptionNote)}" placeholder="Any field exception or reset note…" />
                    </label>
                    <label class="fb-field">
                      <span>NOTIFY</span>
                      <select class="fb-input mono" data-arr="staking.entries" data-idx="${i}" data-key="notifyWho">
                        <option value="PM" ${e.notifyWho === 'PM' ? 'selected' : ''}>PM</option>
                        <option value="GC" ${e.notifyWho === 'GC' ? 'selected' : ''}>GC</option>
                        <option value="PE" ${e.notifyWho === 'PE' ? 'selected' : ''}>PE</option>
                      </select>
                    </label>
                    <label class="fb-field">
                      <span>BEFORE</span>
                      <input class="fb-input" data-arr="staking.entries" data-idx="${i}" data-key="notifyBefore" value="${escapeHtml(e.notifyBefore)}" placeholder="digging footing" />
                    </label>
                  </div>
                </div>
              `).join('')}
            </div>
            <button type="button" class="btn btn-sm btn-secondary" data-add-row="stakingEntries">+ Add Stake Entry</button>
          </div>
        </section>

        <!-- SECTION 5: OFFICE EXPORT & SIGN-OFF -->
        <section class="fb-section" id="fb-sec-5">
          ${sectionHead('sec5', isMagnet ? '5. OFFICE EXPORT & SIGN-OFF (CIVIL 3D HANDOFF)' : 'SIGN-OFF')}
          <div class="fb-sec-body ${collapsedSections.has('sec5') ? 'is-hidden' : ''}">
            ${isMagnet ? `
              <div class="fb-grid" style="margin-bottom:12px;">
                <div class="fb-field fb-span-2">
                  <span>EXPORTED FORMATS</span>
                  <div class="fb-checks-row mono">
                    <label><input type="checkbox" data-fb-check="signOff.exportedDwg" ${so.exportedDwg ? 'checked' : ''} /> .DWG</label>
                    <label><input type="checkbox" data-fb-check="signOff.exportedDxf" ${so.exportedDxf ? 'checked' : ''} /> .DXF</label>
                    <label><input type="checkbox" data-fb-check="signOff.exportedPnezd" ${so.exportedPnezd ? 'checked' : ''} /> .PNEZD .CSV/.TXT</label>
                  </div>
                </div>
                <label class="fb-field">
                  <span>3D LINEWORK VERIFIED</span>
                  <select class="fb-input mono" data-fb-path="signOff.linework3dVerified">
                    <option value="Y" ${so.linework3dVerified === 'Y' ? 'selected' : ''}>Y</option>
                    <option value="N" ${so.linework3dVerified === 'N' ? 'selected' : ''}>N</option>
                  </select>
                </label>
                <label class="fb-field">
                  <span>JOB BACKED UP / UPLOADED</span>
                  <select class="fb-input mono" data-fb-path="signOff.backedUp">
                    <option value="Y" ${so.backedUp === 'Y' ? 'selected' : ''}>Y</option>
                    <option value="N" ${so.backedUp === 'N' ? 'selected' : ''}>N</option>
                  </select>
                </label>
              </div>
            ` : ''}
            <div class="fb-grid">
              <label class="fb-field">
                <span>SIGNED BY (INITIALS / NAME)</span>
                <input class="fb-input" data-fb-path="signOff.signedBy" value="${escapeHtml(so.signedBy)}" placeholder="Crew / PLS name" />
              </label>
              <label class="fb-field">
                <span>DATE</span>
                <input type="date" class="fb-input mono" data-fb-path="signOff.date" value="${escapeHtml(so.date)}" />
              </label>
              <label class="fb-field">
                <span>TIME</span>
                <input type="time" class="fb-input mono" data-fb-path="signOff.time" value="${escapeHtml(so.time)}" />
              </label>
            </div>
          </div>
        </section>
      </div>
    `;

    bindFieldBookEvents(host, project);
  }

  function setNestedField(path, value) {
    const parts = path.split('.');
    const fb = store.getFieldBook();
    const root = parts[0];
    if (parts.length === 2) {
      store.updateFieldBook({ [root]: { ...fb[root], [parts[1]]: value } });
    } else if (parts.length === 3) {
      store.updateFieldBook({
        [root]: {
          ...fb[root],
          [parts[1]]: { ...(fb[root]?.[parts[1]] || {}), [parts[2]]: value }
        }
      });
    }
    flashSaved();
  }

  function bindFieldBookEvents(host, project) {
    // Template switch
    host.querySelectorAll('[data-fb-template]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.updateFieldBook({ template: btn.getAttribute('data-fb-template') });
        draw();
      });
    });

    // Jump to Sketch tab
    host.querySelectorAll('[data-jump-sketch], #fb-go-sketch').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = 'sketch';
        draw();
      });
    });

    // Copy / Export / Print
    host.querySelector('#fb-copy-txt')?.addEventListener('click', async () => {
      const txt = formatFieldBookAscii(store.getFieldBook(), project);
      try {
        await navigator.clipboard.writeText(txt);
        toast('Field book sheet copied to clipboard');
      } catch {
        toast('Could not access clipboard — use Export .TXT');
      }
    });

    host.querySelector('#fb-export-txt')?.addEventListener('click', () => {
      const txt = formatFieldBookAscii(store.getFieldBook(), project);
      const slug = (project.jobNumber || 'field-book').replace(/[^a-zA-Z0-9_-]+/g, '');
      downloadText(`${slug}-field-notes.txt`, txt);
      toast('Exported field book .TXT');
    });

    host.querySelector('#fb-print')?.addEventListener('click', () => {
      window.print();
    });

    // Collapsible sections
    host.querySelectorAll('[data-toggle-sec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-toggle-sec');
        if (collapsedSections.has(id)) collapsedSections.delete(id);
        else collapsedSections.add(id);
        const body = btn.nextElementSibling;
        if (body) body.classList.toggle('is-hidden', collapsedSections.has(id));
        btn.setAttribute('aria-expanded', String(!collapsedSections.has(id)));
        const chev = btn.querySelector('.fb-chevron');
        if (chev) chev.textContent = collapsedSections.has(id) ? '▸' : '▾';
      });
    });

    // Auto-calculate differential leveling HI / Elev
    host.querySelector('#fb-calc-level')?.addEventListener('click', () => {
      const fb = store.getFieldBook();
      const computed = computeLevelingRows(fb.setup.levelRows || []);
      store.updateFieldBook({ setup: { levelRows: computed } });
      toast('HI & Elevations calculated');
      draw();
    });

    // Bind scalar text/select/date/time inputs (auto-save in place, zero focus loss!)
    host.querySelectorAll('[data-fb-path]').forEach((el) => {
      const path = el.getAttribute('data-fb-path');
      const evt = el.tagName === 'SELECT' || el.type === 'date' || el.type === 'time' ? 'change' : 'input';
      el.addEventListener(evt, (e) => setNestedField(path, e.target.value));
    });

    // Bind checkboxes
    host.querySelectorAll('[data-fb-check]').forEach((el) => {
      const path = el.getAttribute('data-fb-check');
      el.addEventListener('change', (e) => setNestedField(path, e.target.checked));
    });

    // Bind array cell inputs
    host.querySelectorAll('[data-arr]').forEach((el) => {
      const arrPath = el.getAttribute('data-arr');
      const idx = Number(el.getAttribute('data-idx'));
      const key = el.getAttribute('data-key');
      const evt = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evt, (e) => {
        const [sec, field] = arrPath.split('.');
        const fb = store.getFieldBook();
        const nextArr = (fb[sec][field] || []).map((row, i) =>
          i === idx ? { ...row, [key]: e.target.value } : row
        );
        store.updateFieldBook({ [sec]: { [field]: nextArr } });
        flashSaved();
      });
    });

    // Add repeatable rows
    host.querySelectorAll('[data-add-row]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.getAttribute('data-add-row');
        const fb = store.getFieldBook();
        if (kind === 'levelRows') {
          store.updateFieldBook({
            setup: { levelRows: [...(fb.setup.levelRows || []), { id: makeRowId('lvl'), pt: '', bs: '', hi: '', fs: '', elev: '', desc: '' }] }
          });
        } else if (kind === 'monuments') {
          store.updateFieldBook({
            boundary: {
              monuments: [
                ...(fb.boundary.monuments || []),
                {
                  id: makeRowId('mon'),
                  pt: '', action: 'FND', sizeType: '', cap: '', gradeAmt: '', gradeDir: 'ABOVE',
                  tie1Dist: '', tie1To: '', tie2Dist: '', tie2To: '', bearingDiff: '', notFoundAction: '', note: ''
                }
              ]
            }
          });
        } else if (kind === 'rangeEntries') {
          store.updateFieldBook({
            lineworkNotes: { rangeEntries: [...(fb.lineworkNotes.rangeEntries || []), { id: makeRowId('rng'), pts: '', code: '', strNum: '', every: '', pcPt: '' }] }
          });
        } else if (kind === 'manualEntries') {
          store.updateFieldBook({
            lineworkNotes: { manualEntries: [...(fb.lineworkNotes.manualEntries || []), { id: makeRowId('man'), pt: '', hr: '', code: '', offset: '', rodHeldOn: '', desc: '' }] }
          });
        } else if (kind === 'overrides') {
          store.updateFieldBook({
            lineworkNotes: { overrides: [...(fb.lineworkNotes.overrides || []), { id: makeRowId('ovr'), fromPt: '', toPt: '', reason: '' }] }
          });
        } else if (kind === 'photos') {
          store.updateFieldBook({
            lineworkNotes: { photos: [...(fb.lineworkNotes.photos || []), { id: makeRowId('pho'), imgId: '', description: '' }] }
          });
        } else if (kind === 'stakingEntries') {
          store.updateFieldBook({
            staking: {
              entries: [
                ...(fb.staking.entries || []),
                {
                  id: makeRowId('stk'),
                  sta: '', side: 'LT', setType: 'HUB + TACK', offsetFt: '', offsetFrom: '',
                  cutFill: 'CUT', cutFillAmt: '', toRef: 'FG', exceptionNote: '', notifyWho: 'PM', notifyBefore: ''
                }
              ]
            }
          });
        }
        draw();
      });
    });

    // Delete repeatable rows
    host.querySelectorAll('[data-del-arr]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const arrPath = btn.getAttribute('data-del-arr');
        const idx = Number(btn.getAttribute('data-idx'));
        const [sec, field] = arrPath.split('.');
        const fb = store.getFieldBook();
        const nextArr = (fb[sec][field] || []).filter((_, i) => i !== idx);
        store.updateFieldBook({ [sec]: { [field]: nextArr } });
        draw();
      });
    });
  }

  /* =========================================================
   * TAB 3: Quick Notes (Preserves existing CRUD cards & Pt links)
   * ========================================================= */
  function renderQuickNotes(host, project) {
    const q = search.trim().toLowerCase();
    const notes = (project.notes || []).filter((n) => {
      if (category !== 'All' && n.category !== category) return false;
      if (!q) return true;
      return (
        (n.title || '').toLowerCase().includes(q) ||
        (n.body || '').toLowerCase().includes(q) ||
        (n.station || '').toLowerCase().includes(q) ||
        (n.crew || '').toLowerCase().includes(q) ||
        String(n.pointRef ?? '').includes(q)
      );
    });

    const editNote = editingId ? project.notes.find((n) => n.id === editingId) : null;
    const pts = project.points || [];

    host.innerHTML = `
      <div class="module-toolbar">
        <div class="toolbar-left">
          <input class="input search-input" id="fn-search" type="search" placeholder="Search notes, station, Pt#…" value="${escapeHtml(search)}" />
          <div class="filter-pills" role="tablist" aria-label="Note category filter">
            ${['All', ...NOTE_CATEGORIES]
              .map(
                (cat) => `<button type="button" class="filter-pill ${category === cat ? 'active' : ''}" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`
              )
              .join('')}
          </div>
        </div>
        <button class="btn btn-primary" id="fn-new-btn" type="button">${formOpen && !editingId ? 'Close Form' : '+ Add Field Note'}</button>
      </div>

      ${formOpen ? `
        <form class="panel form-card" id="fn-form">
          <h3>${editNote ? 'Edit Field Note' : 'New Field Note'}</h3>
          <div class="form-grid">
            <label class="field field-span-2">
              <span>Title *</span>
              <input class="input" name="title" required value="${escapeHtml(editNote?.title || '')}" placeholder="e.g. Found 5/8\" rebar at NW corner" />
            </label>
            <label class="field">
              <span>Category</span>
              <select class="input" name="category">
                ${NOTE_CATEGORIES.map((c) => `<option value="${escapeHtml(c)}" ${editNote?.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
              </select>
            </label>
            <label class="field">
              <span>Point Ref</span>
              <select class="input" name="pointRef">
                <option value="">None</option>
                ${(() => {
                  const capped = pts.slice(0, 500);
                  const editRef = editNote?.pointRef;
                  const extra =
                    editRef !== null && editRef !== undefined && !capped.some((p) => Number(p.number) === Number(editRef))
                      ? pts.filter((p) => Number(p.number) === Number(editRef))
                      : [];
                  return [...extra, ...capped]
                    .map((p) => `<option value="${escapeHtml(p.number)}" ${Number(editRef) === Number(p.number) ? 'selected' : ''}>Pt ${escapeHtml(p.number)} — ${escapeHtml(p.code)}</option>`)
                    .join('');
                })()}
              </select>
            </label>
            <label class="field">
              <span>Station / Location</span>
              <input class="input" name="station" value="${escapeHtml(editNote?.station || '')}" placeholder="e.g. STA 1+25 or BM1" />
            </label>
            <label class="field">
              <span>Crew Member</span>
              <input class="input" name="crew" value="${escapeHtml(editNote?.crew || '')}" placeholder="Crew initials / name" />
            </label>
            <label class="field">
              <span>Weather</span>
              <input class="input" name="weather" value="${escapeHtml(editNote?.weather || '68°F Clear')}" placeholder="e.g. 68°F Clear" />
            </label>
            <label class="field field-span-full">
              <span>Notes / Observations *</span>
              <textarea class="input textarea" name="body" rows="3" required placeholder="Document instrument readings, monument condition, site hazards…">${escapeHtml(editNote?.body || '')}</textarea>
            </label>
          </div>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary" id="fn-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">${editNote ? 'Save Changes' : 'Save Note'}</button>
          </div>
        </form>
      ` : ''}

      <div class="notes-grid">
        ${notes.length === 0
          ? `<div class="empty-state">No field notes match your filter. Click <strong>+ Add Field Note</strong> to log one.</div>`
          : notes
              .map(
                (n) => `
            <article class="panel note-card">
              <div class="note-card-head">
                <div>
                  <span class="chip chip-cat">${escapeHtml(n.category)}</span>
                  ${n.station ? `<span class="chip">${escapeHtml(n.station)}</span>` : ''}
                  ${n.pointRef !== null && n.pointRef !== undefined
                    ? `<button type="button" class="pt-ref-btn" data-view-pt="${escapeHtml(n.pointRef)}">Pt ${escapeHtml(n.pointRef)} &raquo;</button>`
                    : ''}
                </div>
                <span class="muted-small">${escapeHtml(formatRelativeTime(n.createdAt))}</span>
              </div>
              <h3 class="note-title">${escapeHtml(n.title)}</h3>
              <p class="note-body">${escapeHtml(n.body)}</p>
              <div class="note-footer">
                <div class="note-meta">
                  <span>👷 ${escapeHtml(n.crew || '—')}</span>
                  ${n.weather ? `<span>🌤 ${escapeHtml(n.weather)}</span>` : ''}
                </div>
                <div class="card-actions">
                  <button type="button" class="btn btn-sm btn-secondary" data-edit="${escapeHtml(n.id)}">Edit</button>
                  <button type="button" class="btn btn-sm btn-danger" data-delete="${escapeHtml(n.id)}">Delete</button>
                </div>
              </div>
            </article>
          `
              )
              .join('')}
      </div>
    `;

    const searchInput = host.querySelector('#fn-search');
    searchInput?.addEventListener('input', (e) => {
      search = e.target.value;
      const pos = e.target.selectionStart;
      if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        searchDebounceTimer = null;
        if (destroyed || activeTab !== 'quick') return;
        renderQuickNotes(host, store.getActiveProject());
        const next = host.querySelector('#fn-search');
        if (next) {
          next.focus();
          try {
            next.setSelectionRange(pos, pos);
          } catch {
            // Ignore on unsupported input types
          }
        }
      }, 120);
    });

    host.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        category = btn.getAttribute('data-cat');
        renderQuickNotes(host, store.getActiveProject());
      });
    });

    host.querySelector('#fn-new-btn')?.addEventListener('click', () => {
      if (formOpen && !editingId) {
        formOpen = false;
      } else {
        editingId = null;
        formOpen = true;
      }
      renderQuickNotes(host, store.getActiveProject());
    });

    host.querySelector('#fn-cancel')?.addEventListener('click', () => {
      formOpen = false;
      editingId = null;
      renderQuickNotes(host, store.getActiveProject());
    });

    host.querySelector('#fn-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = {
        title: fd.get('title'),
        category: fd.get('category'),
        station: fd.get('station'),
        pointRef: fd.get('pointRef') === '' ? null : Number(fd.get('pointRef')),
        crew: fd.get('crew'),
        weather: fd.get('weather'),
        body: fd.get('body')
      };
      if (editingId) {
        store.updateNote(editingId, payload);
        toast('Field note updated');
      } else {
        store.addNote(payload);
        toast('Field note added');
      }
      formOpen = false;
      editingId = null;
      draw();
    });

    host.querySelectorAll('[data-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        editingId = btn.getAttribute('data-edit');
        formOpen = true;
        renderQuickNotes(host, store.getActiveProject());
      });
    });

    host.querySelectorAll('[data-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-delete');
        store.deleteNote(id);
        if (editingId === id) {
          editingId = null;
          formOpen = false;
        }
        toast('Field note deleted');
        draw();
      });
    });

    host.querySelectorAll('[data-view-pt]').forEach((btn) => {
      btn.addEventListener('click', () => openViewer(Number(btn.getAttribute('data-view-pt'))));
    });
  }

  draw();

  return () => {
    destroyed = true;
    if (searchDebounceTimer) {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
    if (flashTimer) {
      clearTimeout(flashTimer);
      flashTimer = null;
    }
    cleanupSketch();
  };
}
