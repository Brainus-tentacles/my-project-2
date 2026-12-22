import { escapeHtml, formatRelativeTime, computePolygonArea, computePolylineLength, formatNumber } from '../geo.js';
import { computeEntityBounds, expandPolylineVertices } from '../cadFormats.js';
import { POINT_LAYER_COLORS, getPointLayerColor } from '../store.js';

const MINI_W = 480;
const MINI_H = 230;

function createMiniPlotRenderer(hostEl, getProject) {
  const polylineCache = new WeakMap();
  let canvas = null;
  let ctx = null;
  let dpr = 1;
  let cssW = MINI_W;
  let cssH = MINI_H;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let rafId = null;
  let cachedBoundsKey = '';
  let cachedCadBounds = null;
  let cachedPtsBoundsKey = '';
  let cachedPtsBounds = null;

  function getCachedPoly(ent) {
    let cached = polylineCache.get(ent);
    if (!cached) {
      cached = expandPolylineVertices(ent.vertices || [], ent.closed, 8);
      polylineCache.set(ent, cached);
    }
    return cached;
  }

  function ensureCanvas() {
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.className = 'mini-plot-svg';
      canvas.style.display = 'block';
      canvas.style.width = '100%';
      canvas.style.height = 'auto';
      canvas.setAttribute('role', 'img');
      hostEl.innerHTML = '';
      hostEl.appendChild(canvas);
      ctx = canvas.getContext('2d');
    }
    const rect = hostEl.getBoundingClientRect();
    const nextW = Math.max(240, Math.round(rect.width || MINI_W));
    const nextH = Math.round(nextW * (MINI_H / MINI_W));
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    if (nextW !== cssW || nextH !== cssH || nextDpr !== dpr || canvas.width !== Math.round(nextW * nextDpr)) {
      cssW = nextW;
      cssH = nextH;
      dpr = nextDpr;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      canvas.style.height = `${cssH}px`;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawNow() {
    const project = getProject();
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
    const isVisibleLayer = (name) => {
      if (layerVisMap.size === 0) return true;
      const clean = String(name || 'Topo').trim() || 'Topo';
      return layerVisMap.has(clean) ? layerVisMap.get(clean) : true;
    };

    const cadEntities = project?.cadEntities || [];
    const hasCadLayers = Boolean(project?.cadLayers?.length);
    const visibleCadLayers = new Set((project?.cadLayers || []).filter((l) => l.visible !== false).map((l) => l.name));
    const hasVisCad = cadEntities.some((e) => !hasCadLayers || visibleCadLayers.has(e.layer));
    const linework = project?.linework || [];

    if (allPoints.length === 0 && !hasVisCad) {
      canvas = null;
      ctx = null;
      hostEl.innerHTML = `<div class="mini-plot-empty">No survey points or CAD geometry yet. Open <strong>Linework/Points</strong> or <strong>Import/Export</strong> to add data.</div>`;
      return;
    }

    let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
    let visPointCount = 0;
    const byNum = new Map();
    for (let i = 0; i < allPoints.length; i++) {
      const p = allPoints[i];
      byNum.set(Number(p.number), p);
      if (isVisibleLayer(p.layer)) {
        visPointCount++;
        const e = Number(p.easting);
        const n = Number(p.northing);
        if (e < minE) minE = e;
        if (e > maxE) maxE = e;
        if (n < minN) minN = n;
        if (n > maxN) maxN = n;
      }
    }

    if (visPointCount === 0 && !hasVisCad && linework.length === 0) {
      canvas = null;
      ctx = null;
      hostEl.innerHTML = `<div class="mini-plot-empty">All point layers are currently turned off. Click a layer chip below to turn it back on.</div>`;
      return;
    }

    if (!Number.isFinite(minE) && allPoints.length > 0) {
      for (let i = 0; i < allPoints.length; i++) {
        const p = allPoints[i];
        const e = Number(p.easting);
        const n = Number(p.northing);
        if (e < minE) minE = e;
        if (e > maxE) maxE = e;
        if (n < minN) minN = n;
        if (n > maxN) maxN = n;
      }
    }

    if (hasVisCad) {
      const cadKey = `${project?.id || ''}|${project?.updatedAt || 0}|${cadEntities.length}|${hasCadLayers ? Array.from(visibleCadLayers).sort().join(',') : 'all'}`;
      if (cadKey !== cachedBoundsKey) {
        cachedBoundsKey = cadKey;
        const visCad = hasCadLayers ? cadEntities.filter((e) => visibleCadLayers.has(e.layer)) : cadEntities;
        cachedCadBounds = computeEntityBounds(visCad);
      }
      if (cachedCadBounds) {
        minE = Math.min(minE, cachedCadBounds.minE);
        maxE = Math.max(maxE, cachedCadBounds.maxE);
        minN = Math.min(minN, cachedCadBounds.minN);
        maxN = Math.max(maxN, cachedCadBounds.maxN);
      }
    }

    if (!Number.isFinite(minE)) {
      minE = 0; maxE = 1; minN = 0; maxN = 1;
    }

    ensureCanvas();
    canvas.setAttribute('aria-label', `Survey plot preview for ${project?.name || 'project'}`);

    const w = cssW;
    const h = cssH;
    const pad = 26 * (w / MINI_W);
    const spanE = Math.max(maxE - minE, 1);
    const spanN = Math.max(maxN - minN, 1);
    const baseScale = Math.min((w - pad * 2) / spanE, (h - pad * 2) / spanN);
    const scale = baseScale * zoom;
    const midE = (minE + maxE) / 2;
    const midN = (minN + maxN) / 2;

    const maxPanX = Math.max(0, (w * zoom - w) / 2 + w * 0.25);
    const maxPanY = Math.max(0, (h * zoom - h) / 2 + h * 0.25);
    panX = Math.max(-maxPanX, Math.min(maxPanX, panX));
    panY = Math.max(-maxPanY, Math.min(maxPanY, panY));

    const toX = (e) => w / 2 + (e - midE) * scale - panX;
    const toY = (n) => h / 2 - (n - midN) * scale - panY;

    // Background + single-path grid
    ctx.fillStyle = '#FAF9FE';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#E6E4F2';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i <= 5; i++) {
      const gx = (w / 6) * i;
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
    }
    for (let i = 1; i <= 3; i++) {
      const gy = (h / 4) * i;
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
    }
    ctx.stroke();

    const margin = 20;
    const inBounds = (x1, y1, x2, y2) =>
      Math.max(x1, x2) >= -margin && Math.min(x1, x2) <= w + margin &&
      Math.max(y1, y2) >= -margin && Math.min(y1, y2) <= h + margin;

    // CAD entities
    if (hasVisCad) {
      for (let i = 0; i < cadEntities.length; i++) {
        const e = cadEntities[i];
        if (hasCadLayers && !visibleCadLayers.has(e.layer)) continue;
        const color = e.color || '#4E3BC9';
        if (e.type === 'LINE') {
          const x1 = toX(e.x1), y1 = toY(e.y1), x2 = toX(e.x2), y2 = toY(e.y2);
          if (!inBounds(x1, y1, x2, y2)) continue;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        } else if (e.type === 'POLYLINE') {
          const exp = getCachedPoly(e);
          if (exp.length < 2) continue;
          let bx1 = Infinity, by1 = Infinity, bx2 = -Infinity, by2 = -Infinity;
          ctx.beginPath();
          for (let j = 0; j < exp.length; j++) {
            const x = toX(exp[j].x), y = toY(exp[j].y);
            if (x < bx1) bx1 = x;
            if (x > bx2) bx2 = x;
            if (y < by1) by1 = y;
            if (y > by2) by2 = y;
            if (j === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          if (!inBounds(bx1, by1, bx2, by2)) continue;
          if (e.closed) {
            ctx.closePath();
            ctx.fillStyle = `${color}14`;
            ctx.fill();
          }
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.4;
          ctx.stroke();
        } else if (e.type === 'CIRCLE') {
          const cx = toX(e.cx), cy = toY(e.cy);
          const r = Math.max(1.5, Math.abs(e.radius || 0) * scale);
          if (!inBounds(cx - r, cy - r, cx + r, cy + r)) continue;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.stroke();
        } else if (e.type === '3DFACE' && (e.vertices || []).length >= 3) {
          const verts = e.vertices;
          ctx.beginPath();
          for (let j = 0; j < verts.length; j++) {
            const x = toX(verts[j].x), y = toY(verts[j].y);
            if (j === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.closePath();
          ctx.fillStyle = `${color}22`;
          ctx.fill();
          ctx.strokeStyle = `${color}88`;
          ctx.lineWidth = 0.9;
          ctx.stroke();
        }
      }
    }

    // Linework
    for (let i = 0; i < linework.length; i++) {
      const lw = linework[i];
      const nums = lw.pointNumbers || [];
      if (nums.length < 2) continue;
      let count = 0;
      ctx.beginPath();
      for (let j = 0; j < nums.length; j++) {
        const p = byNum.get(Number(nums[j]));
        if (!p) continue;
        const x = toX(p.easting), y = toY(p.northing);
        if (count === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        count++;
      }
      if (count < 2) continue;
      const color = getColor(lw.layer);
      if (lw.closed && count >= 3) {
        ctx.closePath();
        ctx.fillStyle = `${color}1A`;
        ctx.fill();
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.1;
      if (lw.layer === 'Utility') ctx.setLineDash([6, 4]);
      else ctx.setLineDash([]);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Points
    const showLabels = visPointCount <= 120;
    ctx.strokeStyle = '#181615';
    ctx.lineWidth = 1.1;
    if (showLabels) {
      ctx.font = '700 9.5px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    }

    for (let i = 0; i < allPoints.length; i++) {
      const p = allPoints[i];
      if (!isVisibleLayer(p.layer)) continue;
      const x = toX(p.easting), y = toY(p.northing);
      if (x < -12 || x > w + 12 || y < -12 || y > h + 12) continue;
      const color = getColor(p.layer);
      ctx.fillStyle = color;
      if (p.layer === 'Control') {
        ctx.beginPath();
        ctx.moveTo(x, y - 5.2);
        ctx.lineTo(x - 4.8, y + 3.8);
        ctx.lineTo(x + 4.8, y + 3.8);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (p.layer === 'Boundary') {
        ctx.fillRect(x - 3.5, y - 3.5, 7, 7);
        ctx.strokeRect(x - 3.5, y - 3.5, 7, 7);
      } else {
        ctx.beginPath();
        ctx.arc(x, y, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      if (showLabels) {
        ctx.fillStyle = '#1E1B2E';
        ctx.fillText(String(p.number), x + 5.5, y - 4.5);
      }
    }
  }

  function schedule() {
    if (rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      drawNow();
    });
  }

  return {
    drawNow,
    schedule,
    getView: () => ({ zoom, panX, panY, cssW, cssH }),
    setView: (next) => {
      if (next.zoom !== undefined) zoom = next.zoom;
      if (next.panX !== undefined) panX = next.panX;
      if (next.panY !== undefined) panY = next.panY;
    },
    destroy: () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    }
  };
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

  const pts = project.points || [];
  let controlCount = 0;
  const byNum = new Map();
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    byNum.set(Number(p.number), p);
    if (p.layer === 'Control') controlCount++;
  }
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
        <span class="kpi-sub">${controlCount} control / BM</span>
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
          <div id="ov-mini-plot-host"></div>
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
  const plotHost = container.querySelector('#ov-mini-plot-host');
  let miniRenderer = null;
  let ro = null;

  if (plotWrap && plotHost) {
    miniRenderer = createMiniPlotRenderer(plotHost, () => store.getActiveProject());
    miniRenderer.drawNow();

    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let startPanX = 0;
    let startPanY = 0;
    let movedDist = 0;

    const zoomCtrl = plotWrap.querySelector('#ov-zoom-controls');
    zoomCtrl?.addEventListener('pointerdown', (e) => e.stopPropagation());
    zoomCtrl?.addEventListener('click', (e) => e.stopPropagation());

    const updateCursor = () => {
      const { zoom } = miniRenderer.getView();
      plotWrap.style.cursor = zoom > 1.02 ? (dragging ? 'grabbing' : 'grab') : 'pointer';
    };

    plotWrap.querySelector('#ov-zoom-in')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const { zoom } = miniRenderer.getView();
      miniRenderer.setView({ zoom: Math.min(zoom * 1.35, 14) });
      updateCursor();
      miniRenderer.schedule();
    });
    plotWrap.querySelector('#ov-zoom-out')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const nextZoom = Math.max(miniRenderer.getView().zoom / 1.35, 0.5);
      miniRenderer.setView(nextZoom <= 1.02 ? { zoom: nextZoom, panX: 0, panY: 0 } : { zoom: nextZoom });
      updateCursor();
      miniRenderer.schedule();
    });
    plotWrap.querySelector('#ov-zoom-fit')?.addEventListener('click', (e) => {
      e.stopPropagation();
      miniRenderer.setView({ zoom: 1, panX: 0, panY: 0 });
      updateCursor();
      miniRenderer.schedule();
    });

    plotWrap.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
      const nextZoom = Math.min(Math.max(miniRenderer.getView().zoom * factor, 0.5), 14);
      miniRenderer.setView(nextZoom <= 1.02 ? { zoom: nextZoom, panX: 0, panY: 0 } : { zoom: nextZoom });
      updateCursor();
      miniRenderer.schedule();
    }, { passive: false });

    plotWrap.addEventListener('pointerdown', (e) => {
      if (e.target.closest('#ov-zoom-controls')) return;
      const v = miniRenderer.getView();
      if (v.zoom <= 1.02) {
        movedDist = 0;
        return;
      }
      dragging = true;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      startPanX = v.panX;
      startPanY = v.panY;
      movedDist = 0;
      try {
        plotWrap.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore synthetic/unsupported pointer capture errors
      }
      updateCursor();
    });

    plotWrap.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - dragStartX;
      const dy = e.clientY - dragStartY;
      movedDist = Math.max(movedDist, Math.hypot(dx, dy));
      miniRenderer.setView({ panX: startPanX - dx, panY: startPanY - dy });
      miniRenderer.schedule();
    });

    const endDrag = () => {
      if (dragging) {
        dragging = false;
        updateCursor();
      }
    };
    plotWrap.addEventListener('pointerup', endDrag);
    plotWrap.addEventListener('pointercancel', endDrag);
    plotWrap.addEventListener('lostpointercapture', endDrag);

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

    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => miniRenderer.schedule());
      ro.observe(plotHost);
    }
  }

  container.querySelectorAll('[data-ov-toggle-layer]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const layerName = btn.getAttribute('data-ov-toggle-layer');
      const visible = store.togglePointLayer(layerName);
      btn.classList.toggle('is-on', visible);
      btn.classList.toggle('is-off', !visible);
      btn.title = `Toggle ${layerName} points ${visible ? 'off' : 'on'}`;
      miniRenderer?.drawNow();
    });
  });

  container.querySelectorAll('[data-view-pt]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openViewer(Number(btn.getAttribute('data-view-pt')));
    });
  });

  return () => {
    ro?.disconnect();
    miniRenderer?.destroy();
  };
}
