import { escapeHtml, formatRelativeTime } from '../geo.js';
import { PROJECT_STATUSES } from '../store.js';

export function renderProjects(container, { store, navigate, toast }) {
  let statusFilter = 'All';
  let formOpen = false;
  let editingId = null;

  function draw() {
    const state = store.getState();
    const activeId = state.activeProjectId;
    const projects = state.projects.filter(
      (p) => statusFilter === 'All' || p.status === statusFilter
    );
    const editProj = editingId ? state.projects.find((p) => p.id === editingId) : null;

    container.innerHTML = `
      <div class="module-toolbar">
        <div class="filter-pills" role="tablist" aria-label="Project status filter">
          ${['All', ...PROJECT_STATUSES]
            .map(
              (st) => `<button type="button" class="filter-pill ${statusFilter === st ? 'active' : ''}" data-status="${escapeHtml(st)}">${escapeHtml(st)}</button>`
            )
            .join('')}
        </div>
        <button class="btn btn-primary" id="proj-new-btn" type="button">${formOpen && !editingId ? 'Close Form' : '+ New Project'}</button>
      </div>

      ${formOpen ? `
        <form class="panel form-card" id="proj-form">
          <h3>${editProj ? 'Edit Project' : 'Create Project'}</h3>
          <div class="form-grid">
            <label class="field field-span-2">
              <span>Project Name *</span>
              <input class="input" name="name" required value="${escapeHtml(editProj?.name || '')}" placeholder="e.g. Westside Substation Topo" />
            </label>
            <label class="field">
              <span>Job #</span>
              <input class="input" name="jobNumber" value="${escapeHtml(editProj?.jobNumber || '')}" placeholder="#2026-105" />
            </label>
            <label class="field">
              <span>Status</span>
              <select class="input" name="status">
                ${PROJECT_STATUSES.map((s) => `<option value="${escapeHtml(s)}" ${editProj?.status === s ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
              </select>
            </label>
            <label class="field">
              <span>Client</span>
              <input class="input" name="client" value="${escapeHtml(editProj?.client || '')}" placeholder="Client organization" />
            </label>
            <label class="field">
              <span>Location</span>
              <input class="input" name="location" value="${escapeHtml(editProj?.location || '')}" placeholder="Street / parcel / MP" />
            </label>
            <label class="field">
              <span>Datum / CRS</span>
              <input class="input" name="datum" value="${escapeHtml(editProj?.datum || 'NAD83 / State Plane (US ft)')}" />
            </label>
            <label class="field">
              <span>Assigned Crew</span>
              <input class="input" name="crew" value="${escapeHtml(editProj?.crew || 'A. Rivera, M. Chen')}" />
            </label>
          </div>
          <div class="form-actions">
            <button type="button" class="btn btn-secondary" id="proj-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">${editProj ? 'Save Changes' : 'Create Project'}</button>
          </div>
        </form>
      ` : ''}

      <div class="projects-grid">
        ${projects.length === 0
          ? `<div class="empty-state">No projects in this status.</div>`
          : projects
              .map((p) => {
                const isActive = p.id === activeId;
                return `
                  <article class="panel project-card ${isActive ? 'is-active' : ''}">
                    <div class="project-card-head">
                      <div>
                        <div class="project-job">${escapeHtml(p.jobNumber || 'JOB')}${isActive ? ` <span class="active-tag">ACTIVE</span>` : ''}</div>
                        <h3 class="project-title">${escapeHtml(p.name)}</h3>
                      </div>
                      <span class="status-badge status-${escapeHtml(p.status.toLowerCase().replace(/\s+/g, '-'))}">${escapeHtml(p.status)}</span>
                    </div>
                    <dl class="project-meta">
                      <div><dt>Client</dt><dd>${escapeHtml(p.client || '—')}</dd></div>
                      <div><dt>Location</dt><dd>${escapeHtml(p.location || '—')}</dd></div>
                      <div><dt>Datum</dt><dd>${escapeHtml(p.datum || '—')}</dd></div>
                      <div><dt>Crew</dt><dd>${escapeHtml(p.crew || '—')}</dd></div>
                    </dl>
                    <div class="project-stats">
                      <span><strong>${p.points.length}</strong> pts</span>
                      <span><strong>${p.linework.length}</strong> lines</span>
                      <span><strong>${p.notes.length}</strong> notes</span>
                      <span class="muted-small">Updated ${escapeHtml(formatRelativeTime(p.updatedAt))}</span>
                    </div>
                    <div class="project-actions">
                      ${isActive
                        ? `<button type="button" class="btn btn-sm btn-primary" data-open-overview="${escapeHtml(p.id)}">Open Overview</button>`
                        : `<button type="button" class="btn btn-sm btn-primary" data-set-active="${escapeHtml(p.id)}">Set Active</button>`}
                      <button type="button" class="btn btn-sm btn-secondary" data-edit="${escapeHtml(p.id)}">Edit</button>
                      <button type="button" class="btn btn-sm btn-danger" data-delete="${escapeHtml(p.id)}" ${state.projects.length <= 1 ? 'disabled title="At least one project is required"' : ''}>Delete</button>
                    </div>
                  </article>
                `;
              })
              .join('')}
      </div>
    `;

    container.querySelectorAll('[data-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        statusFilter = btn.getAttribute('data-status');
        draw();
      });
    });

    container.querySelector('#proj-new-btn')?.addEventListener('click', () => {
      if (formOpen && !editingId) {
        formOpen = false;
      } else {
        editingId = null;
        formOpen = true;
      }
      draw();
    });

    container.querySelector('#proj-cancel')?.addEventListener('click', () => {
      formOpen = false;
      editingId = null;
      draw();
    });

    container.querySelector('#proj-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = {
        name: fd.get('name'),
        jobNumber: fd.get('jobNumber'),
        status: fd.get('status'),
        client: fd.get('client'),
        location: fd.get('location'),
        datum: fd.get('datum'),
        crew: fd.get('crew')
      };
      if (editingId) {
        store.updateProject(editingId, payload);
        toast('Project updated');
      } else {
        store.addProject({ ...payload, setActive: true });
        toast('Project created and set active');
      }
      formOpen = false;
      editingId = null;
      draw();
    });

    container.querySelectorAll('[data-set-active]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.setActiveProject(btn.getAttribute('data-set-active'));
        toast('Active project switched');
        draw();
      });
    });

    container.querySelectorAll('[data-open-overview]').forEach((btn) => {
      btn.addEventListener('click', () => navigate('overview'));
    });

    container.querySelectorAll('[data-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        editingId = btn.getAttribute('data-edit');
        formOpen = true;
        draw();
      });
    });

    container.querySelectorAll('[data-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-delete');
        if (store.deleteProject(id)) {
          toast('Project deleted');
          draw();
        }
      });
    });
  }

  draw();
}
