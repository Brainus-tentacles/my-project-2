import { escapeHtml, formatRelativeTime, computePolygonArea, computePolylineLength, formatNumber } from '../geo.js';
import { computeEntityBounds, expandPolylineVertices } from '../cadFormats.js';

const LAYER_COLORS = {
  Control: '#DC2626',
  Boundary: '#4E3BC9',
  Road: '#374151',
  Utility: '#0D9488',
  Topo: '#D97706'
};

function renderMiniPlotSvg(project) {
  const points = project?.points || [];
  const linework = project?.linework || [];
  const cadEntities = project?.cadEntities || [];
  const visibleLayers = new Set((project?.cadLayers || []).filter((l) => l.visible !== false).map((l) => l.name));
  const visCad = cadEntities.filter((e) => !project?.cadLayers?.length || visibleLayers.has(e.layer));
  if (points.length === 0 && visCad.length === 0) {
    return `<div class="mini-plot-empty">No survey points or CAD geometry yet. Open <strong>Linework/Points</strong> or <strong>Import/Export</strong> to add data.</div>`;
  }

  const byNum = new Map(points.map((p) => [Number(p.number), p]));
  let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
  for (const p of points) {
    minE = Math.min(minE, Number(p.easting));
    maxE = Math.max(maxE, Number(p.easting));
    minN = Math.min(minN, Number(p.northing));
    maxN = Math.max(maxN, Number(p.northing));
  }
  const cadBounds = computeEntityBounds(visCad);
  if (cadBounds) {
    minE = Math.min(minE, cadBounds.minE);
    maxE = Math.max(maxE, cadBounds.maxE);
    minN = Math.min(minN, cadBounds.minN);
    maxN = Math.max(maxN, cadBounds.maxN);
  }

  const w = 480;
  const h = 230;
  const pad = 28;
  const spanE = Math.max(maxE - minE, 1);
  const spanN = Math.max(maxN - minN, 1);
  const scale = Math.min((w - pad * 2) / spanE, (h - pad * 2) / spanN);
  const offsetX = (w - spanE * scale) / 2;
  const offsetY = (h - spanN * scale) / 2;

  const toX = (e) => offsetX + (e - minE) * scale;
  const toY = (n) => h - offsetY - (n - minN) * scale;

  const gridLines = [];
  for (let i = 1; i <= 5; i++) {
    const gx = (w / 6) * i;
    gridLines.push(`<line x1="${gx.toFixed(1)}" y1="0" x2="${gx.toFixed(1)}" y2="${h}" stroke="#E6E4F2" stroke-width="1" />`);
  }
  for (let i = 1; i <= 3; i++) {
    const gy = (h / 4) * i;
    gridLines.push(`<line x1="0" y1="${gy.toFixed(1)}" x2="${w}" y2="${gy.toFixed(1)}" stroke="#E6E4F2" stroke-width="1" />`);
  }

  const lwSvg = linework
    .map((lw) => {
      const resolved = (lw.pointNumbers || []).map((n) => byNum.get(Number(n))).filter(Boolean);
      if (resolved.length < 2) return '';
      const color = LAYER_COLORS[lw.layer] || '#4E3BC9';
      const ptsAttr = resolved.map((p) => `${toX(p.easting).toFixed(1)},${toY(p.northing).toFixed(1)}`).join(' ');
      const dash = lw.layer === 'Utility' ? ' stroke-dasharray="6 4"' : '';
      if (lw.closed && resolved.length >= 3) {
        return `<polygon points="${ptsAttr}" fill="${color}1A" stroke="${color}" stroke-width="2.2"${dash} />`;
      }
      return `<polyline points="${ptsAttr}" fill="none" stroke="${color}" stroke-width="2.2"${dash} />`;
    })
    .join('');

  const ptSvg = points
    .map((p) => {
      const x = toX(p.easting);
      const y = toY(p.northing);
      const color = LAYER_COLORS[p.layer] || '#4E3BC9';
      const shape =
        p.layer === 'Control'
          ? `<polygon points="${x.toFixed(1)},${(y - 5.5).toFixed(1)} ${(x - 5).toFixed(1)},${(y + 4).toFixed(1)} ${(x + 5).toFixed(1)},${(y + 4).toFixed(1)}" fill="${color}" stroke="#181615" stroke-width="1.2" />`
          : p.layer === 'Boundary'
            ? `<rect x="${(x - 3.6).toFixed(1)}" y="${(y - 3.6).toFixed(1)}" width="7.2" height="7.2" fill="${color}" stroke="#181615" stroke-width="1.1" />`
            : `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.6" fill="${color}" stroke="#181615" stroke-width="1.1" />`;
      return `${shape}<text x="${(x + 6).toFixed(1)}" y="${(y - 5).toFixed(1)}" font-size="9.5" font-weight="700" fill="#1E1B2E">${escapeHtml(p.number)}</text>`;
    })
    .join('');

  const cadSvg = visCad
    .map((e) => {
      const color = e.color || '#4E3BC9';
      if (e.type === 'LINE') {
        return `<line x1="${toX(e.x1).toFixed(1)}" y1="${toY(e.y1).toFixed(1)}" x2="${toX(e.x2).toFixed(1)}" y2="${toY(e.y2).toFixed(1)}" stroke="${color}" stroke-width="1.5" />`;
      }
      if (e.type === 'POLYLINE') {
        const exp = expandPolylineVertices(e.vertices || [], e.closed, 8);
        const attr = exp.map((v) => `${toX(v.x).toFixed(1)},${toY(v.y).toFixed(1)}`).join(' ');
        return e.closed
          ? `<polygon points="${attr}" fill="${color}14" stroke="${color}" stroke-width="1.5" />`
          : `<polyline points="${attr}" fill="none" stroke="${color}" stroke-width="1.5" />`;
      }
      if (e.type === 'CIRCLE') {
        return `<circle cx="${toX(e.cx).toFixed(1)}" cy="${toY(e.cy).toFixed(1)}" r="${Math.max(1.5, Math.abs(e.radius || 0) * scale).toFixed(1)}" fill="none" stroke="${color}" stroke-width="1.4" />`;
      }
      if (e.type === '3DFACE' && (e.vertices || []).length >= 3) {
        const attr = e.vertices.map((v) => `${toX(v.x).toFixed(1)},${toY(v.y).toFixed(1)}`).join(' ');
        return `<polygon points="${attr}" fill="${color}22" stroke="${color}88" stroke-width="0.9" />`;
      }
      return '';
    })
    .join('');

  return `
    <svg viewBox="0 0 ${w} ${h}" class="mini-plot-svg" role="img" aria-label="Survey plot preview for ${escapeHtml(project.name)}">
      <rect width="${w}" height="${h}" fill="#FAF9FE" />
      ${gridLines.join('')}
      ${cadSvg}
      ${lwSvg}
      ${ptSvg}
    </svg>
  `;
}

export function renderOverview(container, { store, navigate, openViewer }) {
  const state = store.getState();
  const project = store.getActiveProject();
  if (!project) {
    container.innerHTML = `
      <div class="panel empty-state" style="padding:36px 24px;">
        <h3 style="margin:0 0 8px;">Welcome to JSI FieldOps</h3>
        <p class="muted-text" style="max-width:480px; margin:0 auto 18px;">
          No projects or crew members are preloaded. Create your first survey project and add your Field &amp; CAD team manually — or sync existing jobs from Microsoft OneDrive.
        </p>
        <div style="display:flex; flex-wrap:wrap; justify-content:center; gap:10px;">
          <button class="btn btn-primary" data-nav="projects" type="button">+ Create First Project</button>
          <button class="btn btn-secondary" data-nav="import-export" data-tab="onedrive" type="button">☁ Connect OneDrive / Import</button>
        </div>
      </div>
    `;
    container.querySelectorAll('[data-nav]').forEach((el) => {
      el.addEventListener('click', () => {
        navigate(el.getAttribute('data-nav'), { tab: el.getAttribute('data-tab') || undefined });
      });
    });
    return;
  }

  const byNum = new Map((project.points || []).map((p) => [Number(p.number), p]));
  const closedBoundary = (project.linework || []).find((lw) => lw.closed);
  const boundaryPts = closedBoundary
    ? closedBoundary.pointNumbers.map((n) => byNum.get(Number(n))).filter(Boolean)
    : [];
  const area = boundaryPts.length >= 3 ? computePolygonArea(boundaryPts) : null;
  const totalLineLen = (project.linework || []).reduce((sum, lw) => {
    const pts = lw.pointNumbers.map((n) => byNum.get(Number(n))).filter(Boolean);
    return sum + computePolylineLength(pts, lw.closed);
  }, 0);

  const recentNotes = (project.notes || []).slice(0, 3);
  const recentMessages = (state.messages || []).slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 3);
  const chMap = new Map((state.channels || []).map((c) => [c.id, c.name]));

  container.innerHTML = `
    <div class="overview-banner">
      <div>
        <div class="banner-eyebrow">ACTIVE PROJECT • ${escapeHtml(project.jobNumber)}</div>
        <h2 class="banner-title">${escapeHtml(project.name)}</h2>
        <div class="banner-meta">
          <span>${escapeHtml(project.client || 'Internal')}</span>
          <span>•</span>
          <span>${escapeHtml(project.location || 'Field site')}</span>
          <span>•</span>
          <span>${escapeHtml(project.datum)}</span>
        </div>
      </div>
      <div class="banner-actions">
        <span class="status-badge status-${escapeHtml(project.status.toLowerCase().replace(/\s+/g, '-'))}">${escapeHtml(project.status)}</span>
        <button class="btn btn-secondary" data-nav="import-export" data-tab="onedrive" type="button">☁ OneDrive</button>
        <button class="btn btn-secondary" data-action="switch-project">Switch Project</button>
      </div>
    </div>

    <div class="kpi-grid">
      <button class="kpi-card" data-nav="field-notes" type="button">
        <span class="kpi-label">FIELD NOTES</span>
        <span class="kpi-value">${project.notes.length}</span>
        <span class="kpi-sub">Latest ${recentNotes[0] ? escapeHtml(formatRelativeTime(recentNotes[0].createdAt)) : '—'}</span>
      </button>
      <button class="kpi-card" data-nav="linework-points" type="button">
        <span class="kpi-label">SURVEY POINTS</span>
        <span class="kpi-value">${project.points.length}</span>
        <span class="kpi-sub">${project.points.filter((p) => p.layer === 'Control').length} control / BM</span>
      </button>
      <button class="kpi-card" data-nav="linework-points" data-sub="linework" type="button">
        <span class="kpi-label">LINEWORK</span>
        <span class="kpi-value">${project.linework.length}</span>
        <span class="kpi-sub">${formatNumber(totalLineLen, 0)} ft drafted</span>
      </button>
      <button class="kpi-card" data-nav="messenger" type="button">
        <span class="kpi-label">MESSAGES</span>
        <span class="kpi-value">${state.messages.length}</span>
        <span class="kpi-sub">${store.getUnreadMessageCount()} unread</span>
      </button>
    </div>

    <div class="overview-grid">
      <section class="panel overview-plot-panel">
        <div class="panel-header">
          <div>
            <h3>Site Plot Preview</h3>
            <p class="panel-sub">${area ? `${escapeHtml(closedBoundary.name)}: ${formatNumber(area.acres, 3)} ac (${formatNumber(area.sqFt, 0)} sq ft)` : 'Click plot to launch interactive 2D Viewer'}${(project.cadEntities || []).length > 0 ? ` • ${project.cadEntities.length} CAD entities` : ''}</p>
          </div>
          <button class="btn btn-primary" data-nav="viewer" type="button">Open Viewer &raquo;</button>
        </div>
        <div class="mini-plot-wrap" data-action="open-viewer" role="button" tabindex="0" title="Click to open interactive Viewer">
          ${renderMiniPlotSvg(project)}
        </div>
        <div class="legend-row">
          <span><i class="legend-dot" style="background:#DC2626"></i>Control</span>
          <span><i class="legend-dot" style="background:#4E3BC9"></i>Boundary</span>
          <span><i class="legend-dot" style="background:#374151"></i>Road</span>
          <span><i class="legend-dot" style="background:#0D9488"></i>Utility</span>
          <span><i class="legend-dot" style="background:#D97706"></i>Topo</span>
        </div>
      </section>

      <div class="overview-side">
        <section class="panel">
          <div class="panel-header">
            <h3>Recent Field Notes</h3>
            <button class="btn-link" data-nav="field-notes" type="button">View all</button>
          </div>
          ${recentNotes.length === 0
            ? `<p class="muted-text">No notes logged yet.</p>`
            : `<ul class="compact-list">
                ${recentNotes
                  .map(
                    (n) => `
                  <li class="compact-item">
                    <div class="compact-item-top">
                      <strong>${escapeHtml(n.title)}</strong>
                      <span class="chip chip-cat">${escapeHtml(n.category)}</span>
                    </div>
                    <p class="compact-item-body">${escapeHtml(n.body.slice(0, 96))}${n.body.length > 96 ? '…' : ''}</p>
                    <div class="compact-item-meta">${escapeHtml(n.crew)} • ${escapeHtml(formatRelativeTime(n.createdAt))}${n.pointRef !== null ? ` • <button class="pt-ref-btn" data-view-pt="${escapeHtml(n.pointRef)}" type="button">Pt ${escapeHtml(n.pointRef)}</button>` : ''}</div>
                  </li>`
                  )
                  .join('')}
              </ul>`}
        </section>

        <section class="panel">
          <div class="panel-header">
            <h3>Recent Messenger</h3>
            <button class="btn-link" data-nav="messenger" type="button">Open chat</button>
          </div>
          ${recentMessages.length === 0
            ? `<p class="muted-text">No messages logged yet.</p>`
            : `<ul class="compact-list">
                ${recentMessages
                  .map(
                    (m) => `
                  <li class="compact-item">
                    <div class="compact-item-top">
                      <strong>${escapeHtml(m.sender)}</strong>
                      <span class="chip">${escapeHtml(chMap.get(m.channelId) || '#team')}</span>
                    </div>
                    <p class="compact-item-body">${escapeHtml(m.text.slice(0, 96))}${m.text.length > 96 ? '…' : ''}</p>
                    <div class="compact-item-meta">${escapeHtml(formatRelativeTime(m.createdAt))}${m.pointRef !== null ? ` • <button class="pt-ref-btn" data-view-pt="${escapeHtml(m.pointRef)}" type="button">Pt ${escapeHtml(m.pointRef)}</button>` : ''}</div>
                  </li>`
                  )
                  .join('')}
              </ul>`}
        </section>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => {
      navigate(el.getAttribute('data-nav'), {
        subTab: el.getAttribute('data-sub') || undefined,
        tab: el.getAttribute('data-tab') || undefined
      });
    });
  });

  container.querySelector('[data-action="switch-project"]')?.addEventListener('click', () => {
    navigate('projects');
  });

  const plotWrap = container.querySelector('[data-action="open-viewer"]');
  if (plotWrap) {
    plotWrap.addEventListener('click', () => openViewer(null));
    plotWrap.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openViewer(null);
      }
    });
  }

  container.querySelectorAll('[data-view-pt]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openViewer(Number(btn.getAttribute('data-view-pt')));
    });
  });
}
