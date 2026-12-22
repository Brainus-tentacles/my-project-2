import {
  escapeHtml,
  formatRelativeTime,
  parseGeoJson,
  serializeCsvPoints,
  serializeGeoJson
} from '../geo.js';
import {
  CAD_ACCEPT_ATTR,
  SAMPLE_CSV,
  SAMPLE_DXF,
  SAMPLE_LANDXML,
  parseCadOrSurveyFile,
  serializeAutoCadScript,
  serializeDxf,
  serializeTxtPoints,
  summarizeEntityCounts
} from '../cadFormats.js';
import {
  SAMPLE_MXL,
  SAMPLE_RW5,
  buildProjectCodeLibrary,
  serializeCivil3dDescKeysCsv,
  serializeCivil3dFbkEnhanced,
  serializeCivil3dFigurePrefixCsv,
  serializeCivil3dLandXmlEnhanced,
  serializeMagnetCodeLibraryMxl,
  serializeMagnetF2fPoints,
  serializeMagnetRawRw5,
  translateF2fCodes
} from '../integrations.js';
import { exportDwgFile, parseDwgFile } from '../dwgBridge.js';
import {
  DEFAULT_ONEDRIVE_FOLDER,
  buildOneDriveAuthUrl,
  backupProjectToOneDrive,
  createOneDriveShareLink,
  deleteOneDriveFile,
  disconnectOneDrive,
  downloadOneDriveFile,
  fetchMicrosoftProfile,
  formatFileSize,
  getDefaultRedirectUri,
  getValidOneDriveToken,
  isLocalFolderPickerSupported,
  isOneDriveConnected,
  listLocalFolderFiles,
  listOneDriveFiles,
  normalizeOneDriveFolderPath,
  saveFileToLocalFolder,
  uploadOneDriveFile
} from '../onedrive.js';
import { PLATFORM_META, getPlatformInfo, saveDeviceLabel } from '../platform.js';
import {
  DEFAULT_FIREBASE_VAPID_KEY,
  DEFAULT_FIREBASE_WORKSPACE_ID,
  isFcmConfigReady,
  isFirebaseConfigValid,
  normalizeWorkspaceId,
  parseFirebaseConfigInput
} from '../firebase.js';
import {
  DEFAULT_SUPABASE_BUCKET,
  DEFAULT_SUPABASE_PREFIX,
  SUPABASE_SUBFOLDERS,
  buildSupabasePolicySql,
  createSupabaseShareUrl,
  deleteSupabaseFile,
  downloadSupabaseFile,
  isSupabaseConfigValid,
  listSupabaseFiles,
  normalizeSupabaseBucket,
  normalizeSupabaseSubfolder,
  normalizeSupabaseUrl,
  testSupabaseStorage,
  uploadSupabaseFile
} from '../supabaseStorage.js';

function triggerDownload(filename, content, mimeType) {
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

function safeSlug(name) {
  return String(name || 'project')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'project';
}

export function renderImportExport(container, { store, openViewer, toast, autoSync = null, firebaseClient = null, initialTab = 'general' }) {
  let activeTab =
    initialTab === 'magnet' ||
    initialTab === 'civil3d' ||
    initialTab === 'onedrive' ||
    initialTab === 'firebase' ||
    initialTab === 'supabase'
      ? initialTab
      : 'general';
  let pasteText = '';
  let pointFormat = 'auto';
  let exportOrder = 'pnezd';
  let magnetOrder = 'pnezd';
  let busyMessage = '';
  let preview = null;
  let translatorInput = '500,5080.00,5060.00,413.20,EOP1 ST\n501,5082.50,5110.00,413.50,EOP1\n502,5085.00,5165.00,413.90,EOP1 END\n503,5100.00,5100.00,414.00,BLDG1 ST\n504,5100.00,5140.00,414.00,BLDG1\n505,5128.00,5140.00,414.00,BLDG1 CLOSE';
  let translatorOutput = '';

  // OneDrive UI state
  let odCurrentPath = normalizeOneDriveFolderPath(store.getOneDriveConfig().folderPath || DEFAULT_ONEDRIVE_FOLDER);
  let odFiles = [];
  let odLoaded = false;
  let odLoading = false;
  let odError = '';
  let odBusyText = '';
  let odLocalDirHandle = autoSync?.getLocalDirHandle?.() || null;
  let odLocalFiles = [];
  let odLocalSubfolder = '';
  let odShowSetup = !isOneDriveConnected();

  // Firebase UI state (Firestore Sync, Auth & FCM Messaging)
  let fbShowSetup = !isFirebaseConfigValid(store.getFirebaseConfig());
  let fbSnippetText = '';
  let fbBusyText = '';
  let fbError = '';
  let fbTestResult = null;
  let fbAuthEmail = store.getFirebaseConfig().accountEmail || '';
  let fbAuthName = store.getState().senderIdentity || store.getFirebaseConfig().accountName || '';
  let fbFcmDevices = [];
  let fbFcmDevicesLoaded = false;
  let fbFcmBusy = false;
  let fbFcmError = '';

  // Supabase Storage UI state
  let sbShowSetup = !isSupabaseConfigValid(store.getSupabaseConfig());
  let sbShowSql = false;
  let sbSubfolder = '';
  let sbFiles = [];
  let sbLoaded = false;
  let sbLoading = false;
  let sbBusyText = '';
  let sbError = '';
  let sbTestResult = null;
  let destroyed = false;

  const unsubFirebaseStatus = firebaseClient?.subscribeStatus
    ? firebaseClient.subscribeStatus((st) => {
        if (destroyed) return;
        if (st.user) {
          const cur = store.getFirebaseConfig();
          if (cur.accountEmail !== st.user.email || cur.accountName !== st.user.displayName) {
            store.updateFirebaseConfig({
              accountEmail: st.user.email || '',
              accountName: st.user.displayName || ''
            });
          }
        }
        if (activeTab === 'firebase') {
          const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
          if (
            activeEl &&
            container.contains(activeEl) &&
            (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT')
          ) {
            return;
          }
          draw();
        }
      })
    : null;

  function markFieldBookExport(flagKey) {
    const fb = store.getFieldBook();
    if (!fb) return;
    store.updateFieldBook({
      signOff: {
        ...fb.signOff,
        [flagKey]: true
      }
    });
  }

  function parseTextInput(rawText, filename = '') {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) {
      preview = null;
      draw();
      return;
    }

    const lower = filename.toLowerCase();
    const looksJson = lower.endsWith('.json') || lower.endsWith('.geojson') || trimmed.startsWith('{');

    if (looksJson) {
      try {
        const obj = JSON.parse(trimmed);
        if (obj.format === 'fieldops-project-bundle' && obj.project) {
          preview = {
            kind: 'bundle',
            filename: filename || 'backup.json',
            label: `Full Project Backup: ${obj.project.name || 'Unnamed'}`,
            points: obj.project.points || [],
            linework: obj.project.linework || [],
            cadEntities: obj.project.cadEntities || [],
            cadLayers: obj.project.cadLayers || [],
            codes: [],
            metadata: { format: 'FieldOps Backup JSON', version: 'v1', units: '' },
            bundle: obj,
            errors: []
          };
          draw();
          return;
        }
      } catch {
        // Fall through to GeoJSON
      }

      const gj = parseGeoJson(trimmed);
      preview = {
        kind: 'geojson',
        filename: filename || 'data.geojson',
        label: filename || 'GeoJSON FeatureCollection',
        points: gj.points,
        linework: gj.linework,
        cadEntities: [],
        cadLayers: [],
        codes: [],
        metadata: { format: 'GeoJSON', version: 'RFC 7946', units: '' },
        errors: gj.errors
      };
      draw();
      return;
    }

    const parsed = parseCadOrSurveyFile({
      name: filename,
      text: trimmed,
      pointFormat
    });
    preview = {
      kind: parsed.kind || 'cad',
      filename: filename || 'pasted-data',
      label: filename || parsed.metadata?.format || 'Survey / CAD Data',
      points: parsed.points || [],
      linework: parsed.linework || [],
      cadEntities: parsed.cadEntities || [],
      cadLayers: parsed.cadLayers || [],
      codes: parsed.codes || [],
      metadata: parsed.metadata || {},
      thumbnailDataUrl: parsed.thumbnailDataUrl || null,
      errors: parsed.errors || []
    };
    draw();
  }

  async function handleFile(file) {
    if (!file) return;
    const lower = file.name.toLowerCase();

    if (lower.endsWith('.dwg')) {
      busyMessage = `Decoding binary AutoCAD DWG (${file.name})…`;
      draw();
      try {
        const buf = await file.arrayBuffer();
        const parsed = await parseDwgFile(buf, file.name);
        preview = {
          kind: 'dwg',
          filename: file.name,
          label: `${file.name} (${parsed.metadata?.version || 'DWG'})`,
          points: parsed.points || [],
          linework: parsed.linework || [],
          cadEntities: parsed.cadEntities || [],
          cadLayers: parsed.cadLayers || [],
          codes: [],
          metadata: parsed.metadata || {},
          thumbnailDataUrl: parsed.thumbnailDataUrl || null,
          errors: parsed.errors || []
        };
        toast(`Inspected ${file.name}`);
      } catch (err) {
        toast(`Could not read DWG: ${err.message}`);
      } finally {
        busyMessage = '';
        draw();
      }
      return;
    }

    try {
      busyMessage = `Loading ${file.name}…`;
      draw();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (destroyed) return;
      const content = await file.text();
      if (destroyed) return;
      busyMessage = '';
      pasteText = content.length <= 40000 ? content : '';
      activeTab = 'general';
      parseTextInput(content, file.name);
      toast(`Loaded ${file.name}`);
    } catch {
      busyMessage = '';
      if (!destroyed) {
        draw();
        toast('Could not read file');
      }
    }
  }

  function commitPreview(goToViewer = false) {
    if (!preview) return;
    if (preview.kind === 'code-library') {
      const fb = store.getFieldBook();
      const summaryCodes = (preview.codes || []).map((c) => c.code).join(', ');
      store.updateFieldBook({
        header: { codeLib: preview.filename || fb.header.codeLib },
        lineworkNotes: { quickCodes: summaryCodes || fb.lineworkNotes.quickCodes }
      });
      toast(`Synced ${preview.codes.length} codes from ${preview.filename} into Field Book`);
      preview = null;
      draw();
      return;
    }

    if (preview.kind === 'bundle' && preview.bundle) {
      store.importProjectBundle(preview.bundle);
      toast('Project backup imported & set active');
    } else {
      const res = store.bulkImportData({
        points: preview.points,
        linework: preview.linework,
        cadEntities: preview.cadEntities,
        cadLayers: preview.cadLayers,
        cadOverlay:
          preview.cadEntities.length > 0 || preview.thumbnailDataUrl
            ? {
                filename: preview.filename || preview.label,
                format: preview.metadata?.format || 'CAD',
                version: preview.metadata?.version || '',
                units: preview.metadata?.units || '',
                thumbnailDataUrl: preview.thumbnailDataUrl || null
              }
            : null
      });
      toast(
        `Imported ${res.addedPoints} new pts, ${res.updatedPoints} updated, ${res.addedLinework} lines, ${res.addedEntities} CAD ent`
      );
    }
    pasteText = '';
    preview = null;
    if (goToViewer) {
      openViewer(null);
    } else {
      draw();
    }
  }

  function draw() {
    if (destroyed) return;
    const project = store.getActiveProject();
    const fb = project ? store.getFieldBook() : null;
    const slug = project ? safeSlug(project.name) : 'project';

    container.innerHTML = `
      <div class="ie-top-bar">
        <div class="subtab-bar" role="tablist" aria-label="Import / Export mode">
          <button type="button" role="tab" aria-selected="${activeTab === 'general'}" class="subtab-btn ${activeTab === 'general' ? 'active' : ''}" data-ie-tab="general">⇄ All Formats</button>
          <button type="button" role="tab" aria-selected="${activeTab === 'magnet'}" class="subtab-btn ${activeTab === 'magnet' ? 'active' : ''}" data-ie-tab="magnet">📡 Topcon MAGNET Field</button>
          <button type="button" role="tab" aria-selected="${activeTab === 'civil3d'}" class="subtab-btn ${activeTab === 'civil3d' ? 'active' : ''}" data-ie-tab="civil3d">📐 Autodesk Civil 3D</button>
          <button type="button" role="tab" aria-selected="${activeTab === 'firebase'}" class="subtab-btn ${activeTab === 'firebase' ? 'active' : ''}" data-ie-tab="firebase">🔥 Firebase</button>
          <button type="button" role="tab" aria-selected="${activeTab === 'supabase'}" class="subtab-btn ${activeTab === 'supabase' ? 'active' : ''}" data-ie-tab="supabase">⚡ Supabase</button>
          <button type="button" role="tab" aria-selected="${activeTab === 'onedrive'}" class="subtab-btn ${activeTab === 'onedrive' ? 'active' : ''}" data-ie-tab="onedrive">☁ OneDrive</button>
        </div>
        ${project
          ? `<span class="chip">${escapeHtml(project.points.length)} pts • ${escapeHtml(project.linework.length)} lines</span>`
          : `<span class="chip">No active project</span>`}
      </div>
      <div id="ie-tab-body"></div>
    `;

    container.querySelectorAll('[data-ie-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.getAttribute('data-ie-tab');
        draw();
      });
    });

    const host = container.querySelector('#ie-tab-body');
    if (activeTab === 'firebase') {
      renderFirebaseTab(host, project, fb, slug);
      return;
    }
    if (activeTab === 'supabase') {
      renderSupabaseTab(host, project, fb, slug);
      return;
    }

    if (!project) {
      host.innerHTML = `<div class="empty-state">Select or create a project first — open <strong>🔥 Firebase</strong> to sync your crew workspace, or <strong>⚡ Supabase</strong> / <strong>☁ OneDrive</strong> to import a saved project file.</div>`;
      return;
    }

    if (activeTab === 'magnet') {
      renderMagnetTab(host, project, fb, slug);
    } else if (activeTab === 'civil3d') {
      renderCivil3dTab(host, project, fb, slug);
    } else if (activeTab === 'onedrive') {
      renderOneDriveTab(host, project, fb, slug);
    } else {
      renderGeneralTab(host, project, fb, slug);
    }
  }

  /* =========================================================
   * TAB 1: All Formats (AutoCAD, Civil 3D, MAGNET & Survey)
   * ========================================================= */
  function renderGeneralTab(host, project, fb, slug) {
    const cadCount = (project.cadEntities || []).length;
    const entityBreakdown = preview ? summarizeEntityCounts(preview.cadEntities) : {};
    const breakdownEntries = Object.entries(entityBreakdown);
    const canImport =
      preview &&
      (preview.points.length > 0 ||
        preview.linework.length > 0 ||
        preview.cadEntities.length > 0 ||
        (preview.codes || []).length > 0 ||
        Boolean(preview.thumbnailDataUrl));

    host.innerHTML = `
      <div class="ie-grid">
        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>Import AutoCAD, Civil 3D, MAGNET &amp; Survey Files</h3>
              <p class="panel-sub">Load into <strong>${escapeHtml(project.name)}</strong></p>
              <div class="format-badge-row">
                <span class="chip">.DWG</span>
                <span class="chip">.DXF</span>
                <span class="chip">LandXML .XML</span>
                <span class="chip">.FBK</span>
                <span class="chip">.RW5 / .RAW</span>
                <span class="chip">.MXL</span>
                <span class="chip">.SCR</span>
                <span class="chip">.TXT / .CSV</span>
                <span class="chip">.GeoJSON</span>
              </div>
            </div>
          </div>

          <div class="dropzone" id="ie-dropzone" tabindex="0" role="button" aria-label="Upload CAD or survey file">
            <div class="dropzone-icon">⬆</div>
            <div><strong>Drop .dwg, .dxf, .xml, .fbk, .rw5, .raw, .mxl, .scr, .txt, .csv, or .geojson here</strong></div>
            <div class="muted-small">Auto-links Topcon MAGNET (ST/END/CLOSE) &amp; Civil 3D (B/E/CLS) linework codes</div>
            <input id="ie-file-input" type="file" accept="${CAD_ACCEPT_ATTR}" hidden />
          </div>

          ${busyMessage
            ? `<div class="busy-banner"><span class="spinner"></span> ${escapeHtml(busyMessage)}</div>`
            : ''}

          <div class="ie-options-row">
            <label class="inline-field">
              <span>TXT/CSV Column Order:</span>
              <select id="ie-pt-fmt" class="input input-sm">
                <option value="auto" ${pointFormat === 'auto' ? 'selected' : ''}>Auto-detect</option>
                <option value="pnezd" ${pointFormat === 'pnezd' ? 'selected' : ''}>PNEZD (Pt, N, E, Z, Desc)</option>
                <option value="penzd" ${pointFormat === 'penzd' ? 'selected' : ''}>PENZD (Pt, E, N, Z, Desc)</option>
                <option value="nez" ${pointFormat === 'nez' ? 'selected' : ''}>NEZ (N, E, Z, Desc)</option>
                <option value="enz" ${pointFormat === 'enz' ? 'selected' : ''}>ENZ (E, N, Z, Desc)</option>
              </select>
            </label>
          </div>

          <div class="ie-paste-head">
            <label for="ie-paste" class="field-label">Or paste DXF / LandXML / RW5 / MXL / FBK / TXT:</label>
            <div class="sample-btns">
              <button type="button" class="btn btn-sm btn-secondary" id="ie-sample-csv">TXT</button>
              <button type="button" class="btn btn-sm btn-secondary" id="ie-sample-rw5">RW5</button>
              <button type="button" class="btn btn-sm btn-secondary" id="ie-sample-mxl">MXL</button>
              <button type="button" class="btn btn-sm btn-secondary" id="ie-sample-dxf">DXF</button>
              <button type="button" class="btn btn-sm btn-secondary" id="ie-sample-xml">LandXML</button>
            </div>
          </div>
          <textarea id="ie-paste" class="input textarea mono" rows="5" placeholder="Paste DXF, LandXML, RW5/RAW, MXL code list, FBK, SCR, or PNEZD/PENZD points…">${escapeHtml(pasteText)}</textarea>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary" id="ie-clear-btn">Clear</button>
            <button type="button" class="btn btn-primary" id="ie-parse-btn">Preview Data</button>
          </div>

          ${preview ? `
            <div class="preview-box">
              <div class="preview-head">
                <div>
                  <strong>${escapeHtml(preview.label)}</strong>
                  <div class="muted-small">${escapeHtml(preview.metadata?.format || '')}${preview.metadata?.version ? ` • ${escapeHtml(preview.metadata.version)}` : ''}${preview.metadata?.units ? ` • ${escapeHtml(preview.metadata.units)}` : ''}</div>
                </div>
                <span class="chip">
                  ${preview.kind === 'code-library'
                    ? `${(preview.codes || []).length} codes`
                    : `${preview.points.length} pts • ${preview.linework.length} lines • ${preview.cadEntities.length} CAD ent`}
                </span>
              </div>

              ${breakdownEntries.length > 0 ? `
                <div class="format-badge-row">
                  ${breakdownEntries.map(([t, c]) => `<span class="chip chip-cat">${escapeHtml(t)}: ${escapeHtml(c)}</span>`).join('')}
                  ${preview.cadLayers.length > 0 ? `<span class="chip">${preview.cadLayers.length} layers</span>` : ''}
                </div>
              ` : ''}

              ${preview.thumbnailDataUrl ? `
                <div class="dwg-thumb-box">
                  <div class="muted-small">Extracted Embedded AutoCAD Thumbnail:</div>
                  <img src="${preview.thumbnailDataUrl}" alt="Embedded DWG Thumbnail" class="dwg-thumb-img" />
                </div>
              ` : ''}

              ${preview.errors.length > 0
                ? `<div class="error-list">${preview.errors.slice(0, 5).map((err) => `<div>⚠ ${escapeHtml(err)}</div>`).join('')}</div>`
                : ''}

              ${preview.kind === 'code-library' && (preview.codes || []).length > 0 ? `
                <div class="format-badge-row">
                  ${preview.codes.slice(0, 12).map((c) => `<span class="chip chip-cat">${escapeHtml(c.code)} (${escapeHtml(c.layer)})</span>`).join('')}
                </div>
              ` : ''}

              ${preview.points.length > 0 ? `
                <div class="table-wrap preview-table-wrap">
                  <table class="data-table">
                    <thead><tr><th>Pt#</th><th>Northing</th><th>Easting</th><th>Elev</th><th>Code</th><th>Layer</th></tr></thead>
                    <tbody>
                      ${preview.points
                        .slice(0, 6)
                        .map(
                          (p) => `<tr>
                            <td><strong>${escapeHtml(p.number)}</strong></td>
                            <td class="mono">${Number(p.northing).toFixed(2)}</td>
                            <td class="mono">${Number(p.easting).toFixed(2)}</td>
                            <td class="mono">${Number(p.elevation || 0).toFixed(2)}</td>
                            <td>${escapeHtml(p.code)}</td>
                            <td><span class="chip">${escapeHtml(p.layer)}</span></td>
                          </tr>`
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>
                ${preview.points.length > 6 ? `<div class="muted-small">+ ${preview.points.length - 6} more points…</div>` : ''}
              ` : ''}

              ${canImport ? `
                <div class="form-actions">
                  <button type="button" class="btn btn-secondary" id="ie-confirm-btn">
                    ${preview.kind === 'bundle'
                      ? 'Import as New Project'
                      : preview.kind === 'code-library'
                        ? 'Sync Codes to Field Book'
                        : `Import into ${escapeHtml(project.jobNumber || 'Project')}`}
                  </button>
                  ${preview.kind !== 'code-library' ? `
                    <button type="button" class="btn btn-primary" id="ie-confirm-view-btn">
                      Import &amp; Open Viewer &raquo;
                    </button>
                  ` : ''}
                </div>
              ` : ''}
            </div>
          ` : ''}
        </section>

        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>Export AutoCAD, Civil 3D, MAGNET &amp; Survey Files</h3>
              <p class="panel-sub">${escapeHtml(project.name)} — ${project.points.length} pts, ${project.linework.length} linework, ${cadCount} CAD entities.</p>
            </div>
          </div>

          <div class="export-list">
            <div class="export-row">
              <div>
                <strong>AutoCAD Drawing (.dwg)</strong>
                <p class="muted-small">Tries browser WASM DWG write; falls back to lossless .DXF if unavailable</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="exp-dwg">Export .dwg</button>
            </div>

            <div class="export-row">
              <div>
                <strong>AutoCAD DXF (.dxf)</strong>
                <p class="muted-small">AC1015 DXF for AutoCAD, Civil 3D &amp; MAGNET Field Map View</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="exp-dxf">Download .dxf</button>
            </div>

            <div class="export-row">
              <div>
                <strong>Civil 3D LandXML (.xml)</strong>
                <p class="muted-small">LandXML 1.2 with Units, CoordSys, CgPoints, PlanFeatures &amp; Parcels</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="exp-xml">Download .xml</button>
            </div>

            <div class="export-row">
              <div>
                <strong>Civil 3D Field Book (.fbk)</strong>
                <p class="muted-small">Setup metadata, NEZ records &amp; BEG/CONT/CLOSE/END figures</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="exp-fbk">Download .fbk</button>
            </div>

            <div class="export-row">
              <div>
                <strong>Topcon MAGNET F2F &amp; Raw (.rw5 / .mxl)</strong>
                <p class="muted-small">Raw observation log or MAGNET XML code library</p>
              </div>
              <div class="export-btns">
                <button type="button" class="btn btn-sm btn-secondary" id="exp-rw5">.rw5</button>
                <button type="button" class="btn btn-sm btn-secondary" id="exp-mxl">.mxl</button>
              </div>
            </div>

            <div class="export-row">
              <div>
                <strong>AutoCAD Script (.scr)</strong>
                <p class="muted-small">Runnable command script (-LAYER, POINT, PLINE, ZOOM E)</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="exp-scr">Download .scr</button>
            </div>

            <div class="export-row">
              <div>
                <strong>Civil 3D / MAGNET Point File (.txt)</strong>
                <p class="muted-small">
                  <select id="exp-txt-order" class="input input-xs">
                    <option value="pnezd" ${exportOrder === 'pnezd' ? 'selected' : ''}>PNEZD (comma)</option>
                    <option value="penzd" ${exportOrder === 'penzd' ? 'selected' : ''}>PENZD (comma)</option>
                    <option value="pnezd-tab" ${exportOrder === 'pnezd-tab' ? 'selected' : ''}>PNEZD (tab)</option>
                    <option value="penzd-space" ${exportOrder === 'penzd-space' ? 'selected' : ''}>PENZD (space)</option>
                  </select>
                </p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="exp-txt">Download .txt</button>
            </div>

            <div class="export-row">
              <div>
                <strong>CSV Point File (.csv)</strong>
                <p class="muted-small">Standard PNEZD spreadsheet format</p>
              </div>
              <div class="export-btns">
                <button type="button" class="btn btn-sm btn-secondary" id="exp-csv-copy">Copy</button>
                <button type="button" class="btn btn-sm btn-primary" id="exp-csv">Download .csv</button>
              </div>
            </div>

            <div class="export-row">
              <div>
                <strong>GeoJSON (.geojson) &amp; Backup (.json)</strong>
                <p class="muted-small">GIS FeatureCollection or full FieldOps project snapshot</p>
              </div>
              <div class="export-btns">
                <button type="button" class="btn btn-sm btn-secondary" id="exp-geojson">.geojson</button>
                <button type="button" class="btn btn-sm btn-secondary" id="exp-json">.json</button>
              </div>
            </div>
          </div>

          <div class="panel-divider"></div>
          <div class="ie-quick-actions">
            <button type="button" class="btn btn-secondary" id="ie-view-btn">Open Plot in Viewer &raquo;</button>
            <button type="button" class="btn btn-danger" id="ie-reset-btn">Clear Local Data</button>
          </div>
        </section>
      </div>
    `;

    const dropzone = host.querySelector('#ie-dropzone');
    const fileInput = host.querySelector('#ie-file-input');

    dropzone?.addEventListener('click', () => fileInput?.click());
    dropzone?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput?.click();
      }
    });
    fileInput?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) handleFile(f);
      e.target.value = '';
    });

    dropzone?.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone?.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      handleFile(e.dataTransfer?.files?.[0]);
    });

    host.querySelector('#ie-pt-fmt')?.addEventListener('change', (e) => {
      pointFormat = e.target.value;
      if (pasteText.trim()) parseTextInput(pasteText, preview?.filename || '');
    });

    host.querySelector('#exp-txt-order')?.addEventListener('change', (e) => {
      exportOrder = e.target.value;
    });

    const paste = host.querySelector('#ie-paste');
    paste?.addEventListener('input', (e) => {
      pasteText = e.target.value;
    });

    host.querySelector('#ie-sample-csv')?.addEventListener('click', () => {
      pasteText = SAMPLE_CSV;
      parseTextInput(pasteText, 'sample-topo.txt');
    });
    host.querySelector('#ie-sample-rw5')?.addEventListener('click', () => {
      pasteText = SAMPLE_RW5;
      parseTextInput(pasteText, 'sample-magnet.rw5');
    });
    host.querySelector('#ie-sample-mxl')?.addEventListener('click', () => {
      pasteText = SAMPLE_MXL;
      parseTextInput(pasteText, 'sample-codes.mxl');
    });
    host.querySelector('#ie-sample-dxf')?.addEventListener('click', () => {
      pasteText = SAMPLE_DXF;
      parseTextInput(pasteText, 'sample-site-plan.dxf');
    });
    host.querySelector('#ie-sample-xml')?.addEventListener('click', () => {
      pasteText = SAMPLE_LANDXML;
      parseTextInput(pasteText, 'sample-surface.xml');
    });

    host.querySelector('#ie-clear-btn')?.addEventListener('click', () => {
      pasteText = '';
      preview = null;
      draw();
    });

    host.querySelector('#ie-parse-btn')?.addEventListener('click', () => {
      pasteText = paste?.value || '';
      parseTextInput(pasteText, 'pasted-data');
    });

    host.querySelector('#ie-confirm-btn')?.addEventListener('click', () => commitPreview(false));
    host.querySelector('#ie-confirm-view-btn')?.addEventListener('click', () => commitPreview(true));

    // Exports (auto-check Field Book Section 5 sign-off checkboxes!)
    host.querySelector('#exp-dwg')?.addEventListener('click', async () => {
      busyMessage = 'Preparing AutoCAD DWG export…';
      draw();
      try {
        const res = await exportDwgFile(project, slug);
        if (res.kind === 'dwg') {
          triggerDownload(res.filename, new Blob([res.bytes], { type: 'application/acad' }));
          markFieldBookExport('exportedDwg');
          toast(`Downloaded binary ${res.filename}`);
        } else {
          triggerDownload(res.filename, res.text, 'application/dxf');
          markFieldBookExport('exportedDxf');
          toast(res.reason);
        }
      } finally {
        busyMessage = '';
        draw();
      }
    });

    host.querySelector('#exp-dxf')?.addEventListener('click', () => {
      triggerDownload(`${slug}.dxf`, serializeDxf(project), 'application/dxf');
      markFieldBookExport('exportedDxf');
      toast('Downloaded AutoCAD .dxf (marked in Field Book)');
    });

    host.querySelector('#exp-xml')?.addEventListener('click', () => {
      triggerDownload(`${slug}.xml`, serializeCivil3dLandXmlEnhanced(project, fb), 'application/xml');
      toast('Downloaded Civil 3D LandXML 1.2 .xml');
    });

    host.querySelector('#exp-fbk')?.addEventListener('click', () => {
      triggerDownload(`${slug}.fbk`, serializeCivil3dFbkEnhanced(project, fb), 'text/plain;charset=utf-8');
      toast('Downloaded Civil 3D Field Book .fbk');
    });

    host.querySelector('#exp-rw5')?.addEventListener('click', () => {
      triggerDownload(`${slug}.rw5`, serializeMagnetRawRw5(project, fb), 'text/plain;charset=utf-8');
      toast('Downloaded Topcon MAGNET Raw .rw5');
    });

    host.querySelector('#exp-mxl')?.addEventListener('click', () => {
      triggerDownload(`${slug}.mxl`, serializeMagnetCodeLibraryMxl(project, { layerPrefix: fb.header.activeLayerPrefix, units: fb.header.units }), 'application/xml');
      toast('Downloaded Topcon MAGNET Code Library .mxl');
    });

    host.querySelector('#exp-scr')?.addEventListener('click', () => {
      triggerDownload(`${slug}.scr`, serializeAutoCadScript(project), 'text/plain;charset=utf-8');
      toast('Downloaded AutoCAD Script .scr');
    });

    host.querySelector('#exp-txt')?.addEventListener('click', () => {
      const order = exportOrder.startsWith('penzd') ? 'penzd' : 'pnezd';
      const delimiter = exportOrder.endsWith('-tab') ? '\t' : exportOrder.endsWith('-space') ? ' ' : ',';
      const content = serializeTxtPoints(project.points, { delimiter, order, includeHeader: true });
      triggerDownload(`${slug}-${order}.txt`, content, 'text/plain;charset=utf-8');
      markFieldBookExport('exportedPnezd');
      toast(`Downloaded ${order.toUpperCase()} .txt (marked in Field Book)`);
    });

    host.querySelector('#exp-csv')?.addEventListener('click', () => {
      triggerDownload(`${slug}-points.csv`, serializeCsvPoints(project.points), 'text/csv;charset=utf-8');
      markFieldBookExport('exportedPnezd');
      toast('Downloaded CSV point file (marked in Field Book)');
    });

    host.querySelector('#exp-csv-copy')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(serializeCsvPoints(project.points));
        toast('CSV copied to clipboard');
      } catch {
        toast('Clipboard unavailable — use Download');
      }
    });

    host.querySelector('#exp-geojson')?.addEventListener('click', () => {
      triggerDownload(`${slug}.geojson`, JSON.stringify(serializeGeoJson(project), null, 2), 'application/geo+json');
      toast('Downloaded GeoJSON');
    });

    host.querySelector('#exp-json')?.addEventListener('click', () => {
      triggerDownload(`${slug}-backup.json`, JSON.stringify(store.exportProjectBundle(project.id), null, 2), 'application/json');
      toast('Downloaded project backup JSON');
    });

    host.querySelector('#ie-view-btn')?.addEventListener('click', () => openViewer(null));

    host.querySelector('#ie-reset-btn')?.addEventListener('click', () => {
      store.resetDemoData();
      pasteText = '';
      preview = null;
      toast('Local data cleared — ready for manual entry');
      draw();
    });
  }

  /* =========================================================
   * TAB 2: Topcon MAGNET Field Integration Hub
   * ========================================================= */
  function renderMagnetTab(host, project, fb, slug) {
    const h = fb.header || {};
    const codes = buildProjectCodeLibrary(project);

    host.innerHTML = `
      <div class="ie-grid">
        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>Topcon MAGNET Field Job Sync</h3>
              <p class="panel-sub">Synced live with your project's <strong>Field Book Header</strong></p>
            </div>
            <span class="chip chip-cat">MAGNET Field</span>
          </div>

          <div class="form-grid">
            <label class="field">
              <span>Job File (.MJF Ref)</span>
              <input class="input mono" data-mg-header="jobFile" value="${escapeHtml(h.jobFile)}" placeholder="2026-104.MJF" />
            </label>
            <label class="field">
              <span>Code Library (.MXL)</span>
              <input class="input mono" data-mg-header="codeLib" value="${escapeHtml(h.codeLib)}" placeholder="FIELDOPS.MXL" />
            </label>
            <label class="field">
              <span>Coord System / Projection</span>
              <input class="input" data-mg-header="coordSys" value="${escapeHtml(h.coordSys)}" placeholder="NAD83 / State Plane" />
            </label>
            <label class="field">
              <span>Geoid Model</span>
              <input class="input mono" data-mg-header="geoid" value="${escapeHtml(h.geoid)}" placeholder="GEOID18" />
            </label>
            <label class="field">
              <span>Active Layer Prefix</span>
              <input class="input mono" data-mg-header="activeLayerPrefix" value="${escapeHtml(h.activeLayerPrefix)}" placeholder="e.g. V-" />
            </label>
            <label class="field">
              <span>Export Point Order</span>
              <select class="input mono" id="mg-order">
                <option value="pnezd" ${magnetOrder === 'pnezd' ? 'selected' : ''}>P,N,E,Z,D (Standard)</option>
                <option value="penzd" ${magnetOrder === 'penzd' ? 'selected' : ''}>P,E,N,Z,D</option>
              </select>
            </label>
          </div>

          <div class="int-note">
            <strong>Direct .MJF note:</strong> Topcon's binary <code>.mjf</code> database is proprietary to MAGNET Field. Use the one-click exchange exports below (<strong>F2F Points .txt</strong>, <strong>Code Library .mxl</strong>, <strong>Raw .rw5</strong>, <strong>Map View .dxf</strong>, and <strong>LandXML .xml</strong>) for lossless round-trip import into any MAGNET Field tablet/data collector.
          </div>

          <div class="panel-divider"></div>
          <h4>Import from MAGNET Field</h4>
          <p class="muted-small" style="margin:0 0 8px;">Import <code>.rw5</code> / <code>.raw</code> field logs, <code>.txt</code> / <code>.csv</code> points (auto-links <code>ST</code>/<code>END</code>/<code>CLOSE</code> linework!), or <code>.mxl</code> code libraries.</p>
          <div class="ie-quick-actions">
            <button type="button" class="btn btn-primary" id="mg-import-btn">Browse .RW5 / .RAW / .MXL / .TXT</button>
            <input type="file" id="mg-file-input" accept=".rw5,.raw,.tds,.mxl,.txt,.csv,.dxf,.xml" hidden />
          </div>
        </section>

        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>MAGNET Field Exchange Exports</h3>
              <p class="panel-sub">Ready to load into MAGNET Field on FC-6000 / tablet</p>
            </div>
          </div>

          <div class="export-list">
            <div class="export-row">
              <div>
                <strong>F2F Points + Linework Codes (.txt)</strong>
                <p class="muted-small">${escapeHtml(magnetOrder.toUpperCase())} with Topcon <code>ST / END / CLOSE</code> string codes from linework</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="mg-exp-f2f">Download .txt</button>
            </div>

            <div class="export-row">
              <div>
                <strong>MAGNET Code Library (.mxl XML)</strong>
                <p class="muted-small">${codes.length} codes mapped to colors, linework flags &amp; ${escapeHtml(h.activeLayerPrefix || 'V-')} layers</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="mg-exp-mxl">Download .mxl</button>
            </div>

            <div class="export-row">
              <div>
                <strong>Raw Observation Log (.rw5)</strong>
                <p class="muted-small">Topcon/Carlson/TDS <code>JB, MO, LS, OC, SP</code> records w/ Field Book setup</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="mg-exp-rw5">Download .rw5</button>
            </div>

            <div class="export-row">
              <div>
                <strong>Map View Linework (.dxf)</strong>
                <p class="muted-small">Import as background/active linework directly in MAGNET Map View</p>
              </div>
              <button type="button" class="btn btn-sm btn-secondary" id="mg-exp-dxf">Download .dxf</button>
            </div>

            <div class="export-row">
              <div>
                <strong>Control / Surface LandXML (.xml)</strong>
                <p class="muted-small">Stakeout points, alignments, parcels &amp; TIN references</p>
              </div>
              <button type="button" class="btn btn-sm btn-secondary" id="mg-exp-xml">Download .xml</button>
            </div>
          </div>

          <div class="panel-divider"></div>
          <h4>Active Code Library (${codes.length} codes)</h4>
          <div class="table-wrap int-code-table">
            <table class="data-table mono">
              <thead><tr><th>Code</th><th>Type</th><th>Description</th><th>Layer</th></tr></thead>
              <tbody>
                ${codes.slice(0, 14).map((c) => `
                  <tr>
                    <td><strong>${escapeHtml(c.code)}</strong></td>
                    <td><span class="chip ${c.f2f ? 'chip-cat' : ''}">${escapeHtml(c.type)}</span></td>
                    <td>${escapeHtml(c.desc)}</td>
                    <td>${escapeHtml(c.c3dLayer)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
          ${codes.length > 14 ? `<div class="muted-small" style="margin-top:6px;">+ ${codes.length - 14} more codes included in exported .mxl</div>` : ''}
        </section>
      </div>
    `;

    host.querySelectorAll('[data-mg-header]').forEach((input) => {
      const key = input.getAttribute('data-mg-header');
      input.addEventListener('input', (e) => {
        const cur = store.getFieldBook();
        store.updateFieldBook({ header: { ...cur.header, [key]: e.target.value } });
      });
    });

    host.querySelector('#mg-order')?.addEventListener('change', (e) => {
      magnetOrder = e.target.value;
      draw();
    });

    const mgFile = host.querySelector('#mg-file-input');
    host.querySelector('#mg-import-btn')?.addEventListener('click', () => mgFile?.click());
    mgFile?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) handleFile(f);
      e.target.value = '';
    });

    host.querySelector('#mg-exp-f2f')?.addEventListener('click', () => {
      const content = serializeMagnetF2fPoints(project, { order: magnetOrder, includeHeader: false });
      triggerDownload(`${slug}-magnet-f2f-${magnetOrder}.txt`, content, 'text/plain;charset=utf-8');
      markFieldBookExport('exportedPnezd');
      toast('Exported Topcon MAGNET F2F points (.txt)');
    });

    host.querySelector('#mg-exp-mxl')?.addEventListener('click', () => {
      const xml = serializeMagnetCodeLibraryMxl(project, {
        layerPrefix: fb.header.activeLayerPrefix,
        units: fb.header.units,
        name: fb.header.codeLib || project.jobNumber
      });
      triggerDownload(`${slug}-magnet-codes.mxl`, xml, 'application/xml');
      toast('Exported Topcon MAGNET Code Library (.mxl)');
    });

    host.querySelector('#mg-exp-rw5')?.addEventListener('click', () => {
      triggerDownload(`${slug}-magnet.rw5`, serializeMagnetRawRw5(project, fb), 'text/plain;charset=utf-8');
      toast('Exported Topcon MAGNET Raw log (.rw5)');
    });

    host.querySelector('#mg-exp-dxf')?.addEventListener('click', () => {
      triggerDownload(`${slug}-magnet-map.dxf`, serializeDxf(project), 'application/dxf');
      markFieldBookExport('exportedDxf');
      toast('Exported DXF for MAGNET Map View');
    });

    host.querySelector('#mg-exp-xml')?.addEventListener('click', () => {
      triggerDownload(`${slug}-magnet.xml`, serializeCivil3dLandXmlEnhanced(project, fb), 'application/xml');
      toast('Exported LandXML 1.2 for MAGNET Field');
    });
  }

  /* =========================================================
   * TAB 3: Autodesk Civil 3D Integration Hub
   * ========================================================= */
  function renderCivil3dTab(host, project, fb, slug) {
    const so = fb.signOff || {};

    host.innerHTML = `
      <div class="ie-grid">
        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>Autodesk Civil 3D Handoff Exports</h3>
              <p class="panel-sub">NCS <code>V-*</code> layers, LandXML 1.2, Survey Figures &amp; Description Keys</p>
            </div>
            <span class="chip">Civil 3D</span>
          </div>

          <div class="export-list">
            <div class="export-row">
              <div>
                <strong>LandXML 1.2 (.xml) — Recommended</strong>
                <p class="muted-small"><code>Units</code>, <code>CoordinateSystem</code>, <code>CgPoints</code>, <code>PlanFeatures</code> &amp; closed <code>Parcels</code></p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="c3d-exp-xml">Download .xml</button>
            </div>

            <div class="export-row">
              <div>
                <strong>Survey Field Book (.fbk)</strong>
                <p class="muted-small">Setup/HI header, <code>NEZ</code> shots &amp; <code>BEG/CONT/CLOSE/END</code> figures</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="c3d-exp-fbk">Download .fbk</button>
            </div>

            <div class="export-row">
              <div>
                <strong>Description Key Set (.csv)</strong>
                <p class="muted-small">Import into Civil 3D Settings → Point → Description Key Sets (<code>V-*</code> layers)</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="c3d-exp-dkeys">Download .csv</button>
            </div>

            <div class="export-row">
              <div>
                <strong>Figure Prefix Database (.csv)</strong>
                <p class="muted-small">Flags breaklines (<code>CL, EOP, BOC, FL</code>) &amp; lot lines (<code>BNDRY, BLDG</code>)</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="c3d-exp-fpx">Download .csv</button>
            </div>

            <div class="export-row">
              <div>
                <strong>AutoCAD .DXF / .DWG / Script (.scr)</strong>
                <p class="muted-small">Direct drawing handoff with layer table &amp; polylines</p>
              </div>
              <div class="export-btns">
                <button type="button" class="btn btn-sm btn-secondary" id="c3d-exp-dxf">.dxf</button>
                <button type="button" class="btn btn-sm btn-secondary" id="c3d-exp-dwg">.dwg</button>
                <button type="button" class="btn btn-sm btn-secondary" id="c3d-exp-scr">.scr</button>
              </div>
            </div>
          </div>

          <div class="int-handoff-status">
            <strong>Field Book Section 5 Status:</strong>
            <span class="chip ${so.exportedDwg ? 'sk-chip-ok' : ''}">${so.exportedDwg ? '✓' : '○'} .DWG</span>
            <span class="chip ${so.exportedDxf ? 'sk-chip-ok' : ''}">${so.exportedDxf ? '✓' : '○'} .DXF</span>
            <span class="chip ${so.exportedPnezd ? 'sk-chip-ok' : ''}">${so.exportedPnezd ? '✓' : '○'} .PNEZD</span>
          </div>

          <div class="int-note">
            <strong>Civil 3D Import Tips:</strong> Run <code>LANDXMLIN</code> for CgPoints, PlanFeatures &amp; Parcels, or use <strong>Survey Tab → Import Survey Data</strong> to bring in the <code>.fbk</code> file directly with automatic figure generation.
          </div>
        </section>

        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>F2F Linework Code Translator</h3>
              <p class="panel-sub">Convert coded point files between <strong>Topcon MAGNET</strong> and <strong>Civil 3D</strong></p>
            </div>
          </div>

          <label class="field">
            <span>Input Coded Points (P,N,E,Z,Description)</span>
            <textarea id="f2f-in" class="input textarea mono" rows="6" placeholder="500,5080.00,5060.00,413.20,EOP1 ST">${escapeHtml(translatorInput)}</textarea>
          </label>

          <div class="ie-quick-actions" style="margin:10px 0;">
            <button type="button" class="btn btn-sm btn-primary" id="f2f-m2c">MAGNET → Civil 3D (B / E / CLS)</button>
            <button type="button" class="btn btn-sm btn-primary" id="f2f-c2m">Civil 3D → MAGNET (ST / END / CLOSE)</button>
          </div>

          <label class="field">
            <span>Converted Output</span>
            <textarea id="f2f-out" class="input textarea mono" rows="6" readonly placeholder="Converted point file will appear here…">${escapeHtml(translatorOutput)}</textarea>
          </label>

          <div class="form-actions">
            <button type="button" class="btn btn-sm btn-secondary" id="f2f-copy" ${!translatorOutput ? 'disabled' : ''}>Copy Output</button>
            <button type="button" class="btn btn-sm btn-secondary" id="f2f-download" ${!translatorOutput ? 'disabled' : ''}>Download .txt</button>
            <button type="button" class="btn btn-sm btn-primary" id="f2f-import" ${!translatorOutput ? 'disabled' : ''}>Preview &amp; Import</button>
          </div>
        </section>
      </div>
    `;

    host.querySelector('#c3d-exp-xml')?.addEventListener('click', () => {
      triggerDownload(`${slug}-civil3d.xml`, serializeCivil3dLandXmlEnhanced(project, fb), 'application/xml');
      toast('Downloaded Civil 3D LandXML 1.2 (.xml)');
    });

    host.querySelector('#c3d-exp-fbk')?.addEventListener('click', () => {
      triggerDownload(`${slug}-civil3d.fbk`, serializeCivil3dFbkEnhanced(project, fb), 'text/plain;charset=utf-8');
      toast('Downloaded Civil 3D Survey Field Book (.fbk)');
    });

    host.querySelector('#c3d-exp-dkeys')?.addEventListener('click', () => {
      triggerDownload(`${slug}-civil3d-desckeys.csv`, serializeCivil3dDescKeysCsv(project), 'text/csv;charset=utf-8');
      toast('Downloaded Civil 3D Description Key Set (.csv)');
    });

    host.querySelector('#c3d-exp-fpx')?.addEventListener('click', () => {
      triggerDownload(`${slug}-civil3d-figure-prefix.csv`, serializeCivil3dFigurePrefixCsv(project), 'text/csv;charset=utf-8');
      toast('Downloaded Civil 3D Figure Prefix Database (.csv)');
    });

    host.querySelector('#c3d-exp-dxf')?.addEventListener('click', () => {
      triggerDownload(`${slug}-civil3d.dxf`, serializeDxf(project), 'application/dxf');
      markFieldBookExport('exportedDxf');
      toast('Downloaded AutoCAD .dxf');
      draw();
    });

    host.querySelector('#c3d-exp-dwg')?.addEventListener('click', async () => {
      const res = await exportDwgFile(project, slug);
      if (res.kind === 'dwg') {
        triggerDownload(res.filename, new Blob([res.bytes], { type: 'application/acad' }));
        markFieldBookExport('exportedDwg');
        toast(`Downloaded binary ${res.filename}`);
      } else {
        triggerDownload(res.filename, res.text, 'application/dxf');
        markFieldBookExport('exportedDxf');
        toast(res.reason);
      }
      draw();
    });

    host.querySelector('#c3d-exp-scr')?.addEventListener('click', () => {
      triggerDownload(`${slug}-civil3d.scr`, serializeAutoCadScript(project), 'text/plain;charset=utf-8');
      toast('Downloaded AutoCAD Script (.scr)');
    });

    // F2F Translator
    const inEl = host.querySelector('#f2f-in');
    inEl?.addEventListener('input', (e) => {
      translatorInput = e.target.value;
    });

    host.querySelector('#f2f-m2c')?.addEventListener('click', () => {
      translatorInput = inEl?.value || '';
      translatorOutput = translateF2fCodes(translatorInput, 'magnet-to-civil3d');
      toast('Converted MAGNET codes → Civil 3D');
      draw();
    });

    host.querySelector('#f2f-c2m')?.addEventListener('click', () => {
      translatorInput = inEl?.value || '';
      translatorOutput = translateF2fCodes(translatorInput, 'civil3d-to-magnet');
      toast('Converted Civil 3D codes → MAGNET');
      draw();
    });

    host.querySelector('#f2f-copy')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(translatorOutput);
        toast('Converted output copied');
      } catch {
        toast('Clipboard unavailable — use Download');
      }
    });

    host.querySelector('#f2f-download')?.addEventListener('click', () => {
      triggerDownload(`${slug}-translated-f2f.txt`, translatorOutput, 'text/plain;charset=utf-8');
      toast('Downloaded translated F2F points (.txt)');
    });

    host.querySelector('#f2f-import')?.addEventListener('click', () => {
      pasteText = translatorOutput;
      activeTab = 'general';
      parseTextInput(translatorOutput, 'translated-f2f.txt');
    });
  }

  /* =========================================================
   * TAB 4: Microsoft OneDrive Cloud & Local Sync Hub
   * ========================================================= */
  async function loadOneDriveListing(targetPath = odCurrentPath) {
    const cfg = store.getOneDriveConfig();
    odLoading = true;
    odError = '';
    odCurrentPath = normalizeOneDriveFolderPath(targetPath);
    draw();
    try {
      const accessToken = await getValidOneDriveToken();
      if (!accessToken) {
        odError = 'Not connected to Microsoft OneDrive.';
        odFiles = [];
        return;
      }
      if (!cfg.accountName && !cfg.accountEmail) {
        try {
          const prof = await fetchMicrosoftProfile(accessToken);
          store.updateOneDriveConfig({
            accountName: prof.displayName || '',
            accountEmail: prof.mail || prof.userPrincipalName || ''
          });
        } catch {
          // Non-fatal profile fetch
        }
      }
      const res = await listOneDriveFiles({
        folderPath: odCurrentPath,
        mode: cfg.mode,
        createIfMissing: true,
        accessToken
      });
      odCurrentPath = res.path;
      odFiles = res.items;
      odLoaded = true;
    } catch (err) {
      odError = err?.message || 'Could not load OneDrive files.';
    } finally {
      odLoading = false;
      draw();
    }
  }

  async function importContentIntoProject(fileName, content, isBinary = false) {
    const lower = String(fileName || '').toLowerCase();
    if (isBinary && lower.endsWith('.dwg')) {
      busyMessage = `Decoding AutoCAD DWG from OneDrive (${fileName})…`;
      draw();
      try {
        const parsed = await parseDwgFile(content, fileName);
        preview = {
          kind: 'dwg',
          filename: fileName,
          label: `${fileName} (${parsed.metadata?.version || 'DWG'})`,
          points: parsed.points || [],
          linework: parsed.linework || [],
          cadEntities: parsed.cadEntities || [],
          cadLayers: parsed.cadLayers || [],
          codes: [],
          metadata: parsed.metadata || {},
          thumbnailDataUrl: parsed.thumbnailDataUrl || null,
          errors: parsed.errors || []
        };
        activeTab = 'general';
        toast(`Loaded ${fileName} from OneDrive — review & click Import`);
      } catch (err) {
        toast(`Could not parse DWG: ${err.message}`);
      } finally {
        busyMessage = '';
        draw();
      }
      return;
    }

    const text = typeof content === 'string' ? content : new TextDecoder('utf-8').decode(content);
    pasteText = text.length <= 40000 ? text : '';
    activeTab = 'general';
    parseTextInput(text, fileName);
    toast(`Loaded ${fileName} from OneDrive — review & click Import`);
  }

  async function uploadProjectDeliverable(kind, project, fb, slug) {
    const cfg = store.getOneDriveConfig();
    let fileName = '';
    let content = '';
    let mime = 'text/plain;charset=utf-8';

    switch (kind) {
      case 'backup': {
        odBusyText = 'Backing up full project to OneDrive…';
        draw();
        try {
          const accessToken = await getValidOneDriveToken();
          if (!accessToken) throw new Error('Connect Microsoft OneDrive first.');
          const bundle = store.exportProjectBundle(project.id);
          const uploaded = await backupProjectToOneDrive({
            bundle,
            projectSlug: `${project.jobNumber}-${slug}`,
            folderPath: cfg.folderPath,
            mode: cfg.mode,
            accessToken
          });
          store.updateOneDriveConfig({
            lastSyncAt: Date.now(),
            lastSyncStatus: `Backed up ${uploaded.name}`
          });
          toast(`Backed up to OneDrive: ${uploaded.path}`);
          odLoaded = false;
        } catch (err) {
          toast(err?.message || 'Backup failed');
        } finally {
          odBusyText = '';
          draw();
        }
        return;
      }
      case 'csv':
        fileName = `${slug}-points-pnezd.csv`;
        content = serializeCsvPoints(project.points || []);
        mime = 'text/csv;charset=utf-8';
        break;
      case 'dxf':
        fileName = `${slug}.dxf`;
        content = serializeDxf(project);
        mime = 'application/dxf';
        break;
      case 'landxml':
        fileName = `${slug}-civil3d.xml`;
        content = serializeCivil3dLandXmlEnhanced(project, fb);
        mime = 'application/xml';
        break;
      case 'fbk':
        fileName = `${slug}-civil3d.fbk`;
        content = serializeCivil3dFbkEnhanced(project, fb);
        break;
      case 'rw5':
        fileName = `${slug}-magnet.rw5`;
        content = serializeMagnetRawRw5(project, fb);
        break;
      case 'mxl':
        fileName = `${slug}-codes.mxl`;
        content = serializeMagnetCodeLibraryMxl(project);
        mime = 'application/xml';
        break;
      case 'geojson':
        fileName = `${slug}.geojson`;
        content = JSON.stringify(serializeGeoJson(project), null, 2);
        mime = 'application/geo+json';
        break;
      case 'scr':
        fileName = `${slug}.scr`;
        content = serializeAutoCadScript(project);
        break;
      default:
        return;
    }

    const targetFolder = odCurrentPath || cfg.folderPath || DEFAULT_ONEDRIVE_FOLDER;

    // If local OneDrive folder is active and cloud isn't connected, write directly to local folder
    if (!isOneDriveConnected() && odLocalDirHandle) {
      odBusyText = `Saving ${fileName} to local OneDrive folder…`;
      draw();
      try {
        const saved = await saveFileToLocalFolder({
          dirHandle: odLocalDirHandle,
          subfolder: odLocalSubfolder,
          fileName,
          content
        });
        odLocalFiles = await listLocalFolderFiles({ dirHandle: odLocalDirHandle, subfolder: odLocalSubfolder });
        store.updateOneDriveConfig({
          lastSyncAt: Date.now(),
          lastSyncStatus: `Saved ${saved.name} locally`
        });
        toast(`Saved ${saved.path} to local OneDrive folder`);
      } catch (err) {
        toast(err?.message || 'Could not save to local folder');
      } finally {
        odBusyText = '';
        draw();
      }
      return;
    }

    odBusyText = `Uploading ${fileName} to OneDrive…`;
    draw();
    try {
      const accessToken = await getValidOneDriveToken();
      if (!accessToken) throw new Error('Connect Microsoft OneDrive (or pick a Local OneDrive folder) first.');
      const uploaded = await uploadOneDriveFile({
        folderPath: targetFolder,
        mode: cfg.mode,
        fileName,
        content,
        contentType: mime,
        accessToken
      });
      if (kind === 'dxf') markFieldBookExport('exportedDxf');
      if (kind === 'csv') markFieldBookExport('exportedPnezd');
      store.updateOneDriveConfig({
        lastSyncAt: Date.now(),
        lastSyncStatus: `Uploaded ${uploaded.name}`
      });
      toast(`Uploaded to OneDrive: ${uploaded.path}`);
      await loadOneDriveListing(targetFolder);
    } catch (err) {
      toast(err?.message || 'OneDrive upload failed');
      odBusyText = '';
      draw();
    }
  }

  function renderOneDriveTab(host, project, fb, slug) {
    const cfg = store.getOneDriveConfig();
    const connected = isOneDriveConnected();
    const hasRelay = Boolean(String(cfg.syncEndpointUrl || '').trim());
    const redirectUri = getDefaultRedirectUri();
    const canPickLocal = isLocalFolderPickerSupported();
    const pathSegments = odCurrentPath.split('/').filter(Boolean);
    const parentPath = pathSegments.length > 1 ? `/${pathSegments.slice(0, -1).join('/')}` : '/';
    const selfInfo = getPlatformInfo();
    const fleetDevices = store.getSyncedDevices();

    if (connected && !odLoaded && !odLoading && !odError) {
      loadOneDriveListing(odCurrentPath);
    }

    host.innerHTML = `
      <div class="od-stack">
        <!-- Cross-Platform Fleet Identity (Desktop / Android / iOS / Web) -->
        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>${escapeHtml(selfInfo.icon)} ${escapeHtml(selfInfo.name)} — Shared Sync Fleet</h3>
              <p class="panel-sub">
                App ID: <code class="mono">${escapeHtml(selfInfo.appId)}</code> •
                Sync Group: <code class="mono">${escapeHtml(selfInfo.syncGroupId)}</code>
              </p>
            </div>
            <span class="chip od-chip-connected">${escapeHtml(fleetDevices.length || 1)} device${fleetDevices.length === 1 ? '' : 's'}</span>
          </div>

          <form class="od-device-form" id="od-device-form">
            <label class="ditfa-inline-field" style="flex:1; min-width:200px;">
              <span>Device Name</span>
              <input class="input" name="deviceLabel" id="od-device-label-input" value="${escapeHtml(selfInfo.deviceLabel)}" placeholder="e.g. Field Phone (Android)" style="flex:1;" />
            </label>
            <span class="mono muted-small">${escapeHtml(selfInfo.deviceId)}</span>
            <button type="submit" class="btn btn-sm btn-secondary">Save Name</button>
          </form>

          <div class="od-fleet-grid">
            ${(fleetDevices.length > 0 ? fleetDevices : [selfInfo]).map((d) => {
              const pMeta = PLATFORM_META[d.platform] || PLATFORM_META.web;
              const isSelf = d.deviceId === selfInfo.deviceId;
              return `
                <div class="od-fleet-card ${isSelf ? 'is-self' : ''}">
                  <div class="od-fleet-icon">${escapeHtml(pMeta.icon)}</div>
                  <div class="od-fleet-meta">
                    <strong>${escapeHtml(d.deviceLabel || pMeta.name)}${isSelf ? ' <span class="active-tag">THIS APP</span>' : ''}</strong>
                    <span class="muted-small">${escapeHtml(pMeta.shortName)} • ${d.lastSeenAt ? escapeHtml(formatRelativeTime(d.lastSeenAt)) : 'Active'}</span>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
          <p class="muted-small" style="margin-top:8px;">
            Syncs <strong>all projects</strong>, <strong>field notes</strong>, <strong>sketches</strong>, <strong>Messenger channels/messages</strong>, and <strong>connected devices</strong> between independent Desktop, Android, iOS, and Web apps.
          </p>
        </section>

        <!-- Connection & Account Panel -->
        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>☁ Microsoft OneDrive Connection</h3>
              <p class="panel-sub">
                ${connected
                  ? `Connected${cfg.accountName ? ` as <strong>${escapeHtml(cfg.accountName)}</strong>` : ''}${cfg.accountEmail ? ` (${escapeHtml(cfg.accountEmail)})` : ''}`
                  : 'Sync JSI FieldOps backups, .DWG/.DXF drawings, LandXML, .FBK, and MAGNET files directly with OneDrive.'}
              </p>
            </div>
            <div class="od-head-badges">
              <span class="chip ${connected ? 'od-chip-connected' : ''}">${connected ? '● Connected' : '○ Not connected'}</span>
              <button type="button" class="btn btn-sm btn-secondary" id="od-toggle-setup">${odShowSetup ? 'Hide Setup' : 'Configure'}</button>
              ${connected ? `<button type="button" class="btn btn-sm btn-danger" id="od-disconnect-btn">Disconnect</button>` : ''}
            </div>
          </div>

          <div class="od-autosync-bar">
            <label class="ditfa-check-pill od-autosync-toggle">
              <input type="checkbox" id="od-autosync-enabled" ${cfg.autoSyncEnabled !== false ? 'checked' : ''} />
              <span><strong>Auto Sync</strong> (push on edits &amp; pull newer backups)</span>
            </label>
            <div class="od-autosync-controls">
              <label class="ditfa-inline-field">
                <span>Every</span>
                <select class="input od-interval-select" id="od-autosync-interval" aria-label="Auto sync interval">
                  <option value="30" ${Number(cfg.autoSyncIntervalSec) === 30 ? 'selected' : ''}>30 sec</option>
                  <option value="60" ${Number(cfg.autoSyncIntervalSec) === 60 ? 'selected' : ''}>1 min</option>
                  <option value="180" ${Number(cfg.autoSyncIntervalSec) === 180 ? 'selected' : ''}>3 min</option>
                  <option value="300" ${Number(cfg.autoSyncIntervalSec) === 300 ? 'selected' : ''}>5 min</option>
                </select>
              </label>
              <button type="button" class="btn btn-sm btn-primary" id="od-sync-now-btn" ${!connected && !odLocalDirHandle && !hasRelay ? 'disabled' : ''}>Sync Now</button>
            </div>
          </div>

          ${cfg.lastSyncAt ? `
            <div class="od-sync-strip">
              <span>Last sync: <strong>${escapeHtml(formatRelativeTime(cfg.lastSyncAt))}</strong></span>
              ${cfg.lastSyncStatus ? `<span>• ${escapeHtml(cfg.lastSyncStatus)}</span>` : ''}
            </div>
          ` : ''}

          ${odBusyText ? `<div class="od-busy-banner">${escapeHtml(odBusyText)}</div>` : ''}

          ${odShowSetup ? `
            <form class="od-setup-form" id="od-setup-form">
              <div class="form-grid">
                <label class="field">
                  <span>Microsoft Entra (Azure) App Client ID *</span>
                  <input class="input mono" name="clientId" required value="${escapeHtml(cfg.clientId)}" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" />
                </label>
                <label class="field">
                  <span>Tenant</span>
                  <input class="input mono" name="tenant" value="${escapeHtml(cfg.tenant || 'common')}" placeholder="common | organizations | consumers | tenant-id" />
                </label>
                <label class="field">
                  <span>Access Scope Mode</span>
                  <select class="input" name="mode">
                    <option value="folder" ${cfg.mode === 'folder' ? 'selected' : ''}>Full OneDrive Folder (Files.ReadWrite)</option>
                    <option value="approot" ${cfg.mode === 'approot' ? 'selected' : ''}>Private App Folder only (Files.ReadWrite.AppFolder)</option>
                  </select>
                </label>
                <label class="field">
                  <span>Default OneDrive Folder</span>
                  <input class="input mono" name="folderPath" value="${escapeHtml(cfg.folderPath || DEFAULT_ONEDRIVE_FOLDER)}" placeholder="/JSI-FieldOps" />
                </label>
                <label class="field field-span-2">
                  <span>Optional Custom HTTPS Sync Relay URL (syncs Desktop, Android &amp; iOS without OneDrive)</span>
                  <input class="input mono" type="url" name="syncEndpointUrl" value="${escapeHtml(cfg.syncEndpointUrl || '')}" placeholder="https://sync.yourcompany.com/jsi-fieldops-sync-v1" />
                </label>
              </div>

              <div class="od-redirect-box">
                <div>
                  <strong>SPA Redirect URI</strong> (add this exact URL under <em>Authentication → Single-page application</em> in Azure Entra ID):
                  <div class="mono od-redirect-uri">${escapeHtml(redirectUri)}</div>
                </div>
                <button type="button" class="btn btn-sm btn-secondary" id="od-copy-redirect">Copy URI</button>
              </div>

              <div class="form-actions">
                <button type="submit" class="btn btn-secondary">Save Settings</button>
                <button type="button" class="btn btn-primary" id="od-connect-btn">Sign in with Microsoft OneDrive</button>
              </div>
            </form>
          ` : ''}
        </section>

        <div class="ie-grid">
          <!-- Send / Backup to OneDrive -->
          <section class="panel ie-card">
            <div class="panel-header">
              <div>
                <h3>Send Project to OneDrive</h3>
                <p class="panel-sub">Active job: <strong>${escapeHtml(project.jobNumber)} • ${escapeHtml(project.name)}</strong></p>
              </div>
            </div>

            <div class="export-list">
              <div class="export-row">
                <div>
                  <strong>Full Project Backup (.json)</strong>
                  <p class="muted-small">Saves all points, linework, notes, field book &amp; sketch to <code>/Backups</code></p>
                </div>
                <button type="button" class="btn btn-sm btn-primary" data-od-upload="backup" ${!connected ? 'disabled' : ''}>Backup Now</button>
              </div>

              <div class="export-row">
                <div>
                  <strong>Survey Points &amp; CAD</strong>
                  <p class="muted-small">Upload straight to <code>${escapeHtml(odCurrentPath)}</code></p>
                </div>
                <div class="export-btns">
                  <button type="button" class="btn btn-sm btn-secondary" data-od-upload="csv" ${!connected && !odLocalDirHandle ? 'disabled' : ''}>.csv</button>
                  <button type="button" class="btn btn-sm btn-secondary" data-od-upload="dxf" ${!connected && !odLocalDirHandle ? 'disabled' : ''}>.dxf</button>
                  <button type="button" class="btn btn-sm btn-secondary" data-od-upload="geojson" ${!connected && !odLocalDirHandle ? 'disabled' : ''}>.geojson</button>
                  <button type="button" class="btn btn-sm btn-secondary" data-od-upload="scr" ${!connected && !odLocalDirHandle ? 'disabled' : ''}>.scr</button>
                </div>
              </div>

              <div class="export-row">
                <div>
                  <strong>Civil 3D &amp; MAGNET Deliverables</strong>
                  <p class="muted-small">LandXML 1.2, Field Book, Raw RW5 &amp; Code Library</p>
                </div>
                <div class="export-btns">
                  <button type="button" class="btn btn-sm btn-secondary" data-od-upload="landxml" ${!connected && !odLocalDirHandle ? 'disabled' : ''}>.xml</button>
                  <button type="button" class="btn btn-sm btn-secondary" data-od-upload="fbk" ${!connected && !odLocalDirHandle ? 'disabled' : ''}>.fbk</button>
                  <button type="button" class="btn btn-sm btn-secondary" data-od-upload="rw5" ${!connected && !odLocalDirHandle ? 'disabled' : ''}>.rw5</button>
                  <button type="button" class="btn btn-sm btn-secondary" data-od-upload="mxl" ${!connected && !odLocalDirHandle ? 'disabled' : ''}>.mxl</button>
                </div>
              </div>

              <div class="export-row">
                <div>
                  <strong>Upload Local File to OneDrive</strong>
                  <p class="muted-small">Push any <code>.dwg</code>, <code>.dxf</code>, PDF, or photo to <code>${escapeHtml(odCurrentPath)}</code></p>
                </div>
                <label class="btn btn-sm btn-secondary od-file-label ${!connected && !odLocalDirHandle ? 'is-disabled' : ''}">
                  Choose File
                  <input type="file" id="od-local-upload-input" hidden ${!connected && !odLocalDirHandle ? 'disabled' : ''} />
                </label>
              </div>
            </div>
          </section>

          <!-- Zero-setup Local OneDrive Sync Folder -->
          <section class="panel ie-card">
            <div class="panel-header">
              <div>
                <h3>Local OneDrive Sync Folder</h3>
                <p class="panel-sub">No Azure setup needed — uses your synced OneDrive desktop folder directly</p>
              </div>
              <span class="chip">${odLocalDirHandle ? 'Folder Active' : 'Desktop'}</span>
            </div>

            ${canPickLocal ? `
              <div class="od-local-actions">
                <button type="button" class="btn btn-sm btn-primary" id="od-pick-local-btn">
                  ${odLocalDirHandle ? 'Switch Local Folder' : 'Pick OneDrive Folder'}
                </button>
                ${odLocalDirHandle ? `<button type="button" class="btn btn-sm btn-secondary" id="od-refresh-local-btn">Refresh</button>` : ''}
                ${odLocalDirHandle && odLocalSubfolder ? `<button type="button" class="btn btn-sm btn-secondary" id="od-local-up-btn">↑ Up</button>` : ''}
              </div>

              ${odLocalDirHandle ? `
                <div class="od-path-bar mono">
                  📁 ${escapeHtml(odLocalDirHandle.name)}${odLocalSubfolder ? `/${escapeHtml(odLocalSubfolder)}` : ''}
                </div>
                <div class="od-file-list">
                  ${odLocalFiles.length === 0
                    ? `<div class="muted-text" style="padding:12px;">Empty folder. Use the export buttons on the left to save files here.</div>`
                    : odLocalFiles.map((item) => `
                        <div class="od-file-row">
                          <div class="od-file-info">
                            <strong>${item.isFolder ? '📁' : '📄'} ${escapeHtml(item.name)}</strong>
                            ${!item.isFolder ? `<span class="muted-small">${escapeHtml(formatFileSize(item.size))}</span>` : ''}
                          </div>
                          <div class="od-file-actions">
                            ${item.isFolder
                              ? `<button type="button" class="btn btn-sm btn-secondary" data-local-open-dir="${escapeHtml(item.name)}">Open</button>`
                              : `<button type="button" class="btn btn-sm btn-primary" data-local-import="${escapeHtml(item.name)}">Import</button>`}
                          </div>
                        </div>
                      `).join('')}
                </div>
              ` : `
                <div class="int-note">
                  <strong>Tip:</strong> On Windows or macOS with the Microsoft OneDrive app installed, click <strong>Pick OneDrive Folder</strong> and select your local OneDrive folder (e.g. <code>OneDrive/JSI-FieldOps</code>). Files saved there sync automatically to the cloud across your crews.
                </div>
              `}
            ` : `
              <div class="int-note">
                Your browser doesn’t support direct folder picking (File System Access API). Use <strong>Microsoft OneDrive Cloud sign-in</strong> above — it works on every browser, iPad, iPhone, and desktop.
              </div>
            `}
          </section>
        </div>

        <!-- Cloud OneDrive Browser -->
        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>OneDrive Cloud Files</h3>
              <p class="panel-sub">Browse, import straight into <strong>${escapeHtml(project.name)}</strong>, share links, or manage files</p>
            </div>
            <div class="od-browser-controls">
              <button type="button" class="btn btn-sm btn-secondary" id="od-up-btn" ${!connected || odCurrentPath === '/' ? 'disabled' : ''}>↑ Up</button>
              <button type="button" class="btn btn-sm btn-secondary" id="od-root-btn" ${!connected ? 'disabled' : ''}>Home Folder</button>
              <button type="button" class="btn btn-sm btn-secondary" id="od-refresh-btn" ${!connected || odLoading ? 'disabled' : ''}>Refresh</button>
            </div>
          </div>

          <div class="od-path-bar mono">
            <span>${cfg.mode === 'approot' ? 'AppFolder:' : 'OneDrive:'}</span>
            <strong>${escapeHtml(odCurrentPath)}</strong>
          </div>

          ${!connected ? `
            <div class="empty-state">Sign in with Microsoft OneDrive above to browse and sync your cloud survey files inside JSI FieldOps.</div>
          ` : odLoading ? `
            <div class="empty-state">Loading files from Microsoft OneDrive…</div>
          ` : odError ? `
            <div class="od-error-box">${escapeHtml(odError)}</div>
          ` : odFiles.length === 0 ? `
            <div class="empty-state">This OneDrive folder is empty. Use <strong>Backup Now</strong> or the export buttons above to upload files here.</div>
          ` : `
            <div class="od-file-list">
              ${odFiles.map((item) => `
                <div class="od-file-row">
                  <div class="od-file-info">
                    <strong>${item.isFolder ? '📁' : '📄'} ${escapeHtml(item.name)}</strong>
                    <span class="muted-small">
                      ${item.isFolder ? `${item.childCount} item${item.childCount === 1 ? '' : 's'}` : escapeHtml(formatFileSize(item.size))}
                      ${item.lastModified ? ` • ${escapeHtml(formatRelativeTime(Date.parse(item.lastModified)))}` : ''}
                    </span>
                  </div>
                  <div class="od-file-actions">
                    ${item.isFolder
                      ? `<button type="button" class="btn btn-sm btn-secondary" data-od-open-dir="${escapeHtml(item.name)}">Open</button>`
                      : `
                        <button type="button" class="btn btn-sm btn-primary" data-od-import="${escapeHtml(item.id)}">Import</button>
                        <button type="button" class="btn btn-sm btn-secondary" data-od-dl="${escapeHtml(item.id)}">Download</button>
                        <button type="button" class="btn btn-sm btn-secondary" data-od-share="${escapeHtml(item.id)}">Share Link</button>
                        <button type="button" class="btn btn-sm btn-danger" data-od-del="${escapeHtml(item.id)}">Delete</button>
                      `}
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </section>
      </div>
    `;

    // Wire events
    host.querySelector('#od-device-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const nextLabel = String(host.querySelector('#od-device-label-input')?.value || '').trim();
      const updated = saveDeviceLabel(nextLabel);
      store.upsertSyncedDevice({
        ...getPlatformInfo(),
        deviceLabel: updated.deviceLabel,
        lastSeenAt: Date.now()
      });
      autoSync?.refreshStatus?.();
      toast(`Device name saved: ${updated.deviceLabel}`);
      draw();
    });

    host.querySelector('#od-toggle-setup')?.addEventListener('click', () => {
      odShowSetup = !odShowSetup;
      draw();
    });

    host.querySelector('#od-copy-redirect')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(redirectUri);
        toast('Redirect URI copied to clipboard');
      } catch {
        toast('Could not copy URI');
      }
    });

    host.querySelector('#od-setup-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const nextFolder = normalizeOneDriveFolderPath(fd.get('folderPath'));
      store.updateOneDriveConfig({
        clientId: String(fd.get('clientId') || '').trim(),
        tenant: String(fd.get('tenant') || 'common').trim() || 'common',
        mode: fd.get('mode') === 'approot' ? 'approot' : 'folder',
        folderPath: nextFolder,
        syncEndpointUrl: String(fd.get('syncEndpointUrl') || '').trim()
      });
      odCurrentPath = nextFolder;
      autoSync?.refreshStatus?.();
      toast('Sync settings saved');
      draw();
    });

    host.querySelector('#od-connect-btn')?.addEventListener('click', async () => {
      const form = host.querySelector('#od-setup-form');
      if (form) {
        const fd = new FormData(form);
        const nextFolder = normalizeOneDriveFolderPath(fd.get('folderPath'));
        store.updateOneDriveConfig({
          clientId: String(fd.get('clientId') || '').trim(),
          tenant: String(fd.get('tenant') || 'common').trim() || 'common',
          mode: fd.get('mode') === 'approot' ? 'approot' : 'folder',
          folderPath: nextFolder
        });
      }
      const latest = store.getOneDriveConfig();
      if (!latest.clientId) {
        toast('Enter your Microsoft Entra (Azure) App Client ID first');
        return;
      }
      try {
        const { url } = await buildOneDriveAuthUrl({
          clientId: latest.clientId,
          tenant: latest.tenant,
          mode: latest.mode,
          redirectUri
        });
        window.location.assign(url);
      } catch (err) {
        toast(err?.message || 'Could not start OneDrive sign-in');
      }
    });

    host.querySelector('#od-autosync-enabled')?.addEventListener('change', (e) => {
      store.updateOneDriveConfig({ autoSyncEnabled: e.target.checked });
      autoSync?.refreshStatus?.();
      toast(e.target.checked ? 'Auto Sync enabled' : 'Auto Sync paused');
      if (e.target.checked && (connected || odLocalDirHandle)) {
        autoSync?.syncNow?.({ reason: 'toggle' });
      }
      draw();
    });

    host.querySelector('#od-autosync-interval')?.addEventListener('change', (e) => {
      store.updateOneDriveConfig({ autoSyncIntervalSec: Number(e.target.value) || 60 });
      autoSync?.refreshStatus?.();
      toast(`Auto Sync interval set to ${e.target.value}s`);
    });

    host.querySelector('#od-sync-now-btn')?.addEventListener('click', async () => {
      if (!autoSync) return;
      odBusyText = 'Running two-way sync…';
      draw();
      try {
        const res = await autoSync.syncNow({ reason: 'manual', force: true });
        if (res.ok) {
          toast(`Sync complete: ${res.summary}`);
          if (connected) await loadOneDriveListing(odCurrentPath);
          if (odLocalDirHandle) {
            odLocalFiles = await listLocalFolderFiles({ dirHandle: odLocalDirHandle, subfolder: odLocalSubfolder });
          }
        } else if (res.offline) {
          toast('Offline — changes queued for auto sync when back online');
        } else if (res.error) {
          toast(res.error);
        }
      } finally {
        odBusyText = '';
        draw();
      }
    });

    host.querySelector('#od-disconnect-btn')?.addEventListener('click', () => {
      disconnectOneDrive();
      store.updateOneDriveConfig({ accountName: '', accountEmail: '' });
      odFiles = [];
      odLoaded = false;
      odError = '';
      odShowSetup = true;
      autoSync?.refreshStatus?.();
      toast('Disconnected from Microsoft OneDrive');
      draw();
    });

    host.querySelectorAll('[data-od-upload]').forEach((btn) => {
      btn.addEventListener('click', () => {
        uploadProjectDeliverable(btn.getAttribute('data-od-upload'), project, fb, slug);
      });
    });

    host.querySelector('#od-local-upload-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      odBusyText = `Uploading ${file.name}…`;
      draw();
      try {
        const buf = await file.arrayBuffer();
        if (!isOneDriveConnected() && odLocalDirHandle) {
          await saveFileToLocalFolder({
            dirHandle: odLocalDirHandle,
            subfolder: odLocalSubfolder,
            fileName: file.name,
            content: buf
          });
          odLocalFiles = await listLocalFolderFiles({ dirHandle: odLocalDirHandle, subfolder: odLocalSubfolder });
          toast(`Saved ${file.name} to local OneDrive folder`);
        } else {
          const accessToken = await getValidOneDriveToken();
          if (!accessToken) throw new Error('Connect Microsoft OneDrive first.');
          const uploaded = await uploadOneDriveFile({
            folderPath: odCurrentPath,
            mode: cfg.mode,
            fileName: file.name,
            content: buf,
            contentType: file.type || 'application/octet-stream',
            accessToken
          });
          store.updateOneDriveConfig({ lastSyncAt: Date.now(), lastSyncStatus: `Uploaded ${uploaded.name}` });
          toast(`Uploaded ${uploaded.name} to OneDrive`);
          await loadOneDriveListing(odCurrentPath);
        }
      } catch (err) {
        toast(err?.message || 'File upload failed');
      } finally {
        odBusyText = '';
        draw();
      }
    });

    // Cloud browser actions
    host.querySelector('#od-up-btn')?.addEventListener('click', () => loadOneDriveListing(parentPath));
    host.querySelector('#od-root-btn')?.addEventListener('click', () => loadOneDriveListing(cfg.folderPath || DEFAULT_ONEDRIVE_FOLDER));
    host.querySelector('#od-refresh-btn')?.addEventListener('click', () => loadOneDriveListing(odCurrentPath));

    host.querySelectorAll('[data-od-open-dir]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dirName = btn.getAttribute('data-od-open-dir');
        const next = odCurrentPath === '/' ? `/${dirName}` : `${odCurrentPath}/${dirName}`;
        loadOneDriveListing(next);
      });
    });

    host.querySelectorAll('[data-od-import]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-od-import');
        const item = odFiles.find((f) => f.id === id);
        if (!item) return;
        odBusyText = `Downloading ${item.name} from OneDrive…`;
        draw();
        try {
          const accessToken = await getValidOneDriveToken();
          const isBin = item.name.toLowerCase().endsWith('.dwg');
          const file = await downloadOneDriveFile({
            itemId: item.id,
            downloadUrl: item.downloadUrl,
            asArrayBuffer: isBin,
            accessToken
          });
          await importContentIntoProject(item.name, file.content, isBin);
        } catch (err) {
          toast(err?.message || 'Could not import file from OneDrive');
        } finally {
          odBusyText = '';
          draw();
        }
      });
    });

    host.querySelectorAll('[data-od-dl]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-od-dl');
        const item = odFiles.find((f) => f.id === id);
        if (!item) return;
        try {
          const accessToken = await getValidOneDriveToken();
          const file = await downloadOneDriveFile({
            itemId: item.id,
            downloadUrl: item.downloadUrl,
            asArrayBuffer: true,
            accessToken
          });
          triggerDownload(item.name, new Blob([file.content]));
          toast(`Downloaded ${item.name}`);
        } catch (err) {
          toast(err?.message || 'Download failed');
        }
      });
    });

    host.querySelectorAll('[data-od-share]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-od-share');
        const item = odFiles.find((f) => f.id === id);
        if (!item) return;
        try {
          const accessToken = await getValidOneDriveToken();
          let url = '';
          try {
            url = await createOneDriveShareLink({ itemId: item.id, scope: 'organization', accessToken });
          } catch {
            url = item.webUrl || '';
          }
          if (!url) throw new Error('Share link unavailable for this account');
          await navigator.clipboard.writeText(url);
          toast(`Copied OneDrive link for ${item.name}`);
        } catch (err) {
          toast(err?.message || 'Could not create share link');
        }
      });
    });

    host.querySelectorAll('[data-od-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-od-del');
        const item = odFiles.find((f) => f.id === id);
        if (!item) return;
        try {
          const accessToken = await getValidOneDriveToken();
          await deleteOneDriveFile({ itemId: item.id, accessToken });
          toast(`Deleted ${item.name} from OneDrive`);
          await loadOneDriveListing(odCurrentPath);
        } catch (err) {
          toast(err?.message || 'Delete failed');
        }
      });
    });

    // Local OneDrive folder actions
    host.querySelector('#od-pick-local-btn')?.addEventListener('click', async () => {
      try {
        odLocalDirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
        odLocalSubfolder = '';
        autoSync?.setLocalDirHandle?.(odLocalDirHandle);
        odLocalFiles = await listLocalFolderFiles({ dirHandle: odLocalDirHandle });
        toast(`Connected local folder: ${odLocalDirHandle.name} (Auto Sync active)`);
        draw();
      } catch (err) {
        if (err?.name !== 'AbortError') {
          toast(err?.message || 'Could not open local folder');
        }
      }
    });

    host.querySelector('#od-refresh-local-btn')?.addEventListener('click', async () => {
      odLocalFiles = await listLocalFolderFiles({ dirHandle: odLocalDirHandle, subfolder: odLocalSubfolder });
      draw();
    });

    host.querySelector('#od-local-up-btn')?.addEventListener('click', async () => {
      const segs = odLocalSubfolder.split('/').filter(Boolean);
      segs.pop();
      odLocalSubfolder = segs.join('/');
      odLocalFiles = await listLocalFolderFiles({ dirHandle: odLocalDirHandle, subfolder: odLocalSubfolder });
      draw();
    });

    host.querySelectorAll('[data-local-open-dir]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const name = btn.getAttribute('data-local-open-dir');
        odLocalSubfolder = odLocalSubfolder ? `${odLocalSubfolder}/${name}` : name;
        odLocalFiles = await listLocalFolderFiles({ dirHandle: odLocalDirHandle, subfolder: odLocalSubfolder });
        draw();
      });
    });

    host.querySelectorAll('[data-local-import]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const name = btn.getAttribute('data-local-import');
        const item = odLocalFiles.find((f) => f.name === name && !f.isFolder);
        if (!item?.handle) return;
        try {
          const f = await item.handle.getFile();
          const isBin = name.toLowerCase().endsWith('.dwg');
          const content = isBin ? await f.arrayBuffer() : await f.text();
          await importContentIntoProject(name, content, isBin);
        } catch (err) {
          toast(err?.message || 'Could not read local file');
        }
      });
    });
  }

  /* =========================================================
   * TAB 5: Firebase (Firestore Sync, Auth & FCM Messaging)
   * ========================================================= */
  async function loadFcmDevices() {
    if (!firebaseClient?.listFcmTokens) return;
    const cfg = store.getFirebaseConfig();
    if (!isFirebaseConfigValid(cfg)) return;
    fbFcmDevicesLoaded = true;
    try {
      await firebaseClient.connect(cfg);
      fbFcmDevices = await firebaseClient.listFcmTokens();
    } catch {
      fbFcmDevices = [];
    }
    if (activeTab === 'firebase') draw();
  }

  function renderFirebaseTab(host) {
    const cfg = store.getFirebaseConfig();
    const configured = isFirebaseConfigValid(cfg);
    const fcmReady = isFcmConfigReady(cfg);
    const status = firebaseClient?.getStatus?.() || {
      configured,
      connected: false,
      live: false,
      fcmSupported: false,
      fcmActive: false,
      fcmToken: cfg.fcmToken || '',
      vapidConfigured: Boolean(cfg.vapidKey || DEFAULT_FIREBASE_VAPID_KEY),
      user: null,
      lastError: ''
    };
    const user = status.user;
    const activeToken = status.fcmToken || cfg.fcmToken || '';
    const notifPermission =
      typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
    const fcmActive = Boolean(activeToken && cfg.fcmEnabled !== false && notifPermission === 'granted');
    const state = store.getState();
    const totalPoints = (state.projects || []).reduce((acc, p) => acc + (p.points?.length || 0), 0);
    const fleetDevices = store.getSyncedDevices();
    const selfInfo = getPlatformInfo();

    if (configured && status.connected && !fbFcmDevicesLoaded) {
      loadFcmDevices();
    }

    const statusBadgeClass = status.live
      ? 'fb-chip-live'
      : status.connected
        ? 'od-chip-connected'
        : '';
    const statusBadgeText = status.live
      ? '🔥 Live Sync'
      : status.connected
        ? '● Connected'
        : configured
          ? '○ Ready to connect'
          : '○ Not configured';

    host.innerHTML = `
      <div class="od-stack">
        <!-- Firebase Connection & Firestore Live Sync -->
        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>🔥 Firebase Sync &amp; Messaging (Firestore, Auth &amp; FCM)</h3>
              <p class="panel-sub">
                ${configured
                  ? `Project <code class="mono">${escapeHtml(cfg.projectId)}</code> • Workspace <code class="mono">workspaces/${escapeHtml(cfg.workspaceId)}</code> • Files stored in Supabase / OneDrive.`
                  : 'Connect your Firebase project for real-time Firestore sync across Desktop, Android, iOS &amp; Web, crew Authentication, and FCM push messaging.'}
              </p>
            </div>
            <div class="od-head-badges">
              <span class="chip ${statusBadgeClass}">${statusBadgeText}</span>
              <button type="button" class="btn btn-sm btn-secondary" id="fb-open-supabase-btn">⚡ File Storage</button>
              <button type="button" class="btn btn-sm btn-secondary" id="fb-toggle-setup">${fbShowSetup ? 'Hide Setup' : 'Configure'}</button>
              ${status.connected ? `<button type="button" class="btn btn-sm btn-danger" id="fb-disconnect-btn">Disconnect</button>` : ''}
            </div>
          </div>

          <div class="od-autosync-bar">
            <div class="fb-toggle-group">
              <label class="ditfa-check-pill od-autosync-toggle">
                <input type="checkbox" id="fb-enabled-toggle" ${cfg.enabled !== false ? 'checked' : ''} />
                <span><strong>Enable Firebase Sync</strong></span>
              </label>
              <label class="ditfa-check-pill od-autosync-toggle">
                <input type="checkbox" id="fb-realtime-toggle" ${cfg.realtimeEnabled !== false ? 'checked' : ''} />
                <span><strong>Real-time live updates</strong> (onSnapshot)</span>
              </label>
              <label class="ditfa-check-pill od-autosync-toggle">
                <input type="checkbox" id="fb-require-auth-toggle" ${cfg.requireAuth ? 'checked' : ''} />
                <span>Require sign-in</span>
              </label>
            </div>
            <div class="od-autosync-controls">
              <button type="button" class="btn btn-sm btn-secondary" id="fb-test-btn" ${!configured ? 'disabled' : ''}>Test Connection</button>
              <button type="button" class="btn btn-sm btn-primary" id="fb-sync-now-btn" ${!configured || (cfg.requireAuth && !user) ? 'disabled' : ''}>Sync Now</button>
            </div>
          </div>

          <div class="fb-metrics-row">
            <div class="fb-metric-card">
              <span class="fb-metric-label">Projects</span>
              <strong>${escapeHtml((state.projects || []).length)}</strong>
            </div>
            <div class="fb-metric-card">
              <span class="fb-metric-label">Total Points</span>
              <strong>${escapeHtml(totalPoints)}</strong>
            </div>
            <div class="fb-metric-card">
              <span class="fb-metric-label">Messages</span>
              <strong>${escapeHtml((state.messages || []).length)}</strong>
            </div>
            <div class="fb-metric-card">
              <span class="fb-metric-label">Fleet Devices</span>
              <strong>${escapeHtml(fleetDevices.length || 1)}</strong>
            </div>
          </div>

          ${cfg.lastSyncAt ? `
            <div class="od-sync-strip">
              <span>Last Firebase sync: <strong>${escapeHtml(formatRelativeTime(cfg.lastSyncAt))}</strong></span>
              ${cfg.lastSyncStatus ? `<span>• ${escapeHtml(cfg.lastSyncStatus)}</span>` : ''}
              <span>• Device: <code class="mono">${escapeHtml(selfInfo.deviceLabel)}</code></span>
            </div>
          ` : ''}

          ${fbTestResult ? `
            <div class="fb-test-banner ${fbTestResult.ok ? 'is-ok' : 'is-err'}">
              ${fbTestResult.ok
                ? `✔ Connected to Firestore in ${escapeHtml(fbTestResult.latencyMs)} ms — found ${escapeHtml(fbTestResult.projectCount)} project(s), ${escapeHtml(fbTestResult.messageCount)} message(s), ${escapeHtml(fbTestResult.deviceCount)} device(s).`
                : `✖ ${escapeHtml(fbTestResult.error)}`}
            </div>
          ` : ''}

          ${fbBusyText ? `<div class="od-busy-banner">${escapeHtml(fbBusyText)}</div>` : ''}
          ${fbError || status.lastError ? `<div class="od-error-box">${escapeHtml(fbError || status.lastError)}</div>` : ''}

          ${fbShowSetup ? `
            <div class="fb-paste-box">
              <label class="field">
                <span><strong>Quick Setup:</strong> Paste your <code>firebaseConfig</code> snippet from Firebase Console (or JSON)</span>
                <textarea class="input mono" id="fb-snippet-input" rows="4" placeholder="const firebaseConfig = {&#10;  apiKey: &quot;AIza...&quot;,&#10;  authDomain: &quot;your-project.firebaseapp.com&quot;,&#10;  projectId: &quot;your-project&quot;,&#10;  messagingSenderId: &quot;123456789&quot;,&#10;  appId: &quot;1:123456789:web:abcdef&quot;&#10;};">${escapeHtml(fbSnippetText)}</textarea>
              </label>
              <div class="form-actions" style="margin-top:8px;">
                <button type="button" class="btn btn-sm btn-secondary" id="fb-parse-snippet-btn">Parse &amp; Fill Fields</button>
              </div>
            </div>

            <form class="od-setup-form" id="fb-setup-form">
              <div class="form-grid">
                <label class="field">
                  <span>Project ID *</span>
                  <input class="input mono" name="projectId" required value="${escapeHtml(cfg.projectId)}" placeholder="my-jsi-fieldops" />
                </label>
                <label class="field">
                  <span>Web API Key *</span>
                  <input class="input mono" name="apiKey" required value="${escapeHtml(cfg.apiKey)}" placeholder="AIzaSy..." />
                </label>
                <label class="field">
                  <span>Auth Domain</span>
                  <input class="input mono" name="authDomain" value="${escapeHtml(cfg.authDomain)}" placeholder="my-jsi-fieldops.firebaseapp.com" />
                </label>
                <label class="field">
                  <span>Shared Workspace ID (Firestore path)</span>
                  <input class="input mono" name="workspaceId" value="${escapeHtml(cfg.workspaceId || DEFAULT_FIREBASE_WORKSPACE_ID)}" placeholder="jsi-fieldops-sync-v1" />
                </label>
                <label class="field">
                  <span>App ID</span>
                  <input class="input mono" name="appId" value="${escapeHtml(cfg.appId)}" placeholder="1:123456789:web:abcdef" />
                </label>
                <label class="field">
                  <span>Messaging Sender ID</span>
                  <input class="input mono" name="messagingSenderId" value="${escapeHtml(cfg.messagingSenderId)}" placeholder="123456789" />
                </label>
                <label class="field">
                  <span>Measurement ID (optional)</span>
                  <input class="input mono" name="measurementId" value="${escapeHtml(cfg.measurementId)}" placeholder="G-XXXXXXXXXX" />
                </label>
                <label class="field field-span-2">
                  <span>Web Push VAPID Public Key (FCM)</span>
                  <input class="input mono" name="vapidKey" value="${escapeHtml(cfg.vapidKey || DEFAULT_FIREBASE_VAPID_KEY)}" placeholder="BPL-..." />
                </label>
              </div>

              <div class="form-actions">
                <button type="submit" class="btn btn-primary">Save &amp; Connect Firebase</button>
                <button type="button" class="btn btn-secondary" id="fb-clear-config-btn">Clear Config</button>
              </div>
            </form>
          ` : ''}
        </section>

        <!-- Firebase Authentication -->
        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>🔐 Firebase Crew Authentication</h3>
              <p class="panel-sub">
                ${user
                  ? `Signed in as <strong>${escapeHtml(user.displayName || user.email || (user.isAnonymous ? 'Guest Crew' : user.uid))}</strong>${user.email ? ` (${escapeHtml(user.email)})` : ''}`
                  : 'Sign in with your Firebase account to access secured Firestore sync and FCM push messaging rules.'}
              </p>
            </div>
            <div class="od-head-badges">
              <span class="chip ${user ? 'od-chip-connected' : ''}">${user ? (user.isAnonymous ? '● Guest' : '● Signed In') : '○ Signed Out'}</span>
              ${user ? `<button type="button" class="btn btn-sm btn-danger" id="fb-signout-btn">Sign Out</button>` : ''}
            </div>
          </div>

          ${user ? `
            <div class="od-sync-strip">
              <span>UID: <code class="mono">${escapeHtml(user.uid)}</code></span>
              ${user.displayName ? `<span>• Name: <strong>${escapeHtml(user.displayName)}</strong></span>` : ''}
              ${user.email ? `<span>• Email: <strong>${escapeHtml(user.email)}</strong></span>` : ''}
            </div>
          ` : `
            <form class="fb-auth-form" id="fb-auth-form">
              <div class="form-grid">
                <label class="field">
                  <span>Email</span>
                  <input class="input" type="email" name="email" id="fb-auth-email" value="${escapeHtml(fbAuthEmail)}" placeholder="crew@johnstonssurveying.com" />
                </label>
                <label class="field">
                  <span>Password</span>
                  <input class="input" type="password" name="password" id="fb-auth-password" placeholder="••••••••" />
                </label>
                <label class="field field-span-2">
                  <span>Crew Display Name (for new accounts)</span>
                  <input class="input" type="text" name="displayName" id="fb-auth-name" value="${escapeHtml(fbAuthName)}" placeholder="e.g. Alex — Party Chief" />
                </label>
              </div>
              <div class="form-actions">
                <button type="submit" class="btn btn-primary" id="fb-signin-email-btn" ${!configured ? 'disabled' : ''}>Sign In with Email</button>
                <button type="button" class="btn btn-secondary" id="fb-signup-email-btn" ${!configured ? 'disabled' : ''}>Create Account</button>
                <button type="button" class="btn btn-secondary" id="fb-signin-google-btn" ${!configured ? 'disabled' : ''}>Sign In with Google</button>
                <button type="button" class="btn btn-secondary" id="fb-signin-anon-btn" ${!configured ? 'disabled' : ''}>Guest Access</button>
              </div>
            </form>
          `}
        </section>

        <!-- Firebase Cloud Messaging (FCM Web Push) -->
        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>🔔 Push Notifications (FCM)</h3>
              <p class="panel-sub">
                ${fcmActive
                  ? `Active on this device • ${escapeHtml(fbFcmDevices.length || 1)} registered crew device(s) in <code class="mono">fcmTokens/</code>.`
                  : !fcmReady
                    ? 'VAPID public key is saved. Add your Firebase <code>apiKey</code>, <code>projectId</code>, and <code>messagingSenderId</code> above to activate push alerts.'
                    : notifPermission === 'denied'
                      ? 'Notifications are blocked in browser settings. Enable them for this site to receive field alerts.'
                      : 'Receive real-time push notifications for new Messenger messages and remote project sync updates.'}
              </p>
            </div>
            <div class="od-head-badges">
              <span class="chip ${fcmActive ? 'od-chip-connected' : ''}">${fcmActive ? '● Push Active' : notifPermission === 'denied' ? '✖ Blocked' : fcmReady ? '○ Ready' : '○ Needs Config'}</span>
            </div>
          </div>

          <div class="od-autosync-bar">
            <div class="fb-toggle-group">
              <label class="ditfa-check-pill od-autosync-toggle">
                <input type="checkbox" id="fb-notify-messages-toggle" ${cfg.notifyMessages !== false ? 'checked' : ''} />
                <span><strong>Messenger alerts</strong></span>
              </label>
              <label class="ditfa-check-pill od-autosync-toggle">
                <input type="checkbox" id="fb-notify-sync-toggle" ${cfg.notifySync !== false ? 'checked' : ''} />
                <span><strong>Project sync alerts</strong></span>
              </label>
            </div>
            <div class="od-autosync-controls">
              <button type="button" class="btn btn-sm btn-secondary" id="fb-fcm-test-btn" ${notifPermission === 'unsupported' ? 'disabled' : ''}>Send Test Alert</button>
              ${fcmActive
                ? `<button type="button" class="btn btn-sm btn-danger" id="fb-fcm-disable-btn" ${fbFcmBusy ? 'disabled' : ''}>Disable Push</button>`
                : `<button type="button" class="btn btn-sm btn-primary" id="fb-fcm-enable-btn" ${!fcmReady || fbFcmBusy || (cfg.requireAuth && !user) ? 'disabled' : ''}>${fbFcmBusy ? 'Enabling…' : 'Enable Push Notifications'}</button>`}
            </div>
          </div>

          ${activeToken ? `
            <div class="od-sync-strip">
              <span>Device FCM Token: <code class="mono">${escapeHtml(activeToken.slice(0, 24))}…${escapeHtml(activeToken.slice(-8))}</code></span>
              <button type="button" class="btn btn-sm btn-secondary" id="fb-fcm-copy-token-btn">Copy Token</button>
            </div>
          ` : ''}

          ${cfg.vapidKey ? `
            <div class="od-sync-strip">
              <span>VAPID Key: <code class="mono">${escapeHtml(cfg.vapidKey.slice(0, 18))}…${escapeHtml(cfg.vapidKey.slice(-6))}</code></span>
              <span>• Service Worker: <code class="mono">sw.js</code></span>
              ${fbFcmDevices.length > 0 ? `<span>• Fleet Push Devices: <strong>${escapeHtml(fbFcmDevices.length)}</strong></span>` : ''}
            </div>
          ` : ''}

          ${fbFcmError ? `<div class="od-error-box">${escapeHtml(fbFcmError)}</div>` : ''}
        </section>
      </div>
    `;

    // --- Event bindings for Firebase tab ---
    host.querySelector('#fb-open-supabase-btn')?.addEventListener('click', () => {
      activeTab = 'supabase';
      draw();
    });

    host.querySelector('#fb-toggle-setup')?.addEventListener('click', () => {
      fbShowSetup = !fbShowSetup;
      draw();
    });

    host.querySelector('#fb-snippet-input')?.addEventListener('input', (e) => {
      fbSnippetText = e.target.value;
    });

    host.querySelector('#fb-parse-snippet-btn')?.addEventListener('click', () => {
      const parsed = parseFirebaseConfigInput(fbSnippetText);
      if (!parsed.ok) {
        fbError = parsed.error;
        toast(parsed.error);
        draw();
        return;
      }
      fbError = '';
      store.updateFirebaseConfig(parsed.config);
      toast(`Parsed Firebase config for project "${parsed.config.projectId}"`);
      draw();
    });

    host.querySelector('#fb-setup-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const nextCfg = store.updateFirebaseConfig({
        enabled: true,
        projectId: String(fd.get('projectId') || '').trim(),
        apiKey: String(fd.get('apiKey') || '').trim(),
        authDomain: String(fd.get('authDomain') || '').trim(),
        appId: String(fd.get('appId') || '').trim(),
        messagingSenderId: String(fd.get('messagingSenderId') || '').trim(),
        workspaceId: normalizeWorkspaceId(fd.get('workspaceId') || DEFAULT_FIREBASE_WORKSPACE_ID),
        measurementId: String(fd.get('measurementId') || '').trim(),
        vapidKey: String(fd.get('vapidKey') || DEFAULT_FIREBASE_VAPID_KEY).trim()
      });

      if (!isFirebaseConfigValid(nextCfg)) {
        toast('Project ID and Web API Key are required');
        return;
      }

      fbBusyText = 'Connecting to Firebase…';
      fbError = '';
      fbTestResult = null;
      draw();
      try {
        if (firebaseClient) {
          await firebaseClient.connect(nextCfg);
        }
        fbShowSetup = false;
        autoSync?.refreshStatus?.();
        if (!nextCfg.requireAuth || firebaseClient?.getCurrentUser?.()) {
          const res = await autoSync?.syncNow?.({ reason: 'firebase-connect', force: true });
          if (res?.ok) {
            toast(`Firebase connected & synced: ${res.summary}`);
          } else if (res?.error) {
            fbError = res.error;
            toast(`Firebase connected — sync note: ${res.error}`);
          } else {
            toast(`Connected to Firebase (${nextCfg.projectId})`);
          }
        } else {
          toast(`Connected to Firebase (${nextCfg.projectId}) — sign in below to sync`);
        }
      } catch (err) {
        fbError = err?.message || 'Could not connect to Firebase';
        toast(fbError);
      } finally {
        fbBusyText = '';
        draw();
      }
    });

    host.querySelector('#fb-clear-config-btn')?.addEventListener('click', async () => {
      await firebaseClient?.disconnect?.();
      store.updateFirebaseConfig({
        apiKey: '',
        authDomain: '',
        projectId: '',
        messagingSenderId: '',
        appId: '',
        measurementId: '',
        fcmEnabled: false,
        fcmToken: '',
        accountEmail: '',
        accountName: '',
        lastSyncAt: null,
        lastSyncStatus: ''
      });
      fbSnippetText = '';
      fbTestResult = null;
      fbError = '';
      fbFcmError = '';
      fbFcmDevices = [];
      fbFcmDevicesLoaded = false;
      fbShowSetup = true;
      autoSync?.refreshStatus?.();
      toast('Firebase configuration cleared');
      draw();
    });

    host.querySelector('#fb-disconnect-btn')?.addEventListener('click', async () => {
      await firebaseClient?.disconnect?.();
      store.updateFirebaseConfig({ enabled: false });
      fbTestResult = null;
      autoSync?.refreshStatus?.();
      toast('Disconnected from Firebase');
      draw();
    });

    host.querySelector('#fb-enabled-toggle')?.addEventListener('change', async (e) => {
      const enabled = e.target.checked;
      store.updateFirebaseConfig({ enabled });
      if (!enabled) {
        firebaseClient?.stopRealtimeSync?.();
      }
      autoSync?.refreshStatus?.();
      toast(enabled ? 'Firebase Sync enabled' : 'Firebase Sync paused');
      if (enabled && isFirebaseConfigValid(store.getFirebaseConfig())) {
        autoSync?.syncNow?.({ reason: 'firebase-toggle', force: true });
      }
      draw();
    });

    host.querySelector('#fb-realtime-toggle')?.addEventListener('change', async (e) => {
      const realtimeEnabled = e.target.checked;
      store.updateFirebaseConfig({ realtimeEnabled });
      if (realtimeEnabled) {
        await autoSync?.ensureFirebaseRealtime?.();
        toast('Real-time Firestore sync enabled');
      } else {
        firebaseClient?.stopRealtimeSync?.();
        toast('Real-time Firestore listener paused');
      }
      autoSync?.refreshStatus?.();
      draw();
    });

    host.querySelector('#fb-require-auth-toggle')?.addEventListener('change', (e) => {
      store.updateFirebaseConfig({ requireAuth: e.target.checked });
      autoSync?.refreshStatus?.();
      toast(e.target.checked ? 'Sync now requires Firebase sign-in' : 'Sync allowed without sign-in');
      draw();
    });

    host.querySelector('#fb-test-btn')?.addEventListener('click', async () => {
      if (!firebaseClient) return;
      fbBusyText = 'Testing Firestore connection…';
      fbError = '';
      fbTestResult = null;
      draw();
      try {
        await firebaseClient.connect(store.getFirebaseConfig());
        fbTestResult = await firebaseClient.testConnection();
        toast(fbTestResult.ok ? 'Firebase Firestore connection succeeded!' : fbTestResult.error);
      } catch (err) {
        fbTestResult = { ok: false, error: err?.message || 'Connection test failed' };
        toast(fbTestResult.error);
      } finally {
        fbBusyText = '';
        draw();
      }
    });

    host.querySelector('#fb-sync-now-btn')?.addEventListener('click', async () => {
      if (!autoSync) return;
      fbBusyText = 'Syncing with Firebase Firestore…';
      fbError = '';
      draw();
      try {
        const res = await autoSync.syncNow({ reason: 'manual', force: true });
        if (res.ok) {
          toast(`Firebase sync complete: ${res.summary}`);
        } else if (res.offline) {
          toast('Offline — changes queued for auto sync');
        } else if (res.error) {
          fbError = res.error;
          toast(res.error);
        }
      } finally {
        fbBusyText = '';
        draw();
      }
    });

    // Auth handlers
    host.querySelector('#fb-auth-email')?.addEventListener('input', (e) => {
      fbAuthEmail = e.target.value;
    });
    host.querySelector('#fb-auth-name')?.addEventListener('input', (e) => {
      fbAuthName = e.target.value;
    });

    async function afterSignIn(signedUser) {
      if (!signedUser) return;
      store.updateFirebaseConfig({
        accountEmail: signedUser.email || '',
        accountName: signedUser.displayName || ''
      });
      if (!store.getState().senderIdentity && (signedUser.displayName || signedUser.email)) {
        store.setSenderIdentity(signedUser.displayName || signedUser.email.split('@')[0]);
      }
      autoSync?.refreshStatus?.();
      toast(`Signed in to Firebase${signedUser.displayName ? ` as ${signedUser.displayName}` : signedUser.email ? ` (${signedUser.email})` : ''}`);
      await autoSync?.syncNow?.({ reason: 'firebase-signin', force: true });
    }

    host.querySelector('#fb-auth-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!firebaseClient) return;
      const fd = new FormData(e.target);
      const email = String(fd.get('email') || '').trim();
      const password = String(fd.get('password') || '');
      fbBusyText = 'Signing in to Firebase…';
      fbError = '';
      draw();
      try {
        await firebaseClient.connect(store.getFirebaseConfig());
        const signedUser = await firebaseClient.signInWithEmail(email, password);
        await afterSignIn(signedUser);
      } catch (err) {
        fbError = err?.message || 'Sign-in failed';
        toast(fbError);
      } finally {
        fbBusyText = '';
        draw();
      }
    });

    host.querySelector('#fb-signup-email-btn')?.addEventListener('click', async () => {
      if (!firebaseClient) return;
      const form = host.querySelector('#fb-auth-form');
      if (!form) return;
      const fd = new FormData(form);
      const email = String(fd.get('email') || '').trim();
      const password = String(fd.get('password') || '');
      const displayName = String(fd.get('displayName') || '').trim();
      fbBusyText = 'Creating Firebase account…';
      fbError = '';
      draw();
      try {
        await firebaseClient.connect(store.getFirebaseConfig());
        const signedUser = await firebaseClient.signUpWithEmail(email, password, displayName);
        await afterSignIn(signedUser);
      } catch (err) {
        fbError = err?.message || 'Account creation failed';
        toast(fbError);
      } finally {
        fbBusyText = '';
        draw();
      }
    });

    host.querySelector('#fb-signin-google-btn')?.addEventListener('click', async () => {
      if (!firebaseClient) return;
      fbBusyText = 'Signing in with Google…';
      fbError = '';
      draw();
      try {
        await firebaseClient.connect(store.getFirebaseConfig());
        const signedUser = await firebaseClient.signInWithGoogle();
        await afterSignIn(signedUser);
      } catch (err) {
        fbError = err?.message || 'Google sign-in failed';
        toast(fbError);
      } finally {
        fbBusyText = '';
        draw();
      }
    });

    host.querySelector('#fb-signin-anon-btn')?.addEventListener('click', async () => {
      if (!firebaseClient) return;
      fbBusyText = 'Signing in as guest…';
      fbError = '';
      draw();
      try {
        await firebaseClient.connect(store.getFirebaseConfig());
        const signedUser = await firebaseClient.signInAnonymously();
        await afterSignIn(signedUser);
      } catch (err) {
        fbError = err?.message || 'Anonymous sign-in failed';
        toast(fbError);
      } finally {
        fbBusyText = '';
        draw();
      }
    });

    host.querySelector('#fb-signout-btn')?.addEventListener('click', async () => {
      if (!firebaseClient) return;
      try {
        await firebaseClient.signOut();
        store.updateFirebaseConfig({ accountEmail: '', accountName: '' });
        autoSync?.refreshStatus?.();
        toast('Signed out of Firebase');
      } catch (err) {
        toast(err?.message || 'Sign-out failed');
      }
      draw();
    });

    // FCM Push Notification handlers
    host.querySelector('#fb-notify-messages-toggle')?.addEventListener('change', (e) => {
      const notifyMessages = e.target.checked;
      const cur = store.updateFirebaseConfig({ notifyMessages });
      if (cur.fcmToken && firebaseClient?.registerFcmTokenDoc && firebaseClient.getStatus?.().connected) {
        firebaseClient
          .registerFcmTokenDoc({
            token: cur.fcmToken,
            deviceInfo: getPlatformInfo(),
            userName: store.getState().senderIdentity || cur.accountName || '',
            notifyMessages,
            notifySync: cur.notifySync
          })
          .catch(() => {});
      }
      toast(notifyMessages ? 'Messenger alerts enabled' : 'Messenger alerts muted');
    });

    host.querySelector('#fb-notify-sync-toggle')?.addEventListener('change', (e) => {
      const notifySync = e.target.checked;
      const cur = store.updateFirebaseConfig({ notifySync });
      if (cur.fcmToken && firebaseClient?.registerFcmTokenDoc && firebaseClient.getStatus?.().connected) {
        firebaseClient
          .registerFcmTokenDoc({
            token: cur.fcmToken,
            deviceInfo: getPlatformInfo(),
            userName: store.getState().senderIdentity || cur.accountName || '',
            notifyMessages: cur.notifyMessages,
            notifySync
          })
          .catch(() => {});
      }
      toast(notifySync ? 'Project sync alerts enabled' : 'Project sync alerts muted');
    });

    host.querySelector('#fb-fcm-enable-btn')?.addEventListener('click', async () => {
      if (!firebaseClient?.enablePushNotifications) return;
      fbFcmBusy = true;
      fbFcmError = '';
      draw();
      try {
        const cur = store.getFirebaseConfig();
        await firebaseClient.connect(cur);
        const res = await firebaseClient.enablePushNotifications({
          vapidKey: cur.vapidKey || DEFAULT_FIREBASE_VAPID_KEY,
          deviceInfo: getPlatformInfo(),
          userName: store.getState().senderIdentity || cur.accountName || '',
          notifyMessages: cur.notifyMessages,
          notifySync: cur.notifySync
        });
        store.updateFirebaseConfig({
          fcmEnabled: true,
          fcmToken: res.token
        });
        fbFcmDevicesLoaded = false;
        toast('Push notifications enabled for this device!');
        await loadFcmDevices();
      } catch (err) {
        fbFcmError = err?.message || 'Could not enable push notifications.';
        toast(fbFcmError);
      } finally {
        fbFcmBusy = false;
        draw();
      }
    });

    host.querySelector('#fb-fcm-disable-btn')?.addEventListener('click', async () => {
      if (!firebaseClient?.disablePushNotifications) return;
      fbFcmBusy = true;
      fbFcmError = '';
      draw();
      try {
        await firebaseClient.disablePushNotifications({ deviceInfo: getPlatformInfo() });
        store.updateFirebaseConfig({ fcmEnabled: false, fcmToken: '' });
        fbFcmDevicesLoaded = false;
        toast('Push notifications disabled on this device');
        await loadFcmDevices();
      } catch (err) {
        fbFcmError = err?.message || 'Could not disable push notifications.';
        toast(fbFcmError);
      } finally {
        fbFcmBusy = false;
        draw();
      }
    });

    host.querySelector('#fb-fcm-copy-token-btn')?.addEventListener('click', async () => {
      const token = firebaseClient?.getStatus?.().fcmToken || store.getFirebaseConfig().fcmToken || '';
      if (!token) return;
      try {
        await navigator.clipboard.writeText(token);
        toast('Copied FCM device token');
      } catch {
        toast('Clipboard unavailable');
      }
    });

    host.querySelector('#fb-fcm-test-btn')?.addEventListener('click', async () => {
      if (typeof Notification === 'undefined') {
        toast('Notifications are not supported in this browser');
        return;
      }
      let perm = Notification.permission;
      if (perm === 'default') {
        perm = await Notification.requestPermission();
      }
      if (perm !== 'granted') {
        fbFcmError = 'Notification permission was denied. Allow notifications in browser settings.';
        toast(fbFcmError);
        draw();
        return;
      }
      const title = 'JSI FieldOps — Test Alert';
      const opts = {
        body: 'FCM & local notifications are working on this device.',
        icon: './assets/jsi-logo.jpg',
        badge: './assets/jsi-logo.jpg',
        tag: 'jsi-fieldops-test'
      };
      try {
        const reg = await navigator.serviceWorker?.getRegistration?.('./sw.js');
        if (reg?.showNotification) {
          await reg.showNotification(title, opts);
        } else {
          new Notification(title, opts);
        }
        toast('Test alert sent!');
      } catch (err) {
        fbFcmError = err?.message || 'Could not show test alert.';
        toast(fbFcmError);
      }
      draw();
    });
  }

  /* =========================================================
   * TAB 6: Supabase Storage (Files, CAD Deliverables & Backups)
   * ========================================================= */
  async function loadSupabaseListing(subfolder = sbSubfolder) {
    const cfg = store.getSupabaseConfig();
    if (!isSupabaseConfigValid(cfg)) return;
    sbLoading = true;
    sbError = '';
    sbSubfolder = normalizeSupabaseSubfolder(subfolder);
    draw();
    try {
      const res = await listSupabaseFiles({
        projectUrl: cfg.projectUrl,
        anonKey: cfg.anonKey,
        bucket: cfg.bucket,
        prefix: cfg.prefix,
        subfolder: sbSubfolder,
        publicBucket: cfg.publicBucket
      });
      sbSubfolder = res.path;
      sbFiles = res.items;
      sbLoaded = true;
    } catch (err) {
      sbError = err?.message || 'Could not list Supabase Storage files.';
    } finally {
      sbLoading = false;
      draw();
    }
  }

  async function uploadProjectToSupabase(kind, project, fb, slug) {
    if (!project) {
      toast('Select or create a project first');
      return;
    }
    const cfg = store.getSupabaseConfig();
    if (!isSupabaseConfigValid(cfg)) {
      toast('Configure Supabase Storage first');
      return;
    }
    let fileName = '';
    let content = '';
    let mime = 'text/plain;charset=utf-8';
    let targetSub = sbSubfolder;

    switch (kind) {
      case 'backup': {
        const bundle = store.exportProjectBundle(project.id);
        fileName = `${safeSlug(`${project.jobNumber}-${slug}`)}-fieldops-backup.json`;
        content = JSON.stringify(bundle, null, 2);
        mime = 'application/json';
        targetSub = targetSub || 'Backups';
        break;
      }
      case 'csv':
        fileName = `${slug}-points-pnezd.csv`;
        content = serializeCsvPoints(project.points || []);
        mime = 'text/csv;charset=utf-8';
        targetSub = targetSub || 'CAD';
        break;
      case 'dxf':
        fileName = `${slug}.dxf`;
        content = serializeDxf(project);
        mime = 'application/dxf';
        targetSub = targetSub || 'CAD';
        break;
      case 'landxml':
        fileName = `${slug}-civil3d.xml`;
        content = serializeCivil3dLandXmlEnhanced(project, fb);
        mime = 'application/xml';
        targetSub = targetSub || 'CAD';
        break;
      case 'rw5':
        fileName = `${slug}-magnet.rw5`;
        content = serializeMagnetRawRw5(project, fb);
        targetSub = targetSub || 'CAD';
        break;
      default:
        return;
    }

    sbBusyText = `Uploading ${fileName} to Supabase Storage…`;
    sbError = '';
    draw();
    try {
      const uploaded = await uploadSupabaseFile({
        projectUrl: cfg.projectUrl,
        anonKey: cfg.anonKey,
        bucket: cfg.bucket,
        prefix: cfg.prefix,
        subfolder: targetSub,
        fileName,
        content,
        contentType: mime,
        publicBucket: cfg.publicBucket
      });
      if (kind === 'dxf') markFieldBookExport('exportedDxf');
      if (kind === 'csv') markFieldBookExport('exportedPnezd');
      store.updateSupabaseConfig({
        lastSyncAt: Date.now(),
        lastSyncStatus: `Uploaded ${uploaded.name}`
      });
      toast(`Uploaded to Supabase: ${uploaded.fullPath}`);
      sbLoaded = false;
      await loadSupabaseListing(targetSub);
    } catch (err) {
      sbError = err?.message || 'Supabase Storage upload failed';
      toast(sbError);
    } finally {
      sbBusyText = '';
      draw();
    }
  }

  function renderSupabaseTab(host, project, fb, slug) {
    const cfg = store.getSupabaseConfig();
    const configured = isSupabaseConfigValid(cfg);
    const subSegs = sbSubfolder.split('/').filter(Boolean);
    const parentSub = subSegs.length > 1 ? subSegs.slice(0, -1).join('/') : '';
    const displayPath = [cfg.prefix, sbSubfolder].filter(Boolean).join('/') || '/';
    const policySql = buildSupabasePolicySql(cfg.bucket || DEFAULT_SUPABASE_BUCKET);

    if (configured && !sbLoaded && !sbLoading && !sbError) {
      queueMicrotask(() => {
        if (activeTab === 'supabase' && !sbLoaded && !sbLoading) {
          loadSupabaseListing(sbSubfolder);
        }
      });
    }

    host.innerHTML = `
      <div class="od-stack">
        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>⚡ Supabase Storage (CAD Files, Backups &amp; Attachments)</h3>
              <p class="panel-sub">
                ${configured
                  ? `Bucket <code class="mono">${escapeHtml(cfg.bucket)}</code>${cfg.prefix ? ` • Prefix <code class="mono">${escapeHtml(cfg.prefix)}</code>` : ''} • Free tier: 1 GB storage, no credit card required.`
                  : 'Connect a free Supabase project for CAD drawings, backups, field notes &amp; attachments (keeps Firebase strictly for syncing and messaging).'}
              </p>
            </div>
            <div class="od-head-badges">
              <span class="chip ${configured ? 'sb-chip-connected' : ''}">${configured ? '● Configured' : '○ Not configured'}</span>
              <button type="button" class="btn btn-sm btn-secondary" id="sb-toggle-sql">${sbShowSql ? 'Hide SQL' : 'SQL Policies'}</button>
              <button type="button" class="btn btn-sm btn-secondary" id="sb-toggle-setup">${sbShowSetup ? 'Hide Setup' : 'Configure'}</button>
            </div>
          </div>

          ${cfg.lastSyncAt ? `
            <div class="od-sync-strip">
              <span>Last Supabase action: <strong>${escapeHtml(formatRelativeTime(cfg.lastSyncAt))}</strong></span>
              ${cfg.lastSyncStatus ? `<span>• ${escapeHtml(cfg.lastSyncStatus)}</span>` : ''}
            </div>
          ` : ''}

          ${sbTestResult ? `
            <div class="fb-test-banner ${sbTestResult.ok ? 'is-ok' : 'is-err'}">
              ${sbTestResult.ok
                ? `✔ Supabase bucket <code class="mono">${escapeHtml(sbTestResult.bucket)}</code> ready (${escapeHtml(sbTestResult.latencyMs)} ms, ${escapeHtml(sbTestResult.itemCount)} item(s) at root).`
                : `✖ ${escapeHtml(sbTestResult.error)}`}
            </div>
          ` : ''}

          ${sbBusyText ? `<div class="od-busy-banner">${escapeHtml(sbBusyText)}</div>` : ''}

          ${sbShowSetup ? `
            <form class="od-setup-form" id="sb-setup-form">
              <div class="form-grid">
                <label class="field">
                  <span>Project URL *</span>
                  <input class="input mono" name="projectUrl" required value="${escapeHtml(cfg.projectUrl)}" placeholder="https://xyzcompany.supabase.co" />
                </label>
                <label class="field">
                  <span>Bucket Name *</span>
                  <input class="input mono" name="bucket" required value="${escapeHtml(cfg.bucket || DEFAULT_SUPABASE_BUCKET)}" placeholder="fieldops" />
                </label>
                <label class="field field-span-2">
                  <span>Anon / Publishable Key *</span>
                  <input class="input mono" name="anonKey" required value="${escapeHtml(cfg.anonKey)}" placeholder="sb_publishable_... or eyJhbGci..." />
                </label>
                <label class="field">
                  <span>Root Folder Prefix (optional)</span>
                  <input class="input mono" name="prefix" value="${escapeHtml(cfg.prefix ?? DEFAULT_SUPABASE_PREFIX)}" placeholder="jsi-fieldops-sync-v1" />
                </label>
                <label class="field" style="justify-content:flex-end;">
                  <span style="display:flex;align-items:center;gap:8px;">
                    <input type="checkbox" name="publicBucket" ${cfg.publicBucket ? 'checked' : ''} />
                    <span>Public bucket (uses direct public links)</span>
                  </span>
                </label>
              </div>
              <div class="form-actions">
                <button type="submit" class="btn btn-primary">Save &amp; Test Bucket</button>
                <button type="button" class="btn btn-secondary" id="sb-clear-config-btn">Clear Config</button>
              </div>
              <p class="muted-small" style="margin-top:8px;">
                Find these in Supabase Dashboard → <strong>Project Settings → API</strong> (Project URL &amp; Publishable/Anon key). Create the bucket under <strong>Storage → New bucket</strong>.
              </p>
            </form>
          ` : ''}

          ${sbShowSql ? `
            <div class="sb-sql-box">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
                <strong>Supabase Storage Bucket &amp; RLS Policy SQL</strong>
                <button type="button" class="btn btn-sm btn-secondary" id="sb-copy-sql-btn">Copy SQL</button>
              </div>
              <pre class="mono sb-sql-pre">${escapeHtml(policySql)}</pre>
              <p class="muted-small" style="margin:6px 0 0;">
                Paste into Supabase Dashboard → <strong>SQL Editor → New query</strong> and click <strong>Run</strong>. Restrict the policies to your crew role or IP/domain as needed.
              </p>
            </div>
          ` : ''}
        </section>

        <div class="ie-grid">
          <section class="panel ie-card">
            <div class="panel-header">
              <div>
                <h3>Send Project to Supabase Storage</h3>
                <p class="panel-sub">
                  ${project
                    ? `Active job: <strong>${escapeHtml(project.jobNumber)} • ${escapeHtml(project.name)}</strong>`
                    : 'Create or sync a project to upload deliverables.'}
                </p>
              </div>
            </div>

            <div class="export-list">
              <div class="export-row">
                <div>
                  <strong>Full Project Backup (.json)</strong>
                  <p class="muted-small">Saves points, linework, notes, field book &amp; sketch to <code>Backups/</code></p>
                </div>
                <button type="button" class="btn btn-sm btn-primary" data-sb-upload="backup" ${!configured || !project ? 'disabled' : ''}>Backup Now</button>
              </div>
              <div class="export-row">
                <div>
                  <strong>AutoCAD Drawing (.dxf)</strong>
                  <p class="muted-small">2D/3D points, linework &amp; layers for CAD drafting</p>
                </div>
                <button type="button" class="btn btn-sm btn-secondary" data-sb-upload="dxf" ${!configured || !project ? 'disabled' : ''}>Upload DXF</button>
              </div>
              <div class="export-row">
                <div>
                  <strong>Civil 3D LandXML 1.2 (.xml)</strong>
                  <p class="muted-small">CgPoints, PlanFeatures, Parcels &amp; coordinate system</p>
                </div>
                <button type="button" class="btn btn-sm btn-secondary" data-sb-upload="landxml" ${!configured || !project ? 'disabled' : ''}>Upload XML</button>
              </div>
              <div class="export-row">
                <div>
                  <strong>Points PNEZD (.csv)</strong>
                  <p class="muted-small">Survey point table ready for Civil 3D &amp; MAGNET</p>
                </div>
                <button type="button" class="btn btn-sm btn-secondary" data-sb-upload="csv" ${!configured || !project ? 'disabled' : ''}>Upload CSV</button>
              </div>
              <div class="export-row">
                <div>
                  <strong>Topcon MAGNET Raw (.rw5)</strong>
                  <p class="muted-small">Raw observation log with setup &amp; F2F codes</p>
                </div>
                <button type="button" class="btn btn-sm btn-secondary" data-sb-upload="rw5" ${!configured || !project ? 'disabled' : ''}>Upload RW5</button>
              </div>
              <div class="export-row">
                <div>
                  <strong>Upload Any Local File (.dwg, .dxf, .pdf, photos)</strong>
                  <p class="muted-small">Uploads directly into current Supabase Storage folder (up to 50 MB)</p>
                </div>
                <label class="btn btn-sm btn-secondary od-file-label ${!configured ? 'is-disabled' : ''}">
                  Choose File
                  <input type="file" id="sb-upload-input" hidden ${!configured ? 'disabled' : ''} />
                </label>
              </div>
            </div>
          </section>

          <section class="panel ie-card">
            <div class="panel-header">
              <div>
                <h3>Supabase Storage Browser</h3>
                <p class="panel-sub">
                  ${configured
                    ? `Bucket: <code class="mono">${escapeHtml(cfg.bucket)}</code>`
                    : 'Enter your Supabase URL, key &amp; bucket above to browse and share files.'}
                </p>
              </div>
              <div class="od-browser-controls">
                <button type="button" class="btn btn-sm btn-secondary" id="sb-test-btn" ${!configured ? 'disabled' : ''}>Test Bucket</button>
                <button type="button" class="btn btn-sm btn-secondary" id="sb-up-btn" ${!configured || !sbSubfolder ? 'disabled' : ''}>↑ Up</button>
                <button type="button" class="btn btn-sm btn-secondary" id="sb-refresh-btn" ${!configured ? 'disabled' : ''}>↻ Refresh</button>
              </div>
            </div>

            ${configured ? `
              <div class="od-path-bar" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;">
                <span class="mono">${escapeHtml(displayPath)}</span>
                <div style="display:flex;gap:4px;flex-wrap:wrap;">
                  ${['', ...SUPABASE_SUBFOLDERS].map((sub) => {
                    const label = sub || 'Root';
                    const active = sbSubfolder === sub;
                    return `<button type="button" class="btn btn-sm ${active ? 'btn-primary' : 'btn-secondary'}" data-sb-jump-dir="${escapeHtml(sub)}">${label}</button>`;
                  }).join('')}
                </div>
              </div>
              ${sbError ? `<div class="od-error-box">${escapeHtml(sbError)}</div>` : ''}
              ${sbLoading
                ? `<div class="empty-state">Loading Supabase Storage files…</div>`
                : sbFiles.length === 0
                  ? `<div class="empty-state">No files in this folder yet. Upload a backup or deliverable on the left.</div>`
                  : `<div class="od-file-list">
                      ${sbFiles.map((item) => `
                        <div class="od-file-row">
                          <div class="od-file-info">
                            <strong>${item.isFolder ? '📁' : '📄'} ${escapeHtml(item.name)}</strong>
                            <span class="muted-small">${item.isFolder ? 'Folder' : `${escapeHtml(formatFileSize(item.size))}${item.updated ? ` • ${escapeHtml(formatRelativeTime(item.updated))}` : ''}`}</span>
                          </div>
                          <div class="od-file-actions">
                            ${item.isFolder
                              ? `<button type="button" class="btn btn-sm btn-secondary" data-sb-open-dir="${escapeHtml(item.name)}">Open</button>`
                              : `
                                <button type="button" class="btn btn-sm btn-primary" data-sb-import="${escapeHtml(item.fullPath)}">Import</button>
                                <button type="button" class="btn btn-sm btn-secondary" data-sb-dl="${escapeHtml(item.fullPath)}">Download</button>
                                <button type="button" class="btn btn-sm btn-secondary" data-sb-copy="${escapeHtml(item.fullPath)}">Link</button>
                                <button type="button" class="btn btn-sm btn-danger" data-sb-del="${escapeHtml(item.fullPath)}">Delete</button>
                              `}
                          </div>
                        </div>
                      `).join('')}
                    </div>`}
            ` : `
              <div class="empty-state">
                Connect your free Supabase Storage bucket above to back up and share DWG/DXF drawings, backups, and field files.
              </div>
            `}
          </section>
        </div>
      </div>
    `;

    // --- Event bindings for Supabase Storage tab ---
    host.querySelector('#sb-toggle-setup')?.addEventListener('click', () => {
      sbShowSetup = !sbShowSetup;
      draw();
    });

    host.querySelector('#sb-toggle-sql')?.addEventListener('click', () => {
      sbShowSql = !sbShowSql;
      draw();
    });

    host.querySelector('#sb-copy-sql-btn')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(policySql);
        toast('Copied Supabase RLS policy SQL');
      } catch {
        toast('Clipboard unavailable');
      }
    });

    host.querySelector('#sb-setup-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const rawUrl = String(fd.get('projectUrl') || '').trim();
      const normalizedUrl = normalizeSupabaseUrl(rawUrl);
      if (!normalizedUrl) {
        sbError = 'Enter a valid https:// Supabase Project URL (e.g. https://xyz.supabase.co).';
        toast(sbError);
        draw();
        return;
      }
      const nextCfg = store.updateSupabaseConfig({
        enabled: true,
        projectUrl: normalizedUrl,
        bucket: normalizeSupabaseBucket(fd.get('bucket') || DEFAULT_SUPABASE_BUCKET),
        anonKey: String(fd.get('anonKey') || '').trim(),
        prefix: normalizeSupabaseSubfolder(fd.get('prefix') || ''),
        publicBucket: Boolean(fd.get('publicBucket'))
      });
      if (!isSupabaseConfigValid(nextCfg)) {
        toast('Project URL, Anon/Publishable Key, and Bucket name are required');
        return;
      }
      sbBusyText = 'Testing Supabase Storage bucket…';
      sbError = '';
      sbTestResult = null;
      draw();
      try {
        sbTestResult = await testSupabaseStorage(nextCfg);
        if (sbTestResult.ok) {
          sbShowSetup = false;
          sbLoaded = false;
          toast(`Connected to Supabase bucket "${nextCfg.bucket}"`);
          await loadSupabaseListing(sbSubfolder);
        } else {
          sbError = sbTestResult.error;
          toast(sbTestResult.error);
        }
      } finally {
        sbBusyText = '';
        draw();
      }
    });

    host.querySelector('#sb-clear-config-btn')?.addEventListener('click', () => {
      store.updateSupabaseConfig({
        projectUrl: '',
        anonKey: '',
        bucket: DEFAULT_SUPABASE_BUCKET,
        prefix: DEFAULT_SUPABASE_PREFIX,
        publicBucket: false,
        lastSyncAt: null,
        lastSyncStatus: ''
      });
      sbFiles = [];
      sbLoaded = false;
      sbError = '';
      sbTestResult = null;
      sbShowSetup = true;
      toast('Supabase Storage configuration cleared');
      draw();
    });

    host.querySelector('#sb-test-btn')?.addEventListener('click', async () => {
      sbBusyText = 'Testing Supabase Storage bucket…';
      sbError = '';
      sbTestResult = null;
      draw();
      try {
        sbTestResult = await testSupabaseStorage(store.getSupabaseConfig());
        toast(sbTestResult.ok ? 'Supabase Storage bucket is ready!' : sbTestResult.error);
      } finally {
        sbBusyText = '';
        draw();
      }
    });

    host.querySelectorAll('[data-sb-upload]').forEach((btn) => {
      btn.addEventListener('click', () => {
        uploadProjectToSupabase(btn.getAttribute('data-sb-upload'), project, fb, slug);
      });
    });

    host.querySelector('#sb-upload-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      sbBusyText = `Uploading ${file.name} to Supabase Storage…`;
      sbError = '';
      draw();
      try {
        const buf = await file.arrayBuffer();
        const uploaded = await uploadSupabaseFile({
          ...cfg,
          subfolder: sbSubfolder,
          fileName: file.name,
          content: buf,
          contentType: file.type || 'application/octet-stream'
        });
        store.updateSupabaseConfig({
          lastSyncAt: Date.now(),
          lastSyncStatus: `Uploaded ${uploaded.name}`
        });
        toast(`Uploaded ${uploaded.name} to Supabase Storage`);
        await loadSupabaseListing(sbSubfolder);
      } catch (err) {
        sbError = err?.message || 'Supabase Storage upload failed';
        toast(sbError);
      } finally {
        sbBusyText = '';
        draw();
      }
    });

    host.querySelectorAll('[data-sb-jump-dir]').forEach((btn) => {
      btn.addEventListener('click', () => {
        loadSupabaseListing(btn.getAttribute('data-sb-jump-dir') || '');
      });
    });

    host.querySelector('#sb-refresh-btn')?.addEventListener('click', () => {
      loadSupabaseListing(sbSubfolder);
    });

    host.querySelector('#sb-up-btn')?.addEventListener('click', () => {
      loadSupabaseListing(parentSub);
    });

    host.querySelectorAll('[data-sb-open-dir]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.getAttribute('data-sb-open-dir');
        const next = sbSubfolder ? `${sbSubfolder}/${name}` : name;
        loadSupabaseListing(next);
      });
    });

    host.querySelectorAll('[data-sb-import]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const fullPath = btn.getAttribute('data-sb-import');
        const item = sbFiles.find((f) => f.fullPath === fullPath);
        if (!item) return;
        sbBusyText = `Downloading ${item.name} from Supabase Storage…`;
        draw();
        try {
          const isBin = item.name.toLowerCase().endsWith('.dwg');
          const file = await downloadSupabaseFile({
            ...cfg,
            fullPath: item.fullPath,
            asArrayBuffer: isBin
          });
          await importContentIntoProject(item.name, file.content, isBin);
        } catch (err) {
          toast(err?.message || 'Could not import file from Supabase Storage');
        } finally {
          sbBusyText = '';
          draw();
        }
      });
    });

    host.querySelectorAll('[data-sb-dl]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const fullPath = btn.getAttribute('data-sb-dl');
        const item = sbFiles.find((f) => f.fullPath === fullPath);
        if (!item) return;
        try {
          const file = await downloadSupabaseFile({
            ...cfg,
            fullPath: item.fullPath,
            asArrayBuffer: true
          });
          triggerDownload(item.name, new Blob([file.content]));
          toast(`Downloaded ${item.name}`);
        } catch (err) {
          toast(err?.message || 'Download failed');
        }
      });
    });

    host.querySelectorAll('[data-sb-copy]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const fullPath = btn.getAttribute('data-sb-copy');
        const item = sbFiles.find((f) => f.fullPath === fullPath);
        if (!item) return;
        try {
          const url =
            item.publicUrl ||
            (await createSupabaseShareUrl({
              ...cfg,
              fullPath: item.fullPath,
              expiresIn: 3600
            }));
          await navigator.clipboard.writeText(url);
          toast(
            cfg.publicBucket
              ? `Copied public link for ${item.name}`
              : `Copied 1-hour share link for ${item.name}`
          );
        } catch (err) {
          toast(err?.message || 'Could not create Supabase link');
        }
      });
    });

    host.querySelectorAll('[data-sb-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const fullPath = btn.getAttribute('data-sb-del');
        const item = sbFiles.find((f) => f.fullPath === fullPath);
        if (!item) return;
        try {
          await deleteSupabaseFile({
            ...cfg,
            fullPath: item.fullPath
          });
          toast(`Deleted ${item.name} from Supabase Storage`);
          await loadSupabaseListing(sbSubfolder);
        } catch (err) {
          toast(err?.message || 'Delete failed');
        }
      });
    });
  }

  draw();

  return () => {
    destroyed = true;
    if (typeof unsubFirebaseStatus === 'function') {
      unsubFirebaseStatus();
    }
  };
}
