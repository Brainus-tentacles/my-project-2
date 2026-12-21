import { escapeHtml, formatRelativeTime } from '../geo.js';
import { NOTE_CATEGORIES } from '../store.js';

export function renderFieldNotes(container, { store, openViewer, toast }) {
  let search = '';
  let category = 'All';
  let editingId = null;
  let formOpen = false;

  function draw() {
    const project = store.getActiveProject();
    if (!project) {
      container.innerHTML = `<div class="empty-state">Select a project first.</div>`;
      return;
    }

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

    container.innerHTML = `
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
                ${pts.map((p) => `<option value="${escapeHtml(p.number)}" ${Number(editNote?.pointRef) === Number(p.number) ? 'selected' : ''}>Pt ${escapeHtml(p.number)} — ${escapeHtml(p.code)}</option>`).join('')}
              </select>
            </label>
            <label class="field">
              <span>Station / Location</span>
              <input class="input" name="station" value="${escapeHtml(editNote?.station || '')}" placeholder="e.g. STA 1+25 or BM1" />
            </label>
            <label class="field">
              <span>Crew Member</span>
              <input class="input" name="crew" value="${escapeHtml(editNote?.crew || 'A. Rivera')}" placeholder="Crew initials / name" />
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

    const searchInput = container.querySelector('#fn-search');
    searchInput?.addEventListener('input', (e) => {
      search = e.target.value;
      const pos = e.target.selectionStart;
      draw();
      const next = container.querySelector('#fn-search');
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });

    container.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        category = btn.getAttribute('data-cat');
        draw();
      });
    });

    container.querySelector('#fn-new-btn')?.addEventListener('click', () => {
      if (formOpen && !editingId) {
        formOpen = false;
      } else {
        editingId = null;
        formOpen = true;
      }
      draw();
    });

    container.querySelector('#fn-cancel')?.addEventListener('click', () => {
      formOpen = false;
      editingId = null;
      draw();
    });

    container.querySelector('#fn-form')?.addEventListener('submit', (e) => {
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
        store.deleteNote(id);
        if (editingId === id) {
          editingId = null;
          formOpen = false;
        }
        toast('Field note deleted');
        draw();
      });
    });

    container.querySelectorAll('[data-view-pt]').forEach((btn) => {
      btn.addEventListener('click', () => openViewer(Number(btn.getAttribute('data-view-pt'))));
    });
  }

  draw();
}
