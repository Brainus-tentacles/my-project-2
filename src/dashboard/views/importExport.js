import {
  escapeHtml,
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
  serializeFbk,
  serializeLandXml,
  serializeTxtPoints,
  summarizeEntityCounts
} from '../cadFormats.js';
import { exportDwgFile, parseDwgFile } from '../dwgBridge.js';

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
  let pasteText = '';
  let pointFormat = 'auto';
  let exportOrder = 'pnezd';
  let busyMessage = '';
  let preview = null;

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
      parseTextInput(content, file.name);
      toast(`Loaded ${file.name}`);
    } catch {
      toast('Could not read file');
    }
  }

  function commitPreview(goToViewer = false) {
    if (!preview) return;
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

    const slug = safeSlug(project.name);
    const cadCount = (project.cadEntities || []).length;
    const entityBreakdown = preview ? summarizeEntityCounts(preview.cadEntities) : {};
    const breakdownEntries = Object.entries(entityBreakdown);
    const canImport =
      preview &&
      (preview.points.length > 0 ||
        preview.linework.length > 0 ||
        preview.cadEntities.length > 0 ||
        Boolean(preview.thumbnailDataUrl));

    container.innerHTML = `
      <div class="ie-grid">
        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>Import AutoCAD, Civil 3D &amp; Survey Files</h3>
              <p class="panel-sub">Load into <strong>${escapeHtml(project.name)}</strong></p>
              <div class="format-badge-row">
                <span class="chip">.DWG</span>
                <span class="chip">.DXF</span>
                <span class="chip">LandXML .XML</span>
                <span class="chip">.FBK</span>
                <span class="chip">.SCR</span>
                <span class="chip">.TXT / .CSV</span>
                <span class="chip">.PTS / .XYZ / .ASC / .NEZ</span>
                <span class="chip">.GeoJSON</span>
              </div>
            </div>
          </div>

          <div class="dropzone" id="ie-dropzone" tabindex="0" role="button" aria-label="Upload CAD or survey file">
            <div class="dropzone-icon">⬆</div>
            <div><strong>Drop .dwg, .dxf, .xml, .fbk, .scr, .txt, .csv, .pts, or .geojson here</strong></div>
            <div class="muted-small">or click to browse from your device</div>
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
            <label for="ie-paste" class="field-label">Or paste DXF / LandXML / FBK / SCR / TXT:</label>
            <div class="sample-btns">
              <button type="button" class="btn btn-sm btn-secondary" id="ie-sample-csv">Sample TXT</button>
              <button type="button" class="btn btn-sm btn-secondary" id="ie-sample-dxf">Sample DXF</button>
              <button type="button" class="btn btn-sm btn-secondary" id="ie-sample-xml">Sample LandXML</button>
            </div>
          </div>
          <textarea id="ie-paste" class="input textarea mono" rows="5" placeholder="Paste DXF, LandXML, FBK, SCR, or PNEZD/PENZD points…">${escapeHtml(pasteText)}</textarea>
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
                <span class="chip">${preview.points.length} pts • ${preview.cadEntities.length} CAD ent</span>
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
                    ${preview.kind === 'bundle' ? 'Import as New Project' : `Import into ${escapeHtml(project.jobNumber || 'Project')}`}
                  </button>
                  <button type="button" class="btn btn-primary" id="ie-confirm-view-btn">
                    Import &amp; Open Viewer &raquo;
                  </button>
                </div>
              ` : ''}
            </div>
          ` : ''}
        </section>

        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>Export AutoCAD, Civil 3D &amp; Survey Files</h3>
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
                <p class="muted-small">Full AC1015 DXF with LAYER table, POINT, TEXT, LWPOLYLINE, ARC, CIRCLE, 3DFACE</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="exp-dxf">Download .dxf</button>
            </div>

            <div class="export-row">
              <div>
                <strong>Civil 3D LandXML (.xml)</strong>
                <p class="muted-small">LandXML 1.2 with CgPoints, PlanFeatures &amp; TIN Surface faces</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="exp-xml">Download .xml</button>
            </div>

            <div class="export-row">
              <div>
                <strong>Civil 3D Field Book (.fbk)</strong>
                <p class="muted-small">NEZ point records and BEG/CONT/END linework figures</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="exp-fbk">Download .fbk</button>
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
                <strong>Civil 3D Point File (.txt)</strong>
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

    const dropzone = container.querySelector('#ie-dropzone');
    const fileInput = container.querySelector('#ie-file-input');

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

    container.querySelector('#ie-pt-fmt')?.addEventListener('change', (e) => {
      pointFormat = e.target.value;
      if (pasteText.trim()) parseTextInput(pasteText, preview?.filename || '');
    });

    container.querySelector('#exp-txt-order')?.addEventListener('change', (e) => {
      exportOrder = e.target.value;
    });

    const paste = container.querySelector('#ie-paste');
    paste?.addEventListener('input', (e) => {
      pasteText = e.target.value;
    });

    container.querySelector('#ie-sample-csv')?.addEventListener('click', () => {
      pasteText = SAMPLE_CSV;
      parseTextInput(pasteText, 'sample-topo.txt');
    });
    container.querySelector('#ie-sample-dxf')?.addEventListener('click', () => {
      pasteText = SAMPLE_DXF;
      parseTextInput(pasteText, 'sample-site-plan.dxf');
    });
    container.querySelector('#ie-sample-xml')?.addEventListener('click', () => {
      pasteText = SAMPLE_LANDXML;
      parseTextInput(pasteText, 'sample-surface.xml');
    });

    container.querySelector('#ie-clear-btn')?.addEventListener('click', () => {
      pasteText = '';
      preview = null;
      draw();
    });

    container.querySelector('#ie-parse-btn')?.addEventListener('click', () => {
      pasteText = paste?.value || '';
      parseTextInput(pasteText, 'pasted-data');
    });

    container.querySelector('#ie-confirm-btn')?.addEventListener('click', () => commitPreview(false));
    container.querySelector('#ie-confirm-view-btn')?.addEventListener('click', () => commitPreview(true));

    // Exports
    container.querySelector('#exp-dwg')?.addEventListener('click', async () => {
      busyMessage = 'Preparing AutoCAD DWG export…';
      draw();
      try {
        const res = await exportDwgFile(project, slug);
        if (res.kind === 'dwg') {
          triggerDownload(res.filename, new Blob([res.bytes], { type: 'application/acad' }));
          toast(`Downloaded binary ${res.filename}`);
        } else {
          triggerDownload(res.filename, res.text, 'application/dxf');
          toast(res.reason);
        }
      } finally {
        busyMessage = '';
        draw();
      }
    });

    container.querySelector('#exp-dxf')?.addEventListener('click', () => {
      triggerDownload(`${slug}.dxf`, serializeDxf(project), 'application/dxf');
      toast('Downloaded AutoCAD .dxf');
    });

    container.querySelector('#exp-xml')?.addEventListener('click', () => {
      triggerDownload(`${slug}.xml`, serializeLandXml(project), 'application/xml');
      toast('Downloaded Civil 3D LandXML .xml');
    });

    container.querySelector('#exp-fbk')?.addEventListener('click', () => {
      triggerDownload(`${slug}.fbk`, serializeFbk(project), 'text/plain;charset=utf-8');
      toast('Downloaded Civil 3D Field Book .fbk');
    });

    container.querySelector('#exp-scr')?.addEventListener('click', () => {
      triggerDownload(`${slug}.scr`, serializeAutoCadScript(project), 'text/plain;charset=utf-8');
      toast('Downloaded AutoCAD Script .scr');
    });

    container.querySelector('#exp-txt')?.addEventListener('click', () => {
      const order = exportOrder.startsWith('penzd') ? 'penzd' : 'pnezd';
      const delimiter = exportOrder.endsWith('-tab') ? '\t' : exportOrder.endsWith('-space') ? ' ' : ',';
      const content = serializeTxtPoints(project.points, { delimiter, order, includeHeader: true });
      triggerDownload(`${slug}-${order}.txt`, content, 'text/plain;charset=utf-8');
      toast(`Downloaded ${order.toUpperCase()} .txt`);
    });

    container.querySelector('#exp-csv')?.addEventListener('click', () => {
      triggerDownload(`${slug}-points.csv`, serializeCsvPoints(project.points), 'text/csv;charset=utf-8');
      toast('Downloaded CSV point file');
    });

    container.querySelector('#exp-csv-copy')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(serializeCsvPoints(project.points));
        toast('CSV copied to clipboard');
      } catch {
        toast('Clipboard unavailable — use Download');
      }
    });

    container.querySelector('#exp-geojson')?.addEventListener('click', () => {
      triggerDownload(`${slug}.geojson`, JSON.stringify(serializeGeoJson(project), null, 2), 'application/geo+json');
      toast('Downloaded GeoJSON');
    });

    container.querySelector('#exp-json')?.addEventListener('click', () => {
      triggerDownload(`${slug}-backup.json`, JSON.stringify(store.exportProjectBundle(project.id), null, 2), 'application/json');
      toast('Downloaded project backup JSON');
    });

    container.querySelector('#ie-view-btn')?.addEventListener('click', () => openViewer(null));

    container.querySelector('#ie-reset-btn')?.addEventListener('click', () => {
      store.resetDemoData();
      pasteText = '';
      preview = null;
      toast('Demo data restored');
      draw();
    });
  }

  draw();
}
