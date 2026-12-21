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

export function renderImportExport(container, { store, openViewer, toast }) {
  let activeTab = 'general'; // 'general' | 'magnet' | 'civil3d'
  let pasteText = '';
  let pointFormat = 'auto';
  let exportOrder = 'pnezd';
  let magnetOrder = 'pnezd';
  let busyMessage = '';
  let preview = null;
  let translatorInput = '500,5080.00,5060.00,413.20,EOP1 ST\n501,5082.50,5110.00,413.50,EOP1\n502,5085.00,5165.00,413.90,EOP1 END\n503,5100.00,5100.00,414.00,BLDG1 ST\n504,5100.00,5140.00,414.00,BLDG1\n505,5128.00,5140.00,414.00,BLDG1 CLOSE';
  let translatorOutput = '';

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
      const content = await file.text();
      pasteText = content.length <= 40000 ? content : '';
      activeTab = 'general';
      parseTextInput(content, file.name);
      toast(`Loaded ${file.name}`);
    } catch {
      toast('Could not read file');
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
    const project = store.getActiveProject();
    if (!project) {
      container.innerHTML = `<div class="empty-state">Select a project first.</div>`;
      return;
    }

    const fb = store.getFieldBook();
    const slug = safeSlug(project.name);

    container.innerHTML = `
      <div class="ie-top-bar">
        <div class="subtab-bar" role="tablist" aria-label="Import / Export mode">
          <button type="button" role="tab" aria-selected="${activeTab === 'general'}" class="subtab-btn ${activeTab === 'general' ? 'active' : ''}" data-ie-tab="general">⇄ All Formats</button>
          <button type="button" role="tab" aria-selected="${activeTab === 'magnet'}" class="subtab-btn ${activeTab === 'magnet' ? 'active' : ''}" data-ie-tab="magnet">📡 Topcon MAGNET Field</button>
          <button type="button" role="tab" aria-selected="${activeTab === 'civil3d'}" class="subtab-btn ${activeTab === 'civil3d' ? 'active' : ''}" data-ie-tab="civil3d">📐 Autodesk Civil 3D</button>
        </div>
        <span class="chip">${escapeHtml(project.points.length)} pts • ${escapeHtml(project.linework.length)} lines</span>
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
    if (activeTab === 'magnet') {
      renderMagnetTab(host, project, fb, slug);
    } else if (activeTab === 'civil3d') {
      renderCivil3dTab(host, project, fb, slug);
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
            <button type="button" class="btn btn-danger" id="ie-reset-btn">Reset Demo Data</button>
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
      toast('Demo data restored');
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

  draw();
}
