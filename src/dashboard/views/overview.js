import { escapeHtml, formatRelativeTime, computePolygonArea, computePolylineLength, formatNumber } from '../geo.js';
import { computeEntityBounds, expandPolylineVertices } from '../cadFormats.js';
import { POINT_LAYER_COLORS, getPointLayerColor, isPointLayerVisible } from '../store.js';

const MINI_W = 480;
const MINI_H = 230;

function renderMiniPlotSvg(project) {
  const allPoints = project?.points || [];
  const layerVisMap = new Map();
  const layerColorMap = new Map();
  for (const l of project?.pointLayers || []) {
    if (!l || !l.name) continue;
    layerVisMap.set(l.name, l.visible !== false);
    if (l.color) layerColorMap.set(l.name, l.color);
  }
  const getColor = (name) => {
    const clean = String(name || 'Topo').trim() || 'Topo';
    return layerColorMap.get(clean) || getPointLayerColor(clean);
  };
  const points = layerVisMap.size === 0
    ? allPoints
    : allPoints.filter((p) => {
        const clean = String(p.layer || 'Topo').trim() || 'Topo';
        return layerVisMap.has(clean) ? layerVisMap.get(clean) : true;
      });
  const linework = project?.linework || [];
  const cadEntities = project?.cadEntities || [];
  const visibleLayers = new Set((project?.cadLayers || []).filter((l) => l.visible !== false).map((l) => l.name));
  const visCad = cadEntities.filter((e) => !project?.cadLayers?.length || visibleLayers.has(e.layer));
  if (allPoints.length === 0 && visCad.length === 0) {
    return `<div class="mini-plot-empty">No survey points or CAD geometry yet. Open <strong>Linework/Points</strong> or <strong>Import/Export</strong> to add data.</div>`;
  }
  if (points.length === 0 && visCad.length === 0 && linework.length === 0) {
    return `<div class="mini-plot-empty">All point layers are currently turned off. Click a layer chip below to turn it back on.</div>`;
  }

  const byNum = new Map();
  for (let i = 0; i < allPoints.length; i++) {
    byNum.set(Number(allPoints[i].number), allPoints[i]);
  }
  const boundsPts = points.length > 0 ? points : allPoints;
  let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
  for (let i = 0; i < boundsPts.length; i++) {
    const p = boundsPts[i];
    const e = Number(p.easting);
    const n = Number(p.northing);
    if (e < minE) minE = e;
    if (e > maxE) maxE = e;
    if (n < minN) minN = n;
    if (n > maxN) maxN = n;
  }
  const cadBounds = computeEntityBounds(visCad);
  if (cadBounds) {
    minE = Math.min(minE, cadBounds.minE);
    maxE = Math.max(maxE, cadBounds.maxE);
    minN = Math.min(minN, cadBounds.minN);
    maxN = Math.max(maxN, cadBounds.maxN);
  }

  const w = MINI_W;
  const h = MINI_H;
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
      const color = getColor(lw.layer);
      const ptsAttr = resolved.map((p) => `${toX(p.easting).toFixed(1)},${toY(p.northing).toFixed(1)}`).join(' ');
      const dash = lw.layer === 'Utility' ? ' stroke-dasharray="6 4"' : '';
      if (lw.closed && resolved.length >= 3) {
        return `<polygon points="${ptsAttr}" fill="${color}1A" stroke="${color}" stroke-width="2.2"${dash} />`;
      }
      return `<polyline points="${ptsAttr}" fill="none" stroke="${color}" stroke-width="2.2"${dash} />`;
    })
    .join('');

  const showLabels = points.length <= 120;
  const ptParts = new Array(points.length);
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const x = toX(p.easting);
    const y = toY(p.northing);
    const color = getColor(p.layer);
    const shape =
      p.layer === 'Control'
        ? `<polygon points="${x.toFixed(1)},${(y - 5.5).toFixed(1)} ${(x - 5).toFixed(1)},${(y + 4).toFixed(1)} ${(x + 5).toFixed(1)},${(y + 4).toFixed(1)}" fill="${color}" stroke="#181615" stroke-width="1.2" />`
        : p.layer === 'Boundary'
          ? `<rect x="${(x - 3.6).toFixed(1)}" y="${(y - 3.6).toFixed(1)}" width="7.2" height="7.2" fill="${color}" stroke="#181615" stroke-width="1.1" />`
          : `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.6" fill="${color}" stroke="#181615" stroke-width="1.1" />`;
    ptParts[i] = showLabels
      ? `${shape}<text x="${(x + 6).toFixed(1)}" y="${(y - 5).toFixed(1)}" font-size="9.5" font-weight="700" fill="#1E1B2E">${escapeHtml(p.number)}</text>`
      : shape;
  }
  const ptSvg = ptParts.join('');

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

  const pointLayers = store.getPointLayers();
  const hasPlotGeometry = (project.points || []).length > 0 || (project.cadEntities || []).length > 0;
  const legendItems = pointLayers.length > 0
    ? pointLayers
    : Object.entries(POINT_LAYER_COLORS).map(([name, color]) => ({ name, color, visible: true, count: 0 }));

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
        <div class="mini-plot-wrap" data-action="open-viewer" role="button" tabindex="0" title="Click to open interactive Viewer (or use corner controls to zoom preview)">
          <div id="ov-mini-plot-host">${renderMiniPlotSvg(project)}</div>
          ${hasPlotGeometry ? `
            <div class="plot-zoom-controls is-compact" id="ov-zoom-controls" aria-label="Site plot preview zoom controls">
              <button type="button" class="plot-zoom-btn" id="ov-zoom-in" title="Zoom in" aria-label="Zoom in">＋</button>
              <button type="button" class="plot-zoom-btn" id="ov-zoom-out" title="Zoom out" aria-label="Zoom out">－</button>
              <button type="button" class="plot-zoom-btn plot-zoom-fit" id="ov-zoom-fit" title="Reset zoom" aria-label="Reset zoom">Fit</button>
            </div>
          ` : ''}
        </div>
        <div class="legend-row legend-layer-chips">
          ${legendItems
            .map((l) => `
              <button type="button" class="cad-layer-chip ${l.visible ? 'is-on' : 'is-off'}" data-ov-toggle-layer="${escapeHtml(l.name)}" title="Toggle ${escapeHtml(l.name)} points ${l.visible ? 'off' : 'on'}">
                <i class="legend-dot" style="background:${escapeHtml(l.color)}"></i>
                <span>${escapeHtml(l.name)}${pointLayers.length > 0 ? ` (${l.count})` : ''}</span>
              </button>
            `)
            .join('')}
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
    let ovZoom = 1;
    let ovPanX = 0;
    let ovPanY = 0;
    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let startPanX = 0;
    let startPanY = 0;
    let movedDist = 0;
    let vbRafId = null;
    let cachedWrapRect = null;

    const applySvgViewBox = () => {
      if (vbRafId !== null) return;
      vbRafId = requestAnimationFrame(() => {
        vbRafId = null;
        const svg = plotWrap.querySelector('svg.mini-plot-svg');
        if (!svg) return;
        const vbW = MINI_W / ovZoom;
        const vbH = MINI_H / ovZoom;
        const maxPanX = Math.max(0, (MINI_W - vbW) / 2 + MINI_W * 0.25);
        const maxPanY = Math.max(0, (MINI_H - vbH) / 2 + MINI_H * 0.25);
        ovPanX = Math.max(-maxPanX, Math.min(maxPanX, ovPanX));
        ovPanY = Math.max(-maxPanY, Math.min(maxPanY, ovPanY));
        const vbX = (MINI_W - vbW) / 2 + ovPanX;
        const vbY = (MINI_H - vbH) / 2 + ovPanY;
        svg.setAttribute('viewBox', `${vbX.toFixed(2)} ${vbY.toFixed(2)} ${vbW.toFixed(2)} ${vbH.toFixed(2)}`);
        plotWrap.style.cursor = ovZoom > 1.02 ? (dragging ? 'grabbing' : 'grab') : 'pointer';
      });
    };

    const zoomCtrl = plotWrap.querySelector('#ov-zoom-controls');
    zoomCtrl?.addEventListener('pointerdown', (e) => e.stopPropagation());
    zoomCtrl?.addEventListener('click', (e) => e.stopPropagation());

    plotWrap.querySelector('#ov-zoom-in')?.addEventListener('click', (e) => {
      e.stopPropagation();
      ovZoom = Math.min(ovZoom * 1.35, 14);
      applySvgViewBox();
    });
    plotWrap.querySelector('#ov-zoom-out')?.addEventListener('click', (e) => {
      e.stopPropagation();
      ovZoom = Math.max(ovZoom / 1.35, 0.5);
      if (ovZoom <= 1.02) {
        ovPanX = 0;
        ovPanY = 0;
      }
      applySvgViewBox();
    });
    plotWrap.querySelector('#ov-zoom-fit')?.addEventListener('click', (e) => {
      e.stopPropagation();
      ovZoom = 1;
      ovPanX = 0;
      ovPanY = 0;
      applySvgViewBox();
    });

    plotWrap.addEventListener('wheel', (e) => {
      const svg = plotWrap.querySelector('svg.mini-plot-svg');
      if (!svg) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
      ovZoom = Math.min(Math.max(ovZoom * factor, 0.5), 14);
      if (ovZoom <= 1.02) {
        ovPanX = 0;
        ovPanY = 0;
      }
      applySvgViewBox();
    }, { passive: false });

    plotWrap.addEventListener('pointerdown', (e) => {
      if (e.target.closest('#ov-zoom-controls')) return;
      if (ovZoom <= 1.02) {
        movedDist = 0;
        return;
      }
      dragging = true;
      cachedWrapRect = plotWrap.getBoundingClientRect();
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      startPanX = ovPanX;
      startPanY = ovPanY;
      movedDist = 0;
      plotWrap.setPointerCapture?.(e.pointerId);
      applySvgViewBox();
    });

    plotWrap.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const rect = cachedWrapRect || plotWrap.getBoundingClientRect();
      const dx = e.clientX - dragStartX;
      const dy = e.clientY - dragStartY;
      movedDist = Math.max(movedDist, Math.hypot(dx, dy));
      const scaleX = (MINI_W / ovZoom) / Math.max(rect.width, 1);
      const scaleY = (MINI_H / ovZoom) / Math.max(rect.height, 1);
      ovPanX = startPanX - dx * scaleX;
      ovPanY = startPanY - dy * scaleY;
      applySvgViewBox();
    });

    plotWrap.addEventListener('pointerup', () => {
      if (dragging) {
        dragging = false;
        applySvgViewBox();
      }
    });

    plotWrap.addEventListener('click', (e) => {
      if (e.target.closest('#ov-zoom-controls')) return;
      if (movedDist >= 6) {
        movedDist = 0;
        return;
      }
      openViewer(null);
    });
    plotWrap.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openViewer(null);
      }
    });
  }

  container.querySelectorAll('[data-ov-toggle-layer]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const layerName = btn.getAttribute('data-ov-toggle-layer');
      store.togglePointLayer(layerName);
      renderOverview(container, { store, navigate, openViewer });
    });
  });

  container.querySelectorAll('[data-view-pt]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openViewer(Number(btn.getAttribute('data-view-pt')));
    });
  });
}
