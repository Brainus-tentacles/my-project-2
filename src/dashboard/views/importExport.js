import {
  escapeHtml,
  parseCsvPoints,
  parseGeoJson,
  serializeCsvPoints,
  serializeDxf,
  serializeGeoJson
} from '../geo.js';

const SAMPLE_CSV = `Point,Northing,Easting,Elevation,Description,Layer
120,5095.000,5260.000,415.200,FH HYDRANT,Utility
121,5140.500,5264.200,416.800,UP POLE #44,Utility
122,5210.000,5162.500,419.100,OAK TREE 24IN,Topo
123,5122.400,5018.000,414.400,FENCE POST,Boundary`;

function triggerDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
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
  let csvText = '';
  let preview = null; // { kind: 'points' | 'geojson' | 'bundle', label, points, linework, bundle, errors }

  function parseInput(rawText, filename = '') {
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
            label: `Full Project Backup: ${obj.project.name || 'Unnamed'}`,
            points: obj.project.points || [],
            linework: obj.project.linework || [],
            bundle: obj,
            errors: []
          };
          draw();
          return;
        }
      } catch {
        // Fall through to GeoJSON error reporter
      }

      const gj = parseGeoJson(trimmed);
      preview = {
        kind: 'geojson',
        label: filename || 'GeoJSON FeatureCollection',
        points: gj.points,
        linework: gj.linework,
        errors: gj.errors
      };
      draw();
      return;
    }

    const parsed = parseCsvPoints(trimmed);
    preview = {
      kind: 'points',
      label: filename || 'PNEZD CSV Data',
      points: parsed.points,
      linework: [],
      errors: parsed.errors
    };
    draw();
  }

  function handleFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      csvText = content;
      parseInput(content, file.name);
      toast(`Loaded ${file.name}`);
    };
    reader.onerror = () => toast('Could not read file');
    reader.readAsText(file);
  }

  function draw() {
    const project = store.getActiveProject();
    if (!project) {
      container.innerHTML = `<div class="empty-state">Select a project first.</div>`;
      return;
    }

    const slug = safeSlug(project.name);

    container.innerHTML = `
      <div class="ie-grid">
        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>Import Survey Data</h3>
              <p class="panel-sub">Load CSV (PNEZD), GeoJSON, or a FieldOps JSON backup into <strong>${escapeHtml(project.name)}</strong>.</p>
            </div>
          </div>

          <div class="dropzone" id="ie-dropzone" tabindex="0" role="button" aria-label="Upload survey file">
            <div class="dropzone-icon">⬆</div>
            <div><strong>Drop .csv, .txt, .geojson, or .json here</strong></div>
            <div class="muted-small">or click to browse from your device</div>
            <input id="ie-file-input" type="file" accept=".csv,.txt,.geojson,.json" hidden />
          </div>

          <div class="ie-paste-head">
            <label for="ie-paste" class="field-label">Or paste PNEZD CSV directly:</label>
            <button type="button" class="btn btn-sm btn-secondary" id="ie-sample-btn">Load Sample CSV</button>
          </div>
          <textarea id="ie-paste" class="input textarea mono" rows="5" placeholder="Point,Northing,Easting,Elevation,Description,Layer">${escapeHtml(csvText)}</textarea>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary" id="ie-clear-btn">Clear</button>
            <button type="button" class="btn btn-primary" id="ie-parse-btn">Preview Data</button>
          </div>

          ${preview ? `
            <div class="preview-box">
              <div class="preview-head">
                <strong>${escapeHtml(preview.label)}</strong>
                <span class="chip">${preview.points.length} pts${preview.linework.length ? ` • ${preview.linework.length} lines` : ''}</span>
              </div>
              ${preview.errors.length > 0
                ? `<div class="error-list">${preview.errors.slice(0, 4).map((err) => `<div>⚠ ${escapeHtml(err)}</div>`).join('')}</div>`
                : ''}
              ${preview.points.length > 0 ? `
                <div class="table-wrap preview-table-wrap">
                  <table class="data-table">
                    <thead><tr><th>Pt#</th><th>Northing</th><th>Easting</th><th>Elev</th><th>Code</th><th>Layer</th></tr></thead>
                    <tbody>
                      ${preview.points
                        .slice(0, 8)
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
                ${preview.points.length > 8 ? `<div class="muted-small">+ ${preview.points.length - 8} more points…</div>` : ''}
                <div class="form-actions">
                  <button type="button" class="btn btn-primary" id="ie-confirm-btn">
                    ${preview.kind === 'bundle' ? 'Import as New Project' : `Import into ${escapeHtml(project.jobNumber || 'Active Project')}`}
                  </button>
                </div>
              ` : ''}
            </div>
          ` : ''}
        </section>

        <section class="panel ie-card">
          <div class="panel-header">
            <div>
              <h3>Export Active Project</h3>
              <p class="panel-sub">${escapeHtml(project.name)} — ${project.points.length} pts, ${project.linework.length} linework, ${project.notes.length} notes.</p>
            </div>
          </div>

          <div class="export-list">
            <div class="export-row">
              <div>
                <strong>CSV Point File (PNEZD)</strong>
                <p class="muted-small">Point, Northing, Easting, Elevation, Description, Layer</p>
              </div>
              <div class="export-btns">
                <button type="button" class="btn btn-sm btn-secondary" id="exp-csv-copy">Copy</button>
                <button type="button" class="btn btn-sm btn-primary" id="exp-csv">Download .csv</button>
              </div>
            </div>

            <div class="export-row">
              <div>
                <strong>AutoCAD DXF Drawing</strong>
                <p class="muted-small">ASCII DXF with POINT, TEXT, and LWPOLYLINE entities</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="exp-dxf">Download .dxf</button>
            </div>

            <div class="export-row">
              <div>
                <strong>GeoJSON FeatureCollection</strong>
                <p class="muted-small">GIS-ready points and linework strings with attributes</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="exp-geojson">Download .geojson</button>
            </div>

            <div class="export-row">
              <div>
                <strong>Full Project Backup (JSON)</strong>
                <p class="muted-small">Includes points, linework, field notes, and metadata</p>
              </div>
              <button type="button" class="btn btn-sm btn-primary" id="exp-json">Download .json</button>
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
    fileInput?.addEventListener('change', (e) => handleFile(e.target.files?.[0]));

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

    const paste = container.querySelector('#ie-paste');
    paste?.addEventListener('input', (e) => {
      csvText = e.target.value;
    });

    container.querySelector('#ie-sample-btn')?.addEventListener('click', () => {
      csvText = SAMPLE_CSV;
      parseInput(csvText, 'sample-topo.csv');
    });

    container.querySelector('#ie-clear-btn')?.addEventListener('click', () => {
      csvText = '';
      preview = null;
      draw();
    });

    container.querySelector('#ie-parse-btn')?.addEventListener('click', () => {
      csvText = paste?.value || '';
      parseInput(csvText, 'pasted-data');
    });

    container.querySelector('#ie-confirm-btn')?.addEventListener('click', () => {
      if (!preview) return;
      if (preview.kind === 'bundle' && preview.bundle) {
        store.importProjectBundle(preview.bundle);
        toast('Project backup imported & set active');
      } else {
        const res = store.bulkImportData({
          points: preview.points,
          linework: preview.linework
        });
        toast(`Imported ${res.addedPoints} new pts, ${res.updatedPoints} updated, ${res.addedLinework} lines`);
      }
      csvText = '';
      preview = null;
      draw();
    });

    container.querySelector('#exp-csv')?.addEventListener('click', () => {
      triggerDownload(`${slug}-points.csv`, serializeCsvPoints(project.points), 'text/csv;charset=utf-8');
      toast('Downloaded CSV point file');
    });

    container.querySelector('#exp-csv-copy')?.addEventListener('click', async () => {
      const text = serializeCsvPoints(project.points);
      try {
        await navigator.clipboard.writeText(text);
        toast('CSV copied to clipboard');
      } catch {
        toast('Clipboard unavailable — use Download');
      }
    });

    container.querySelector('#exp-dxf')?.addEventListener('click', () => {
      triggerDownload(`${slug}.dxf`, serializeDxf(project), 'application/dxf');
      toast('Downloaded AutoCAD DXF');
    });

    container.querySelector('#exp-geojson')?.addEventListener('click', () => {
      const gj = JSON.stringify(serializeGeoJson(project), null, 2);
      triggerDownload(`${slug}.geojson`, gj, 'application/geo+json');
      toast('Downloaded GeoJSON');
    });

    container.querySelector('#exp-json')?.addEventListener('click', () => {
      const bundle = store.exportProjectBundle(project.id);
      triggerDownload(`${slug}-backup.json`, JSON.stringify(bundle, null, 2), 'application/json');
      toast('Downloaded project backup JSON');
    });

    container.querySelector('#ie-view-btn')?.addEventListener('click', () => openViewer(null));

    container.querySelector('#ie-reset-btn')?.addEventListener('click', () => {
      store.resetDemoData();
      csvText = '';
      preview = null;
      toast('Demo data restored');
      draw();
    });
  }

  draw();
}
