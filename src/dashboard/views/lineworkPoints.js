import {
  computePolygonArea,
  computePolylineLength,
  escapeHtml,
  formatNumber
} from '../geo.js';
import { POINT_LAYERS } from '../store.js';

export function renderLineworkPoints(container, { store, initialSubTab = 'points', openViewer, toast }) {
  let subTab = initialSubTab === 'linework' ? 'linework' : 'points';
  let search = '';
  let ptFormOpen = false;
  let editingPtNum = null;

  let lwFormOpen = false;
  let editingLwId = null;
  let lwDraftPoints = [];

  function draw() {
    const project = store.getActiveProject();
    if (!project) {
      container.innerHTML = `<div class="empty-state">Select a project first.</div>`;
      return;
    }

    const pts = project.points || [];
    const lws = project.linework || [];
    const byNum = new Map(pts.map((p) => [Number(p.number), p]));

    const q = search.trim().toLowerCase();
    const filteredPts = pts.filter((p) => {
      if (!q) return true;
      return (
        String(p.number).includes(q) ||
        (p.code || '').toLowerCase().includes(q) ||
        (p.layer || '').toLowerCase().includes(q)
      );
    });

    const editPt = editingPtNum !== null ? pts.find((p) => Number(p.number) === Number(editingPtNum)) : null;
    const editLw = editingLwId ? lws.find((lw) => lw.id === editingLwId) : null;

    container.innerHTML = `
      <div class="module-toolbar">
        <div class="subtab-bar" role="tablist">
          <button type="button" class="subtab-btn ${subTab === 'points' ? 'active' : ''}" data-subtab="points">Points (${pts.length})</button>
          <button type="button" class="subtab-btn ${subTab === 'linework' ? 'active' : ''}" data-subtab="linework">Linework (${lws.length})</button>
        </div>
        <div class="toolbar-right">
          ${subTab === 'points' ? `
            <input class="input search-input" id="lp-search" type="search" placeholder="Filter Pt#, code, layer…" value="${escapeHtml(search)}" />
            <button type="button" class="btn btn-primary" id="lp-add-pt-btn">${ptFormOpen && editingPtNum === null ? 'Close' : '+ Add Point'}</button>
          ` : `
            <button type="button" class="btn btn-primary" id="lp-add-lw-btn">${lwFormOpen && !editingLwId ? 'Close' : '+ New Linework'}</button>
          `}
        </div>
      </div>

      ${subTab === 'points' ? `
        ${ptFormOpen ? `
          <form class="panel form-card" id="lp-pt-form">
            <h3>${editPt ? `Edit Point ${escapeHtml(editPt.number)}` : 'Add Survey Point'}</h3>
            <div class="form-grid">
              <label class="field">
                <span>Point # *</span>
                <input class="input mono" type="number" name="number" required value="${escapeHtml(editPt ? editPt.number : store.getNextPointNumber())}" />
              </label>
              <label class="field">
                <span>Northing (N) *</span>
                <input class="input mono" type="number" step="0.001" name="northing" required value="${escapeHtml(editPt ? editPt.northing : 5100)}" />
              </label>
              <label class="field">
                <span>Easting (E) *</span>
                <input class="input mono" type="number" step="0.001" name="easting" required value="${escapeHtml(editPt ? editPt.easting : 5100)}" />
              </label>
              <label class="field">
                <span>Elevation (Z)</span>
                <input class="input mono" type="number" step="0.001" name="elevation" value="${escapeHtml(editPt ? editPt.elevation : 415.0)}" />
              </label>
              <label class="field">
                <span>Code / Description *</span>
                <input class="input" name="code" required value="${escapeHtml(editPt?.code || '')}" placeholder="e.g. IPF 5/8 REBAR" />
              </label>
              <label class="field">
                <span>Layer</span>
                <select class="input" name="layer">
                  ${POINT_LAYERS.map((l) => `<option value="${escapeHtml(l)}" ${editPt?.layer === l ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}
                </select>
              </label>
            </div>
            <div class="form-actions">
              <button type="button" class="btn btn-secondary" id="lp-pt-cancel">Cancel</button>
              <button type="submit" class="btn btn-primary">${editPt ? 'Save Point' : 'Add Point'}</button>
            </div>
          </form>
        ` : ''}

        <div class="panel table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Pt#</th>
                <th>Northing</th>
                <th>Easting</th>
                <th>Elev</th>
                <th>Code</th>
                <th>Layer</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${filteredPts.length === 0
                ? `<tr><td colspan="7" class="table-empty">No matching points.</td></tr>`
                : filteredPts
                    .map(
                      (p) => `
                  <tr>
                    <td><strong>${escapeHtml(p.number)}</strong></td>
                    <td class="mono">${formatNumber(p.northing, 3)}</td>
                    <td class="mono">${formatNumber(p.easting, 3)}</td>
                    <td class="mono">${formatNumber(p.elevation || 0, 3)}</td>
                    <td>${escapeHtml(p.code)}</td>
                    <td><span class="chip">${escapeHtml(p.layer)}</span></td>
                    <td>
                      <div class="row-actions">
                        <button type="button" class="btn btn-sm btn-secondary" data-view-pt="${escapeHtml(p.number)}">View</button>
                        <button type="button" class="btn btn-sm btn-secondary" data-edit-pt="${escapeHtml(p.number)}">Edit</button>
                        <button type="button" class="btn btn-sm btn-danger" data-del-pt="${escapeHtml(p.number)}">Delete</button>
                      </div>
                    </td>
                  </tr>
                `
                    )
                    .join('')}
            </tbody>
          </table>
        </div>
      ` : `
        ${lwFormOpen ? `
          <form class="panel form-card" id="lp-lw-form">
            <h3>${editLw ? 'Edit Linework' : 'Create Linework String'}</h3>
            <div class="form-grid">
              <label class="field field-span-2">
                <span>Name *</span>
                <input class="input" name="name" required value="${escapeHtml(editLw?.name || '')}" placeholder="e.g. East Driveway Curb" />
              </label>
              <label class="field">
                <span>Layer</span>
                <select class="input" name="layer">
                  ${POINT_LAYERS.map((l) => `<option value="${escapeHtml(l)}" ${editLw?.layer === l ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}
                </select>
              </label>
              <label class="field checkbox-field">
                <input type="checkbox" name="closed" ${editLw?.closed ? 'checked' : ''} />
                <span>Closed polygon (calculate area)</span>
              </label>
            </div>
            <div class="pt-picker">
              <div class="pt-picker-head">
                <span class="field-label">Click points in order to build sequence:</span>
                <button type="button" class="btn btn-sm btn-secondary" id="lw-clear-seq">Clear sequence</button>
              </div>
              <div class="pt-chips">
                ${pts
                  .map((p) => {
                    const idx = lwDraftPoints.indexOf(Number(p.number));
                    return `<button type="button" class="pt-chip ${idx >= 0 ? 'selected' : ''}" data-pick-pt="${escapeHtml(p.number)}">
                      ${idx >= 0 ? `<span class="seq-num">${idx + 1}</span>` : ''}Pt ${escapeHtml(p.number)} <small>${escapeHtml(p.code)}</small>
                    </button>`;
                  })
                  .join('')}
              </div>
              <div class="seq-preview">
                <strong>Sequence:</strong> ${lwDraftPoints.length > 0 ? lwDraftPoints.map((n) => `Pt ${n}`).join(' → ') : '<em>Select at least 2 points</em>'}
              </div>
            </div>
            <div class="form-actions">
              <button type="button" class="btn btn-secondary" id="lp-lw-cancel">Cancel</button>
              <button type="submit" class="btn btn-primary" ${lwDraftPoints.length < 2 ? 'disabled' : ''}>${editLw ? 'Save Linework' : 'Create Linework'}</button>
            </div>
          </form>
        ` : ''}

        <div class="lw-grid">
          ${lws.length === 0
            ? `<div class="empty-state">No linework strings yet. Click <strong>+ New Linework</strong> to connect survey points.</div>`
            : lws
                .map((lw) => {
                  const resolved = (lw.pointNumbers || []).map((n) => byNum.get(Number(n))).filter(Boolean);
                  const len = computePolylineLength(resolved, lw.closed);
                  const area = lw.closed && resolved.length >= 3 ? computePolygonArea(resolved) : null;
                  return `
                    <article class="panel lw-card">
                      <div class="lw-card-head">
                        <div>
                          <h3>${escapeHtml(lw.name)}</h3>
                          <div class="lw-badges">
                            <span class="chip">${escapeHtml(lw.layer)}</span>
                            <span class="chip">${lw.closed ? 'Closed Polygon' : 'Open String'}</span>
                          </div>
                        </div>
                        <div class="card-actions">
                          <button type="button" class="btn btn-sm btn-secondary" data-view-lw="${escapeHtml(lw.pointNumbers[0] ?? '')}">View</button>
                          <button type="button" class="btn btn-sm btn-secondary" data-edit-lw="${escapeHtml(lw.id)}">Edit</button>
                          <button type="button" class="btn btn-sm btn-danger" data-del-lw="${escapeHtml(lw.id)}">Delete</button>
                        </div>
                      </div>
                      <div class="lw-chain mono">${lw.pointNumbers.map((n) => `Pt ${escapeHtml(n)}`).join(' → ')}${lw.closed ? ` → Pt ${escapeHtml(lw.pointNumbers[0])}` : ''}</div>
                      <div class="lw-metrics">
                        <div><span class="ins-label">${lw.closed ? 'PERIMETER' : 'LENGTH'}</span><strong class="mono">${formatNumber(len, 2)} ft</strong></div>
                        ${area
                          ? `<div><span class="ins-label">AREA (SQ FT)</span><strong class="mono">${formatNumber(area.sqFt, 1)}</strong></div>
                             <div><span class="ins-label">ACRES</span><strong class="mono">${formatNumber(area.acres, 4)} ac</strong></div>`
                          : `<div><span class="ins-label">VERTICES</span><strong>${resolved.length}</strong></div>`}
                      </div>
                    </article>
                  `;
                })
                .join('')}
        </div>
      `}
    `;

    // Sub-tab switch
    container.querySelectorAll('[data-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        subTab = btn.getAttribute('data-subtab');
        draw();
      });
    });

    // Search
    const searchInput = container.querySelector('#lp-search');
    searchInput?.addEventListener('input', (e) => {
      search = e.target.value;
      const pos = e.target.selectionStart;
      draw();
      const next = container.querySelector('#lp-search');
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });

    // Point actions
    container.querySelector('#lp-add-pt-btn')?.addEventListener('click', () => {
      if (ptFormOpen && editingPtNum === null) ptFormOpen = false;
      else {
        editingPtNum = null;
        ptFormOpen = true;
      }
      draw();
    });
    container.querySelector('#lp-pt-cancel')?.addEventListener('click', () => {
      ptFormOpen = false;
      editingPtNum = null;
      draw();
    });
    container.querySelector('#lp-pt-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const data = {
        number: Number(fd.get('number')),
        northing: Number(fd.get('northing')),
        easting: Number(fd.get('easting')),
        elevation: Number(fd.get('elevation') || 0),
        code: fd.get('code'),
        layer: fd.get('layer')
      };
      if (editingPtNum !== null) {
        store.updatePoint(editingPtNum, data);
        toast(`Point ${data.number} updated`);
      } else {
        store.addPoint(data);
        toast(`Point ${data.number} added`);
      }
      ptFormOpen = false;
      editingPtNum = null;
      draw();
    });

    container.querySelectorAll('[data-view-pt]').forEach((btn) => {
      btn.addEventListener('click', () => openViewer(Number(btn.getAttribute('data-view-pt'))));
    });
    container.querySelectorAll('[data-edit-pt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        editingPtNum = Number(btn.getAttribute('data-edit-pt'));
        ptFormOpen = true;
        draw();
      });
    });
    container.querySelectorAll('[data-del-pt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const num = Number(btn.getAttribute('data-del-pt'));
        store.deletePoint(num);
        toast(`Point ${num} deleted`);
        draw();
      });
    });

    // Linework actions
    container.querySelector('#lp-add-lw-btn')?.addEventListener('click', () => {
      if (lwFormOpen && !editingLwId) lwFormOpen = false;
      else {
        editingLwId = null;
        lwDraftPoints = [];
        lwFormOpen = true;
      }
      draw();
    });
    container.querySelector('#lp-lw-cancel')?.addEventListener('click', () => {
      lwFormOpen = false;
      editingLwId = null;
      lwDraftPoints = [];
      draw();
    });
    container.querySelector('#lw-clear-seq')?.addEventListener('click', () => {
      lwDraftPoints = [];
      draw();
    });
    container.querySelectorAll('[data-pick-pt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const num = Number(btn.getAttribute('data-pick-pt'));
        const idx = lwDraftPoints.indexOf(num);
        if (idx >= 0) lwDraftPoints.splice(idx, 1);
        else lwDraftPoints.push(num);
        draw();
      });
    });
    container.querySelector('#lp-lw-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (lwDraftPoints.length < 2) return;
      const fd = new FormData(e.target);
      const data = {
        name: fd.get('name'),
        layer: fd.get('layer'),
        closed: fd.get('closed') === 'on',
        pointNumbers: [...lwDraftPoints]
      };
      if (editingLwId) {
        store.updateLinework(editingLwId, data);
        toast('Linework updated');
      } else {
        store.addLinework(data);
        toast('Linework created');
      }
      lwFormOpen = false;
      editingLwId = null;
      lwDraftPoints = [];
      draw();
    });
    container.querySelectorAll('[data-view-lw]').forEach((btn) => {
      const val = btn.getAttribute('data-view-lw');
      btn.addEventListener('click', () => openViewer(val !== '' ? Number(val) : null));
    });
    container.querySelectorAll('[data-edit-lw]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-edit-lw');
        const lw = lws.find((x) => x.id === id);
        if (!lw) return;
        editingLwId = id;
        lwDraftPoints = [...lw.pointNumbers];
        lwFormOpen = true;
        draw();
      });
    });
    container.querySelectorAll('[data-del-lw]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.deleteLinework(btn.getAttribute('data-del-lw'));
        toast('Linework deleted');
        draw();
      });
    });
  }

  draw();
}
