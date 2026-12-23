import {
  computeAzimuthDeg,
  computeDistance2D,
  computeDistance3D,
  computePolygonArea,
  computePolylineLength,
  escapeHtml,
  formatBearing,
  formatNumber,
  parseGeoJson
} from '../geo.js';
import {
  CAD_ACCEPT_ATTR,
  computeEntityBounds,
  expandPolylineVertices,
  parseCadOrSurveyFile
} from '../cadFormats.js';
import { parseDwgFile } from '../dwgBridge.js';
import {
  POINT_LAYERS,
  POINT_LAYER_COLORS,
  getPointLayerColor,
  isPointLayerVisible
} from '../store.js';
import {
  CODE_GROUP_MODES,
  buildLineworkSpecsFromCodes,
  extractPointCodeKey,
  filterPointsByCodes,
  getCodeColor,
  groupPointsByCode
} from '../codeLinework.js';
import { reasonAutoLinework } from '../lineworkReasoner.js';

const LAYER_COLORS = POINT_LAYER_COLORS;

function pointToSegmentDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function entityLength(ent) {
  if (!ent) return 0;
  if (ent.type === 'LINE') return Math.hypot(ent.x2 - ent.x1, ent.y2 - ent.y1);
  if (ent.type === 'POLYLINE') {
    const pts = expandPolylineVertices(ent.vertices || [], ent.closed, 12);
    let len = 0;
    for (let i = 0; i < pts.length - 1; i++) len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    if (ent.closed && pts.length >= 3) len += Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y);
    return len;
  }
  if (ent.type === 'CIRCLE') return 2 * Math.PI * Math.abs(ent.radius || 0);
  if (ent.type === 'ARC') {
    let sweep = (ent.endAngle ?? 0) - (ent.startAngle ?? 0);
    if (sweep < 0) sweep += 360;
    return (Math.abs(sweep) * Math.PI / 180) * Math.abs(ent.radius || 0);
  }
  return 0;
}

export function renderViewer(
  container,
  {
    store,
    focusPointNumber = null,
    initialIsolatedCodes = null,
    initialCodeMode = 'string',
    initialConnectMode = false,
    navigate,
    toast = () => {}
  }
) {
  const layers = {
    grid: true,
    cad: true,
    tin: true,
    linework: true,
    points: true,
    labels: true
  };

  let measureMode = false;
  let measurePts = []; // [{ label, northing, easting, elevation }]
  let codeGroupMode = initialCodeMode || 'string';
  let isolatedCodes = new Set(Array.isArray(initialIsolatedCodes) ? initialIsolatedCodes : []);
  let dimOtherCodes = false;
  let connectMode = Boolean(initialConnectMode);
  let connectPts = []; // number[]
  let connectName = '';
  let connectLayer = 'Boundary';
  let connectClosed = false;
  let autoConnectStyle = 'separate'; // 'separate' | 'combined'
  let autoOrderMode = 'point-number';
  let selectedPtNum = focusPointNumber !== null ? Number(focusPointNumber) : null;
  let selectedEntityId = null;
  let loadingMsg = '';
  let addingPointLayer = false;

  let centerE = 5100;
  let centerN = 5100;
  let scale = 2.0;
  let canvasWidth = 600;
  let canvasHeight = 420;
  let hasFitted = false;
  let canvasRafId = null;
  let pendingHudText = null;
  let lastHudText = '';
  let cachedCanvasRect = null;
  let destroyed = false;
  const polylineCache = new WeakMap();
  let projectCache = null;

  function getCachedPolyline(ent) {
    let cached = polylineCache.get(ent);
    if (!cached) {
      cached = expandPolylineVertices(ent.vertices || [], ent.closed, 14);
      polylineCache.set(ent, cached);
    }
    return cached;
  }

  function getProjectCache(project) {
    if (!project) return null;
    const pts = project.points || [];
    const ptLayers = project.pointLayers || [];
    const cadLayers = project.cadLayers || [];
    if (
      projectCache &&
      projectCache.project === project &&
      projectCache.updatedAt === (project.updatedAt || 0) &&
      projectCache.ptsRef === pts &&
      projectCache.ptLayersRef === ptLayers &&
      projectCache.cadLayersRef === cadLayers
    ) {
      return projectCache;
    }
    const byNum = new Map();
    for (let i = 0; i < pts.length; i++) {
      byNum.set(Number(pts[i].number), pts[i]);
    }
    const ptLayerVisMap = new Map();
    const ptLayerColorMap = new Map();
    for (let i = 0; i < ptLayers.length; i++) {
      const l = ptLayers[i];
      if (!l || !l.name) continue;
      ptLayerVisMap.set(l.name, l.visible !== false);
      if (l.color) ptLayerColorMap.set(l.name, l.color);
    }
    const visibleLayers = new Set();
    for (let i = 0; i < cadLayers.length; i++) {
      if (cadLayers[i].visible !== false) visibleLayers.add(cadLayers[i].name);
    }
    projectCache = {
      project,
      updatedAt: project.updatedAt || 0,
      ptsRef: pts,
      ptLayersRef: ptLayers,
      cadLayersRef: cadLayers,
      byNum,
      ptLayerVisMap,
      ptLayerColorMap,
      visibleLayers,
      hasCadLayers: cadLayers.length > 0
    };
    return projectCache;
  }

  function getFastLayerColor(layerName, colorMap) {
    const clean = String(layerName || 'Topo').trim() || 'Topo';
    return colorMap.get(clean) || getPointLayerColor(clean);
  }

  function isFastLayerVisible(layerName, visMap) {
    if (visMap.size === 0) return true;
    const clean = String(layerName || 'Topo').trim() || 'Topo';
    return visMap.has(clean) ? visMap.get(clean) : true;
  }

  container.innerHTML = `
    <div class="viewer-layout">
      <div class="viewer-toolbar panel">
        <div class="viewer-tools-group">
          <button type="button" class="btn btn-sm btn-primary" id="vw-open-btn" title="Open DWG, DXF, LandXML, FBK, SCR, TXT, CSV, GeoJSON">📂 Open File</button>
          <input id="vw-file-input" type="file" accept="${CAD_ACCEPT_ATTR}" hidden />
          <button type="button" class="btn btn-sm ${measureMode ? 'btn-primary' : 'btn-secondary'}" id="vw-measure">📏 Measure</button>
          <button type="button" class="btn btn-sm ${connectMode ? 'btn-primary' : 'btn-secondary'}" id="vw-connect" title="Isolate codes & connect points into linework">🔗 Connect</button>
        </div>
        <div class="viewer-layers">
          <label class="toggle-chip"><input type="checkbox" data-layer="grid" checked /> Grid</label>
          <label class="toggle-chip"><input type="checkbox" data-layer="cad" checked /> CAD</label>
          <label class="toggle-chip"><input type="checkbox" data-layer="tin" checked /> TIN</label>
          <label class="toggle-chip"><input type="checkbox" data-layer="linework" checked /> Linework</label>
          <label class="toggle-chip"><input type="checkbox" data-layer="points" checked /> Points</label>
          <label class="toggle-chip"><input type="checkbox" data-layer="labels" checked /> Labels</label>
        </div>
      </div>

      <div id="vw-pt-layer-bar" class="cad-bar panel hidden"></div>
      <div id="vw-code-bar" class="cad-bar panel hidden"></div>
      <div id="vw-cad-bar" class="cad-bar panel hidden"></div>

      <div class="viewer-stage panel" id="vw-stage">
        <canvas id="vw-canvas" class="viewer-canvas"></canvas>
        <div class="viewer-drop-overlay" id="vw-drop-overlay">Drop .DWG, .DXF, LandXML, .FBK, .SCR, .TXT, or .CSV to view</div>
        <div class="viewer-loading hidden" id="vw-loading"></div>
        <div class="viewer-hud" id="vw-hud">
          <span>Drag to pan • Scroll to zoom • Tap point/CAD to inspect</span>
        </div>
        <div class="viewer-north" aria-hidden="true">N ▲</div>
        <div class="plot-zoom-controls" aria-label="Viewer zoom controls">
          <button type="button" class="plot-zoom-btn" id="vw-zoom-in" title="Zoom in" aria-label="Zoom in">＋</button>
          <button type="button" class="plot-zoom-btn" id="vw-zoom-out" title="Zoom out" aria-label="Zoom out">－</button>
          <button type="button" class="plot-zoom-btn plot-zoom-fit" id="vw-fit" title="Fit to extents" aria-label="Fit to extents">Fit</button>
        </div>
      </div>

      <div class="viewer-inspector panel" id="vw-inspector"></div>
    </div>
  `;

  const stage = container.querySelector('#vw-stage');
  const canvas = container.querySelector('#vw-canvas');
  const ctx = canvas.getContext('2d');
  const inspector = container.querySelector('#vw-inspector');
  const ptLayerBar = container.querySelector('#vw-pt-layer-bar');
  const codeBar = container.querySelector('#vw-code-bar');
  const cadBar = container.querySelector('#vw-cad-bar');
  const hud = container.querySelector('#vw-hud');
  const loadingEl = container.querySelector('#vw-loading');
  const fileInput = container.querySelector('#vw-file-input');

  function getProject() {
    return store.getActiveProject();
  }

  function getVisibleLayerSet(project) {
    const set = new Set();
    for (const l of project?.cadLayers || []) {
      if (l.visible !== false) set.add(l.name);
    }
    return set;
  }

  function setLoading(msg) {
    loadingMsg = msg;
    if (!loadingEl) return;
    if (msg) {
      loadingEl.innerHTML = `<span class="spinner"></span> ${escapeHtml(msg)}`;
      loadingEl.classList.remove('hidden');
    } else {
      loadingEl.classList.add('hidden');
    }
  }

  function worldToScreen(e, n) {
    return {
      x: canvasWidth / 2 + (e - centerE) * scale,
      y: canvasHeight / 2 - (n - centerN) * scale
    };
  }

  function screenToWorld(x, y) {
    return {
      e: centerE + (x - canvasWidth / 2) / scale,
      n: centerN - (y - canvasHeight / 2) / scale
    };
  }

  function getLayerVisiblePoints(project) {
    const pts = project?.points || [];
    return pts.filter((p) => isPointLayerVisible(project, p.layer));
  }

  function getActivePoints(project) {
    const pts = getLayerVisiblePoints(project);
    if (isolatedCodes.size === 0) return pts;
    return filterPointsByCodes(pts, isolatedCodes, codeGroupMode);
  }

  function fitToExtents() {
    const project = getProject();
    const visiblePts = getLayerVisiblePoints(project);
    const pts = isolatedCodes.size > 0 ? getActivePoints(project) : visiblePts;
    const visibleLayers = getVisibleLayerSet(project);
    const cadEnts = isolatedCodes.size > 0
      ? []
      : (project?.cadEntities || []).filter(
          (e) => !project?.cadLayers?.length || visibleLayers.has(e.layer)
        );

    let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
    for (const p of pts) {
      minE = Math.min(minE, Number(p.easting));
      maxE = Math.max(maxE, Number(p.easting));
      minN = Math.min(minN, Number(p.northing));
      maxN = Math.max(maxN, Number(p.northing));
    }

    const cadBounds = computeEntityBounds(cadEnts);
    if (cadBounds) {
      minE = Math.min(minE, cadBounds.minE);
      maxE = Math.max(maxE, cadBounds.maxE);
      minN = Math.min(minN, cadBounds.minN);
      maxN = Math.max(maxN, cadBounds.maxN);
    }

    if (!Number.isFinite(minE)) {
      centerE = 5000;
      centerN = 5000;
      scale = 2;
      render();
      return;
    }

    centerE = (minE + maxE) / 2;
    centerN = (minN + maxN) / 2;
    const spanE = Math.max(maxE - minE, 20);
    const spanN = Math.max(maxN - minN, 20);
    const padX = Math.max(canvasWidth * 0.14, 48);
    const padY = Math.max(canvasHeight * 0.14, 48);
    const sx = Math.max(canvasWidth - padX * 2, 60) / spanE;
    const sy = Math.max(canvasHeight - padY * 2, 60) / spanN;
    scale = Math.min(sx, sy);
    hasFitted = true;
    render();
  }

  function centerOnPoint(ptNum) {
    const project = getProject();
    const pt = project?.points?.find((p) => Number(p.number) === Number(ptNum));
    if (!pt) return;
    selectedPtNum = Number(pt.number);
    selectedEntityId = null;
    centerE = Number(pt.easting);
    centerN = Number(pt.northing);
    if (scale < 2.2) scale = 2.6;
    render();
  }

  function niceStep(rawStep) {
    const pow = Math.pow(10, Math.floor(Math.log10(Math.max(rawStep, 1e-6))));
    const norm = rawStep / pow;
    if (norm <= 1) return 1 * pow;
    if (norm <= 2) return 2 * pow;
    if (norm <= 5) return 5 * pow;
    return 10 * pow;
  }

  function drawPointLayersBar() {
    const project = getProject();
    const pointLayers = store.getPointLayers();
    if (!project || (pointLayers.length === 0 && (project.points || []).length === 0)) {
      ptLayerBar.classList.add('hidden');
      ptLayerBar.innerHTML = '';
      return;
    }

    const visibleCount = pointLayers.filter((l) => l.visible).length;
    const anyOff = visibleCount < pointLayers.length;
    const anyOn = visibleCount > 0;

    ptLayerBar.classList.remove('hidden');
    ptLayerBar.innerHTML = `
      <div class="cad-bar-row">
        <span class="cad-bar-title">Point Layers (${visibleCount}/${pointLayers.length})</span>
        <div class="cad-layer-chips">
          ${pointLayers
            .map(
              (l) => `
            <button type="button" class="cad-layer-chip ${l.visible ? 'is-on' : 'is-off'}" data-toggle-pt-layer="${escapeHtml(l.name)}" title="Click to turn ${escapeHtml(l.name)} points ${l.visible ? 'off' : 'on'}">
              <i class="legend-dot" style="background:${escapeHtml(l.color)}"></i>
              <span>${escapeHtml(l.name)} (${l.count})</span>
            </button>
          `
            )
            .join('')}
        </div>
        <div class="pt-layer-bar-actions">
          ${anyOff ? `<button type="button" class="btn btn-sm btn-secondary" id="vw-pt-layers-all-on">All On</button>` : ''}
          ${anyOn ? `<button type="button" class="btn btn-sm btn-secondary" id="vw-pt-layers-all-off">All Off</button>` : ''}
          ${(project.points || []).length > 0 ? `<button type="button" class="btn btn-sm btn-secondary" id="vw-split-layers-by-code" title="Automatically separate points into layers by their feature code">Split by Code</button>` : ''}
          <button type="button" class="btn btn-sm btn-secondary" id="vw-add-pt-layer-toggle">${addingPointLayer ? 'Cancel' : '+ Layer'}</button>
        </div>
      </div>
      ${addingPointLayer ? `
        <form class="pt-layer-inline-form" id="vw-add-pt-layer-form">
          <input class="input input-sm" id="vw-new-pt-layer-name" type="text" placeholder="New layer name (e.g. Trees, Curb, As-Built)…" required />
          <input class="pt-layer-color-input" id="vw-new-pt-layer-color" type="color" value="#2563EB" title="Layer color" aria-label="Layer color" />
          <button type="submit" class="btn btn-sm btn-primary">Create Layer</button>
        </form>
      ` : ''}
    `;

    ptLayerBar.querySelectorAll('[data-toggle-pt-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.togglePointLayer(btn.getAttribute('data-toggle-pt-layer'));
        render();
      });
    });

    ptLayerBar.querySelector('#vw-pt-layers-all-on')?.addEventListener('click', () => {
      store.setAllPointLayersVisibility(true);
      render();
    });

    ptLayerBar.querySelector('#vw-pt-layers-all-off')?.addEventListener('click', () => {
      store.setAllPointLayersVisibility(false);
      render();
    });

    ptLayerBar.querySelector('#vw-split-layers-by-code')?.addEventListener('click', () => {
      const res = store.separatePointsByCodeIntoLayers((p) => extractPointCodeKey(p.code, 'base'));
      toast(`Separated points into ${res.layerCount} code-based layer${res.layerCount === 1 ? '' : 's'}`);
      render();
    });

    ptLayerBar.querySelector('#vw-add-pt-layer-toggle')?.addEventListener('click', () => {
      addingPointLayer = !addingPointLayer;
      drawPointLayersBar();
      if (addingPointLayer) {
        ptLayerBar.querySelector('#vw-new-pt-layer-name')?.focus();
      }
    });

    ptLayerBar.querySelector('#vw-add-pt-layer-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const nameEl = ptLayerBar.querySelector('#vw-new-pt-layer-name');
      const colorEl = ptLayerBar.querySelector('#vw-new-pt-layer-color');
      const created = store.addPointLayer(nameEl?.value || '', colorEl?.value || '');
      if (created) {
        addingPointLayer = false;
        toast(`Created point layer "${created.name}"`);
        render();
      }
    });
  }

  function drawCodeBar() {
    const project = getProject();
    const pts = getLayerVisiblePoints(project);
    if (pts.length === 0) {
      codeBar.classList.add('hidden');
      codeBar.innerHTML = '';
      return;
    }

    const groups = groupPointsByCode(pts, codeGroupMode);
    const validKeys = new Set(groups.map((g) => g.key));
    for (const k of Array.from(isolatedCodes)) {
      if (!validKeys.has(k)) isolatedCodes.delete(k);
    }

    codeBar.classList.remove('hidden');
    codeBar.innerHTML = `
      <div class="cad-bar-row">
        <span class="cad-bar-title">Point Codes (${groups.length})</span>
        <select class="input input-sm" id="vw-code-mode" aria-label="Point code grouping mode">
          ${CODE_GROUP_MODES.map((m) => `<option value="${m.id}" ${codeGroupMode === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`).join('')}
        </select>
        <div class="cad-layer-chips">
          <button type="button" class="cad-layer-chip ${isolatedCodes.size === 0 ? 'is-on' : 'is-off'}" data-vw-iso-all="1">
            <span>All (${pts.length})</span>
          </button>
          ${groups
            .map((g) => {
              const isOn = isolatedCodes.size === 0 || isolatedCodes.has(g.key);
              const isSolo = isolatedCodes.has(g.key);
              return `
                <button type="button" class="cad-layer-chip ${isOn ? 'is-on' : 'is-off'} ${isSolo ? 'is-isolated' : ''}" data-vw-iso-code="${escapeHtml(g.key)}" title="Click to isolate ${escapeHtml(g.key)} (${g.count} pts)">
                  <i class="legend-dot" style="background:${escapeHtml(g.color)}"></i>
                  <span>${escapeHtml(g.key)} (${g.count})</span>
                </button>
              `;
            })
            .join('')}
        </div>
        ${isolatedCodes.size > 0 ? `
          <label class="toggle-chip">
            <input type="checkbox" id="vw-dim-others" ${dimOtherCodes ? 'checked' : ''} />
            <span>Dim others</span>
          </label>
          <button type="button" class="btn btn-sm btn-secondary" id="vw-fit-iso">Fit Isolated</button>
          <button type="button" class="btn btn-sm btn-secondary" id="vw-clear-iso">Show All</button>
        ` : ''}
      </div>
    `;

    codeBar.querySelector('#vw-code-mode')?.addEventListener('change', (e) => {
      codeGroupMode = e.target.value;
      isolatedCodes = new Set();
      render();
    });

    codeBar.querySelector('[data-vw-iso-all]')?.addEventListener('click', () => {
      isolatedCodes = new Set();
      render();
    });

    codeBar.querySelectorAll('[data-vw-iso-code]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-vw-iso-code');
        if (isolatedCodes.has(key)) isolatedCodes.delete(key);
        else isolatedCodes.add(key);
        if (isolatedCodes.size === 1 && connectMode && !connectName) {
          const grp = groups.find((g) => g.key === key);
          if (grp) connectLayer = grp.layer;
        }
        render();
      });
    });

    codeBar.querySelector('#vw-dim-others')?.addEventListener('change', (e) => {
      dimOtherCodes = e.target.checked;
      render();
    });

    codeBar.querySelector('#vw-fit-iso')?.addEventListener('click', fitToExtents);

    codeBar.querySelector('#vw-clear-iso')?.addEventListener('click', () => {
      isolatedCodes = new Set();
      fitToExtents();
    });
  }

  function drawCadBar() {
    const project = getProject();
    const cadLayers = project?.cadLayers || [];
    const overlays = project?.cadOverlays || [];
    if (cadLayers.length === 0 && overlays.length === 0) {
      cadBar.classList.add('hidden');
      cadBar.innerHTML = '';
      return;
    }

    cadBar.classList.remove('hidden');
    const thumbs = overlays.filter((o) => o.thumbnailDataUrl);

    cadBar.innerHTML = `
      <div class="cad-bar-row">
        <span class="cad-bar-title">CAD Layers (${cadLayers.length})</span>
        <div class="cad-layer-chips">
          ${cadLayers
            .map(
              (l) => `
            <button type="button" class="cad-layer-chip ${l.visible !== false ? 'is-on' : 'is-off'}" data-toggle-cad-layer="${escapeHtml(l.name)}">
              <i class="legend-dot" style="background:${escapeHtml(l.color || '#4E3BC9')}"></i>
              <span>${escapeHtml(l.name)}</span>
            </button>
          `
            )
            .join('')}
        </div>
        ${overlays.length > 0
          ? `<button type="button" class="btn btn-sm btn-danger" id="vw-clear-cad">Clear CAD</button>`
          : ''}
      </div>
      ${overlays.length > 0
        ? `<div class="cad-overlays-row">
            ${overlays
              .map(
                (o) => `
              <span class="chip">
                ${escapeHtml(o.filename)} (${escapeHtml(o.entityCount)} ent, ${escapeHtml(o.pointCount)} pts)
                <button type="button" class="chip-x" data-rm-overlay="${escapeHtml(o.id)}" title="Remove overlay">×</button>
              </span>
            `
              )
              .join('')}
          </div>`
        : ''}
      ${thumbs.length > 0 && (project.cadEntities || []).length === 0
        ? `<div class="dwg-thumb-box">
            ${thumbs
              .map(
                (o) => `
              <div>
                <div class="muted-small"><strong>${escapeHtml(o.filename)}</strong> — Embedded DWG Thumbnail (${escapeHtml(o.version)})</div>
                <img src="${o.thumbnailDataUrl}" alt="DWG Preview Thumbnail" class="dwg-thumb-img" />
              </div>
            `
              )
              .join('')}
          </div>`
        : ''}
    `;

    cadBar.querySelectorAll('[data-toggle-cad-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.toggleCadLayer(btn.getAttribute('data-toggle-cad-layer'));
        render();
      });
    });

    cadBar.querySelectorAll('[data-rm-overlay]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.clearCadOverlay(btn.getAttribute('data-rm-overlay'));
        toast('CAD overlay removed');
        fitToExtents();
      });
    });

    cadBar.querySelector('#vw-clear-cad')?.addEventListener('click', () => {
      store.clearAllCadData();
      selectedEntityId = null;
      toast('All CAD layers & overlays cleared');
      fitToExtents();
    });
  }

  function drawInspector() {
    const project = getProject();
    const pts = project?.points || [];
    const cadEnts = project?.cadEntities || [];

    if (connectMode) {
      const byNum = new Map(pts.map((p) => [Number(p.number), p]));
      const resolved = connectPts.map((n) => byNum.get(Number(n))).filter(Boolean);
      const isClosed = connectClosed && resolved.length >= 3;
      const len = computePolylineLength(resolved, isClosed);
      const area = isClosed ? computePolygonArea(resolved) : null;
      const isoList = Array.from(isolatedCodes);
      const allGroups = groupPointsByCode(pts, codeGroupMode);
      const targetCodes = isoList.length > 0 ? isoList : allGroups.filter((g) => g.canConnect).map((g) => g.key);
      const autoPreview = buildLineworkSpecsFromCodes(pts, targetCodes, {
        mode: codeGroupMode,
        connectMode: autoConnectStyle,
        orderMode: autoOrderMode,
        closed: connectClosed
      });

      inspector.innerHTML = `
        <div class="vw-connect-panel">
          <div class="vw-connect-top">
            <div>
              <strong>🔗 Connect Linework Mode:</strong>
              <span class="muted-small">Tap points on the plot in order to connect${isoList.length > 0 ? ` (isolated: ${escapeHtml(isoList.join(', '))})` : ''}, or auto-connect isolated codes below.</span>
            </div>
            <div class="vw-connect-actions">
              <button type="button" class="btn btn-sm btn-secondary" id="vw-conn-undo" ${connectPts.length === 0 ? 'disabled' : ''}>Undo</button>
              <button type="button" class="btn btn-sm btn-secondary" id="vw-conn-clear" ${connectPts.length === 0 ? 'disabled' : ''}>Clear</button>
              <button type="button" class="btn btn-sm btn-secondary" id="vw-conn-done">Done</button>
            </div>
          </div>

          <div class="vw-connect-form">
            <input class="input input-sm" id="vw-conn-name" type="text" value="${escapeHtml(connectName)}" placeholder="${escapeHtml(isoList.length === 1 ? `${isoList[0]} Linework` : 'Linework name…')}" />
            <select class="input input-sm" id="vw-conn-layer" aria-label="Linework layer">
              ${store.getAvailablePointLayerNames().map((l) => `<option value="${escapeHtml(l)}" ${connectLayer === l ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}
            </select>
            <label class="toggle-chip">
              <input type="checkbox" id="vw-conn-closed" ${connectClosed ? 'checked' : ''} />
              <span>Closed</span>
            </label>
            <button type="button" class="btn btn-sm btn-primary" id="vw-conn-save" ${resolved.length < 2 ? 'disabled' : ''}>
              Save Linework (${resolved.length} pts${resolved.length >= 2 ? ` • ${formatNumber(len, 1)} ft` : ''})
            </button>
          </div>

          ${resolved.length > 0 ? `
            <div class="vw-connect-seq mono">
              ${connectPts.map((n) => `Pt ${n}`).join(' → ')}${isClosed ? ` → Pt ${connectPts[0]}` : ''}
              ${area ? ` • Area: ${formatNumber(area.sqFt, 1)} sf (${formatNumber(area.acres, 4)} ac)` : ''}
            </div>
          ` : ''}

          ${targetCodes.length > 0 ? `
            <div class="vw-auto-connect-row">
              <span class="ins-label">QUICK AUTO-CONNECT</span>
              <select class="input input-sm" id="vw-auto-style" aria-label="Auto-connect style">
                <option value="separate" ${autoConnectStyle === 'separate' ? 'selected' : ''}>One line per code</option>
                <option value="combined" ${autoConnectStyle === 'combined' ? 'selected' : ''}>Combine into 1 line</option>
              </select>
              <select class="input input-sm" id="vw-auto-order" aria-label="Auto-connect order">
                <option value="point-number" ${autoOrderMode === 'point-number' ? 'selected' : ''}>Pt # Asc</option>
                <option value="point-number-desc" ${autoOrderMode === 'point-number-desc' ? 'selected' : ''}>Pt # Desc</option>
                <option value="nearest-neighbor" ${autoOrderMode === 'nearest-neighbor' ? 'selected' : ''}>Nearest Neighbor</option>
              </select>
              <button type="button" class="btn btn-sm btn-secondary" id="vw-auto-connect-btn" ${autoPreview.specs.length === 0 ? 'disabled' : ''}>
                ⚡ Auto-Connect ${isoList.length > 0 ? `Isolated (${autoPreview.specs.length})` : `All Codes (${autoPreview.specs.length})`}
              </button>
              <button type="button" class="btn btn-sm btn-primary" id="vw-smart-reason-btn" title="Auto-reason roads, sidewalks, buildings, gaps & parallel edges">
                ✨ Smart Auto-Connect
              </button>
              <button type="button" class="btn btn-sm btn-secondary" id="vw-open-smart-tab" title="Review reasoning explanations & preview before creating">
                Review Reasoning
              </button>
            </div>
          ` : ''}
        </div>
      `;

      inspector.querySelector('#vw-conn-name')?.addEventListener('input', (e) => {
        connectName = e.target.value;
      });
      inspector.querySelector('#vw-conn-layer')?.addEventListener('change', (e) => {
        connectLayer = e.target.value;
      });
      inspector.querySelector('#vw-conn-closed')?.addEventListener('change', (e) => {
        connectClosed = e.target.checked;
        render();
      });
      inspector.querySelector('#vw-conn-undo')?.addEventListener('click', () => {
        connectPts = connectPts.slice(0, -1);
        render();
      });
      inspector.querySelector('#vw-conn-clear')?.addEventListener('click', () => {
        connectPts = [];
        render();
      });
      inspector.querySelector('#vw-conn-done')?.addEventListener('click', () => {
        connectMode = false;
        connectPts = [];
        const btn = container.querySelector('#vw-connect');
        btn?.classList.remove('btn-primary');
        btn?.classList.add('btn-secondary');
        render();
      });
      inspector.querySelector('#vw-conn-save')?.addEventListener('click', () => {
        if (resolved.length < 2) return;
        const fallbackName = isoList.length === 1
          ? `${isoList[0]} Linework`
          : `Linework ${((project?.linework || []).length) + 1}`;
        store.addLinework({
          name: connectName.trim() || fallbackName,
          layer: connectLayer,
          closed: isClosed,
          pointNumbers: [...connectPts]
        });
        toast(`Created linework "${connectName.trim() || fallbackName}" (${connectPts.length} pts)`);
        connectPts = [];
        connectName = '';
        render();
      });
      inspector.querySelector('#vw-auto-style')?.addEventListener('change', (e) => {
        autoConnectStyle = e.target.value;
        drawInspector();
      });
      inspector.querySelector('#vw-auto-order')?.addEventListener('change', (e) => {
        autoOrderMode = e.target.value;
        drawInspector();
      });
      inspector.querySelector('#vw-auto-connect-btn')?.addEventListener('click', () => {
        const res = buildLineworkSpecsFromCodes(pts, targetCodes, {
          mode: codeGroupMode,
          connectMode: autoConnectStyle,
          orderMode: autoOrderMode,
          closed: connectClosed
        });
        if (res.specs.length === 0) {
          toast('Need at least 2 points in a selected code to connect');
          return;
        }
        const created = store.addLineworkBatch(
          res.specs.map((s) => ({
            name: s.name,
            layer: s.layer,
            closed: s.closed,
            pointNumbers: s.pointNumbers
          }))
        );
        toast(`Created ${created.length} linework string${created.length === 1 ? '' : 's'} from code${created.length === 1 ? '' : 's'}`);
        render();
      });
      inspector.querySelector('#vw-smart-reason-btn')?.addEventListener('click', () => {
        const reasoned = reasonAutoLinework(pts, {
          isolateCodes: isoList.length > 0 ? isoList : null,
          learnedCodes: store.getLearnedCodes()
        });
        const unkNote = reasoned.summary.unfamiliarCount > 0
          ? ` • ${reasoned.summary.unfamiliarCount} unfamiliar code${reasoned.summary.unfamiliarCount === 1 ? '' : 's'} to review in Smart Connect`
          : '';
        if (reasoned.proposals.length === 0) {
          toast(`No connectable features found (point-only codes like TREE/BM/MH were skipped)${unkNote}`);
          return;
        }
        const created = store.addLineworkBatch(
          reasoned.proposals.map((p) => ({
            name: p.name,
            layer: p.layer,
            closed: p.closed,
            pointNumbers: p.pointNumbers
          }))
        );
        const corNote = reasoned.summary.corridorsDetected > 0
          ? ` (${reasoned.summary.corridorsDetected} parallel corridor${reasoned.summary.corridorsDetected === 1 ? '' : 's'} split)`
          : '';
        toast(`Smart Connect created ${created.length} string${created.length === 1 ? '' : 's'}${corNote}${unkNote}`);
        render();
      });
      inspector.querySelector('#vw-open-smart-tab')?.addEventListener('click', () => {
        navigate('linework-points', {
          subTab: 'smart',
          isolateCodes: isoList.length > 0 ? isoList : null
        });
      });
      return;
    }

    if (measureMode) {
      if (measurePts.length === 2) {
        const [p1, p2] = measurePts;
        const hd = computeDistance2D(p1, p2);
        const sd = computeDistance3D(p1, p2);
        const dz = Number(p2.elevation || 0) - Number(p1.elevation || 0);
        const brg = formatBearing(computeAzimuthDeg(p1, p2));
        inspector.innerHTML = `
          <div class="inspector-grid">
            <div><span class="ins-label">INVERSE</span><strong>${escapeHtml(p1.label)} → ${escapeHtml(p2.label)}</strong></div>
            <div><span class="ins-label">HORIZ DIST</span><strong class="mono">${formatNumber(hd, 3)} ft</strong></div>
            <div><span class="ins-label">SLOPE DIST</span><strong class="mono">${formatNumber(sd, 3)} ft</strong></div>
            <div><span class="ins-label">Δ ELEV</span><strong class="mono">${dz >= 0 ? '+' : ''}${formatNumber(dz, 3)} ft</strong></div>
            <div><span class="ins-label">BEARING</span><strong class="mono">${escapeHtml(brg)}</strong></div>
            <div><button type="button" class="btn btn-sm btn-secondary" id="vw-clear-measure">Clear</button></div>
          </div>
        `;
        inspector.querySelector('#vw-clear-measure')?.addEventListener('click', () => {
          measurePts = [];
          render();
        });
        return;
      }
      inspector.innerHTML = `
        <div class="inspector-empty">
          <strong>Measure Tool Active:</strong> Tap ${measurePts.length === 0 ? 'first' : 'second'} survey point or CAD vertex${measurePts.length === 1 ? ` (From ${escapeHtml(measurePts[0].label)})` : ''}.
        </div>
      `;
      return;
    }

    if (selectedEntityId) {
      const ent = cadEnts.find((e) => e.id === selectedEntityId);
      if (ent) {
        const len = entityLength(ent);
        inspector.innerHTML = `
          <div class="inspector-grid">
            <div><span class="ins-label">CAD ENTITY</span><strong>${escapeHtml(ent.type)}</strong></div>
            <div><span class="ins-label">LAYER</span><span class="chip">${escapeHtml(ent.layer || '0')}</span></div>
            ${ent.type === 'CIRCLE' || ent.type === 'ARC'
              ? `<div><span class="ins-label">RADIUS</span><strong class="mono">${formatNumber(ent.radius, 3)} ft</strong></div>`
              : ''}
            ${len > 0
              ? `<div><span class="ins-label">LENGTH / PERIM</span><strong class="mono">${formatNumber(len, 2)} ft</strong></div>`
              : ''}
            ${ent.text
              ? `<div><span class="ins-label">TEXT</span><strong>${escapeHtml(ent.text.slice(0, 48))}</strong></div>`
              : ''}
            ${ent.blockName
              ? `<div><span class="ins-label">BLOCK</span><strong>${escapeHtml(ent.blockName)}</strong></div>`
              : ''}
            ${ent.label
              ? `<div><span class="ins-label">SOURCE</span><strong>${escapeHtml(ent.label)}</strong></div>`
              : ''}
          </div>
        `;
        return;
      }
    }

    const pt = pts.find((p) => Number(p.number) === Number(selectedPtNum));
    if (!pt) {
      inspector.innerHTML = `
        <div class="inspector-empty">
          <span><strong>${escapeHtml(project?.name || 'Survey Plot')}</strong> — ${pts.length} pts, ${(project?.linework || []).length} linework, ${cadEnts.length} CAD entities. Drop any .DWG/.DXF/LandXML/.TXT file onto the canvas.</span>
          <button type="button" class="btn btn-sm btn-secondary" id="vw-open-lp">Edit Points</button>
        </div>
      `;
      inspector.querySelector('#vw-open-lp')?.addEventListener('click', () => navigate('linework-points'));
      return;
    }

    const availLayers = store.getAvailablePointLayerNames();
    inspector.innerHTML = `
      <div class="inspector-grid">
        <div><span class="ins-label">POINT #</span><strong>Pt ${escapeHtml(pt.number)}</strong></div>
        <div><span class="ins-label">NORTHING</span><strong class="mono">${formatNumber(pt.northing, 3)}</strong></div>
        <div><span class="ins-label">EASTING</span><strong class="mono">${formatNumber(pt.easting, 3)}</strong></div>
        <div><span class="ins-label">ELEVATION</span><strong class="mono">${formatNumber(pt.elevation || 0, 3)}</strong></div>
        <div><span class="ins-label">DESCRIPTION</span><strong>${escapeHtml(pt.code)}</strong></div>
        <div>
          <span class="ins-label">LAYER</span>
          <select class="input input-sm" id="vw-pt-layer-select" aria-label="Point layer">
            ${availLayers.map((l) => `<option value="${escapeHtml(l)}" ${pt.layer === l ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}
          </select>
        </div>
      </div>
    `;
    inspector.querySelector('#vw-pt-layer-select')?.addEventListener('change', (e) => {
      const nextLayer = e.target.value;
      store.updatePoint(pt.number, { layer: nextLayer });
      toast(`Moved Pt ${pt.number} to layer "${nextLayer}"`);
      render();
    });
  }

  function drawCanvas() {
    const project = getProject();
    const pts = project?.points || [];
    const lws = project?.linework || [];
    const cache = getProjectCache(project);
    const cadEnts = project?.cadEntities || [];
    const visibleLayers = cache ? cache.visibleLayers : new Set();
    const hasCadLayers = cache ? cache.hasCadLayers : false;
    const ptLayerVisMap = cache ? cache.ptLayerVisMap : new Map();
    const ptLayerColorMap = cache ? cache.ptLayerColorMap : new Map();
    const byNum = cache ? cache.byNum : new Map();

    const cw = canvasWidth;
    const ch = canvasHeight;
    const halfW = cw / 2;
    const halfH = ch / 2;
    const s = scale;
    const cE = centerE;
    const cN = centerN;
    const toX = (e) => halfW + (e - cE) * s;
    const toY = (n) => halfH - (n - cN) * s;

    ctx.clearRect(0, 0, cw, ch);
    ctx.fillStyle = '#FAF9FE';
    ctx.fillRect(0, 0, cw, ch);

    // Coordinate grid
    if (layers.grid) {
      const topLeftE = cE - halfW / s;
      const topLeftN = cN + halfH / s;
      const botRightE = cE + halfW / s;
      const botRightN = cN - halfH / s;
      const step = niceStep(80 / s);

      ctx.strokeStyle = '#E5E2F3';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const startE = Math.floor(topLeftE / step) * step;
      for (let e = startE; e <= botRightE; e += step) {
        const sx = toX(e);
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, ch);
      }
      const startN = Math.floor(botRightN / step) * step;
      for (let n = startN; n <= topLeftN; n += step) {
        const sy = toY(n);
        ctx.moveTo(0, sy);
        ctx.lineTo(cw, sy);
      }
      ctx.stroke();

      ctx.fillStyle = '#736E8A';
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      for (let e = startE; e <= botRightE; e += step) {
        const sx = toX(e);
        if (sx > 30 && sx < cw - 30) {
          ctx.fillText(`E ${Math.round(e)}`, sx + 3, ch - 8);
        }
      }
      for (let n = startN; n <= topLeftN; n += step) {
        const sy = toY(n);
        if (sy > 16 && sy < ch - 20) {
          ctx.fillText(`N ${Math.round(n)}`, 6, sy - 3);
        }
      }
    }

    const margin = 40;
    const isInBounds = (minX, minY, maxX, maxY) =>
      maxX >= -margin && minX <= cw + margin && maxY >= -margin && minY <= ch + margin;

    // CAD Entities (TIN faces underneath, then vector entities)
    const isLayerVisible = (lname) => !hasCadLayers || visibleLayers.has(lname);

    if (layers.tin && cadEnts.length > 0) {
      for (let i = 0; i < cadEnts.length; i++) {
        const ent = cadEnts[i];
        if (ent.type !== '3DFACE' || !isLayerVisible(ent.layer)) continue;
        const verts = ent.vertices || [];
        if (verts.length < 3) continue;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        ctx.beginPath();
        for (let j = 0; j < verts.length; j++) {
          const sx = toX(verts[j].x);
          const sy = toY(verts[j].y);
          if (sx < minX) minX = sx;
          if (sx > maxX) maxX = sx;
          if (sy < minY) minY = sy;
          if (sy > maxY) maxY = sy;
          if (j === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        if (!isInBounds(minX, minY, maxX, maxY)) continue;
        const isSel = ent.id === selectedEntityId;
        const color = isSel ? '#FF6B24' : (ent.color || '#16A34A');
        ctx.closePath();
        ctx.fillStyle = `${color}22`;
        ctx.fill();
        ctx.strokeStyle = `${color}AA`;
        ctx.lineWidth = isSel ? 2.4 : 1.0;
        ctx.stroke();
      }
    }

    if (layers.cad && cadEnts.length > 0) {
      ctx.setLineDash([]);
      const lineBatches = new Map();
      let selectedLine = null;
      ctx.lineWidth = 2.0;

      for (let i = 0; i < cadEnts.length; i++) {
        const ent = cadEnts[i];
        if (ent.type === '3DFACE' || !isLayerVisible(ent.layer)) continue;
        const isSel = ent.id === selectedEntityId;
        const color = isSel ? '#FF6B24' : (ent.color || '#4E3BC9');

        if (ent.type === 'LINE') {
          const x1 = toX(ent.x1);
          const y1 = toY(ent.y1);
          const x2 = toX(ent.x2);
          const y2 = toY(ent.y2);
          if (!isInBounds(Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2))) continue;
          if (isSel) {
            selectedLine = { x1, y1, x2, y2, color };
          } else {
            let batch = lineBatches.get(color);
            if (!batch) {
              batch = [];
              lineBatches.set(color, batch);
            }
            batch.push(x1, y1, x2, y2);
          }
        } else if (ent.type === 'POLYLINE') {
          const expanded = getCachedPolyline(ent);
          if (expanded.length < 2) continue;
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
          ctx.beginPath();
          for (let j = 0; j < expanded.length; j++) {
            const sx = toX(expanded[j].x);
            const sy = toY(expanded[j].y);
            if (sx < minX) minX = sx;
            if (sx > maxX) maxX = sx;
            if (sy < minY) minY = sy;
            if (sy > maxY) maxY = sy;
            if (j === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          if (!isInBounds(minX, minY, maxX, maxY)) continue;
          ctx.strokeStyle = color;
          ctx.lineWidth = isSel ? 3.5 : 2.0;
          if (ent.closed) {
            ctx.closePath();
            ctx.fillStyle = `${color}16`;
            ctx.fill();
          }
          ctx.stroke();
        } else if (ent.type === 'CIRCLE') {
          const sx = toX(ent.cx);
          const sy = toY(ent.cy);
          const rPx = Math.max(1, Math.abs(ent.radius || 0) * s);
          if (!isInBounds(sx - rPx, sy - rPx, sx + rPx, sy + rPx)) continue;
          ctx.strokeStyle = color;
          ctx.lineWidth = isSel ? 3.5 : 2.0;
          ctx.beginPath();
          ctx.arc(sx, sy, rPx, 0, Math.PI * 2);
          ctx.stroke();
        } else if (ent.type === 'ARC') {
          const sx = toX(ent.cx);
          const sy = toY(ent.cy);
          const rPx = Math.max(1, Math.abs(ent.radius || 0) * s);
          if (!isInBounds(sx - rPx, sy - rPx, sx + rPx, sy + rPx)) continue;
          const a1 = -((ent.startAngle || 0) * Math.PI) / 180;
          const a2 = -((ent.endAngle || 180) * Math.PI) / 180;
          ctx.strokeStyle = color;
          ctx.lineWidth = isSel ? 3.5 : 2.0;
          ctx.beginPath();
          ctx.arc(sx, sy, rPx, a1, a2, true);
          ctx.stroke();
        } else if (ent.type === 'TEXT' && layers.labels) {
          const sx = toX(ent.x);
          const sy = toY(ent.y);
          if (!isInBounds(sx - 120, sy - 30, sx + 120, sy + 30)) continue;
          const pxSize = Math.max(10, Math.min(22, (ent.height || 2.5) * s * 0.9));
          ctx.save();
          ctx.translate(sx, sy);
          if (ent.rotation) ctx.rotate((-ent.rotation * Math.PI) / 180);
          ctx.font = `700 ${pxSize.toFixed(1)}px system-ui, -apple-system, sans-serif`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = isSel ? '#FF6B24' : '#181615';
          ctx.fillText(ent.text || '', 0, 0);
          ctx.restore();
        } else if (ent.type === 'INSERT') {
          const sx = toX(ent.x);
          const sy = toY(ent.y);
          if (!isInBounds(sx - 10, sy - 10, sx + 10, sy + 10)) continue;
          ctx.strokeStyle = color;
          ctx.lineWidth = isSel ? 3.5 : 2.0;
          ctx.strokeRect(sx - 5, sy - 5, 10, 10);
          ctx.beginPath();
          ctx.moveTo(sx - 7, sy);
          ctx.lineTo(sx + 7, sy);
          ctx.moveTo(sx, sy - 7);
          ctx.lineTo(sx, sy + 7);
          ctx.stroke();
          if (layers.labels && ent.blockName) {
            ctx.fillStyle = color;
            ctx.font = '700 9.5px ui-monospace, monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
            ctx.fillText(ent.blockName, sx + 8, sy + 3);
          }
        }
      }

      if (lineBatches.size > 0) {
        ctx.lineWidth = 2.0;
        for (const [color, coords] of lineBatches) {
          ctx.strokeStyle = color;
          ctx.beginPath();
          for (let j = 0; j < coords.length; j += 4) {
            ctx.moveTo(coords[j], coords[j + 1]);
            ctx.lineTo(coords[j + 2], coords[j + 3]);
          }
          ctx.stroke();
        }
      }
      if (selectedLine) {
        ctx.strokeStyle = selectedLine.color;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(selectedLine.x1, selectedLine.y1);
        ctx.lineTo(selectedLine.x2, selectedLine.y2);
        ctx.stroke();
      }
    }

    // Project Linework
    if (layers.linework && lws.length > 0) {
      for (let i = 0; i < lws.length; i++) {
        const lw = lws[i];
        const nums = lw.pointNumbers || [];
        if (nums.length < 2) continue;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        let count = 0;
        ctx.beginPath();
        for (let j = 0; j < nums.length; j++) {
          const p = byNum.get(Number(nums[j]));
          if (!p) continue;
          const sx = toX(p.easting);
          const sy = toY(p.northing);
          if (sx < minX) minX = sx;
          if (sx > maxX) maxX = sx;
          if (sy < minY) minY = sy;
          if (sy > maxY) maxY = sy;
          if (count === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
          count++;
        }
        if (count < 2 || !isInBounds(minX, minY, maxX, maxY)) continue;
        const color = getFastLayerColor(lw.layer, ptLayerColorMap);
        if (lw.closed && count >= 3) {
          ctx.closePath();
          ctx.fillStyle = `${color}1C`;
          ctx.fill();
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.6;
        if (lw.layer === 'Utility') ctx.setLineDash([7, 5]);
        else ctx.setLineDash([]);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // Measure rubber line
    if (measurePts.length === 2) {
      const [p1, p2] = measurePts;
      const s1x = toX(p1.easting);
      const s1y = toY(p1.northing);
      const s2x = toX(p2.easting);
      const s2y = toY(p2.northing);
      ctx.strokeStyle = '#FF6B24';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 4]);
      ctx.beginPath();
      ctx.moveTo(s1x, s1y);
      ctx.lineTo(s2x, s2y);
      ctx.stroke();
      ctx.setLineDash([]);

      const mx = (s1x + s2x) / 2;
      const my = (s1y + s2y) / 2;
      const label = `${formatNumber(computeDistance2D(p1, p2), 2)} ft`;
      ctx.font = '800 11px system-ui, sans-serif';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = '#181615';
      ctx.fillRect(mx - tw / 2 - 6, my - 11, tw + 12, 20);
      ctx.fillStyle = '#FFF8EB';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, mx, my - 1);
    }

    // Connect Mode draft polyline preview
    if (connectMode && connectPts.length >= 2) {
      let count = 0;
      ctx.beginPath();
      for (let i = 0; i < connectPts.length; i++) {
        const p = byNum.get(Number(connectPts[i]));
        if (!p) continue;
        const sx = toX(p.easting);
        const sy = toY(p.northing);
        if (count === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
        count++;
      }
      if (count >= 2) {
        if (connectClosed && count >= 3) {
          ctx.closePath();
          ctx.fillStyle = 'rgba(255, 107, 36, 0.14)';
          ctx.fill();
        }
        ctx.strokeStyle = '#FF6B24';
        ctx.lineWidth = 3.2;
        ctx.setLineDash([8, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Survey Points & Labels (viewport-culled, fast O(1) layer lookups)
    if (layers.points && pts.length > 0) {
      const hasIso = isolatedCodes.size > 0;
      const connectOrderMap = connectMode && connectPts.length > 0 ? new Map() : null;
      if (connectOrderMap) {
        for (let i = 0; i < connectPts.length; i++) {
          connectOrderMap.set(Number(connectPts[i]), i + 1);
        }
      }
      const measuredSet = measurePts.length > 0
        ? new Set(measurePts.map((m) => m.label))
        : null;

      // Collect visible screen-space points once so we can cap dense label rendering smoothly
      const inViewPts = [];
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (!isFastLayerVisible(p.layer, ptLayerVisMap)) continue;
        const sx = toX(p.easting);
        const sy = toY(p.northing);
        if (sx < -24 || sx > cw + 24 || sy < -24 || sy > ch + 24) continue;
        const codeKey = hasIso ? extractPointCodeKey(p.code, codeGroupMode) : '';
        const isVisible = !hasIso || isolatedCodes.has(codeKey);
        if (!isVisible && !dimOtherCodes) continue;
        inViewPts.push({ p, sx, sy, codeKey, isVisible });
      }

      const drawAllLabels = layers.labels && inViewPts.length <= 320;
      ctx.lineWidth = 1.5;

      for (let i = 0; i < inViewPts.length; i++) {
        const { p, sx, sy, codeKey, isVisible } = inViewPts[i];
        if (!isVisible && dimOtherCodes) {
          ctx.beginPath();
          ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(130, 125, 155, 0.25)';
          ctx.fill();
          continue;
        }

        const ptNum = Number(p.number);
        const color = hasIso ? getCodeColor(codeKey) : getFastLayerColor(p.layer, ptLayerColorMap);
        const isSelected = ptNum === Number(selectedPtNum);
        const isMeasured = measuredSet ? measuredSet.has(`Pt ${p.number}`) : false;
        const connSeq = connectOrderMap ? connectOrderMap.get(ptNum) : null;

        if (isSelected || isMeasured || connSeq) {
          ctx.beginPath();
          ctx.arc(sx, sy, 12, 0, Math.PI * 2);
          ctx.fillStyle = isMeasured || connSeq ? 'rgba(255,107,36,0.22)' : 'rgba(78,59,201,0.22)';
          ctx.fill();
          ctx.strokeStyle = isMeasured || connSeq ? '#FF6B24' : '#4E3BC9';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.lineWidth = 1.5;
        }

        ctx.fillStyle = color;
        ctx.strokeStyle = '#181615';

        if (p.layer === 'Control') {
          ctx.beginPath();
          ctx.moveTo(sx, sy - 7);
          ctx.lineTo(sx - 6.5, sy + 5);
          ctx.lineTo(sx + 6.5, sy + 5);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (p.layer === 'Boundary') {
          ctx.fillRect(sx - 4.8, sy - 4.8, 9.6, 9.6);
          ctx.strokeRect(sx - 4.8, sy - 4.8, 9.6, 9.6);
        } else {
          ctx.beginPath();
          ctx.arc(sx, sy, 4.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        if (connSeq) {
          ctx.beginPath();
          ctx.arc(sx - 10, sy - 10, 8, 0, Math.PI * 2);
          ctx.fillStyle = '#FF6B24';
          ctx.fill();
          ctx.strokeStyle = '#181615';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.lineWidth = 1.5;
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '900 9.5px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(connSeq), sx - 10, sy - 9.5);
        }

        if (layers.labels && (drawAllLabels || isSelected || isMeasured || connSeq)) {
          ctx.font = '800 11px system-ui, -apple-system, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillStyle = '#181615';
          ctx.fillText(String(p.number), sx + 8, sy - 3);
          ctx.font = '600 9.5px system-ui, -apple-system, sans-serif';
          ctx.fillStyle = '#534E6A';
          ctx.fillText((p.code || '').slice(0, 14), sx + 8, sy + 9);
        }
      }
    }
  }

  function scheduleCanvasRender() {
    if (destroyed || canvasRafId !== null) return;
    canvasRafId = requestAnimationFrame(() => {
      canvasRafId = null;
      if (destroyed) return;
      if (pendingHudText !== null && pendingHudText !== lastHudText) {
        lastHudText = pendingHudText;
        if (hud) hud.textContent = pendingHudText;
      }
      pendingHudText = null;
      drawCanvas();
    });
  }

  function renderCanvasAndInspector() {
    if (destroyed) return;
    if (canvasRafId !== null) {
      cancelAnimationFrame(canvasRafId);
      canvasRafId = null;
    }
    drawCanvas();
    drawInspector();
  }

  function render() {
    if (destroyed) return;
    if (canvasRafId !== null) {
      cancelAnimationFrame(canvasRafId);
      canvasRafId = null;
    }
    drawCanvas();
    drawPointLayersBar();
    drawCodeBar();
    drawCadBar();
    drawInspector();
  }

  function resizeCanvas() {
    const rect = stage.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    cachedCanvasRect = rect;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvasWidth = rect.width;
    canvasHeight = rect.height;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    canvas.style.width = `${rect.width}px`;
    canvas.style.height = `${rect.height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (!hasFitted) {
      fitToExtents();
      if (focusPointNumber !== null) {
        centerOnPoint(focusPointNumber);
      }
    } else {
      scheduleCanvasRender();
    }
  }

  function findNearestPoint(sx, sy, maxRadius = 22) {
    const project = getProject();
    const cache = getProjectCache(project);
    if (!cache) return null;
    const pts = cache.ptsRef;
    const visMap = cache.ptLayerVisMap;
    const hasIso = isolatedCodes.size > 0;
    let best = null;
    let bestDist = maxRadius;
    const halfW = canvasWidth / 2;
    const halfH = canvasHeight / 2;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!isFastLayerVisible(p.layer, visMap)) continue;
      if (hasIso && !isolatedCodes.has(extractPointCodeKey(p.code, codeGroupMode))) continue;
      const px = halfW + (p.easting - centerE) * scale;
      const py = halfH - (p.northing - centerN) * scale;
      const dx = px - sx;
      const dy = py - sy;
      if (Math.abs(dx) > bestDist || Math.abs(dy) > bestDist) continue;
      const d = Math.hypot(dx, dy);
      if (d <= bestDist) {
        bestDist = d;
        best = p;
      }
    }
    return best;
  }

  function findNearestCadVertex(sx, sy, maxRadius = 18) {
    const project = getProject();
    const visibleLayers = getVisibleLayerSet(project);
    let best = null;
    let bestDist = maxRadius;

    const test = (x, y, z, label) => {
      const sp = worldToScreen(x, y);
      const d = Math.hypot(sp.x - sx, sp.y - sy);
      if (d <= bestDist) {
        bestDist = d;
        best = { label, easting: x, northing: y, elevation: z || 0 };
      }
    };

    for (const ent of project?.cadEntities || []) {
      if (project?.cadLayers?.length && !visibleLayers.has(ent.layer)) continue;
      if (ent.type === 'LINE') {
        test(ent.x1, ent.y1, ent.z1, 'Line Start');
        test(ent.x2, ent.y2, ent.z2, 'Line End');
      } else if (ent.type === 'POLYLINE' || ent.type === '3DFACE') {
        (ent.vertices || []).forEach((v, i) => test(v.x, v.y, v.z, `${ent.type} V${i + 1}`));
      } else if (ent.type === 'CIRCLE' || ent.type === 'ARC') {
        test(ent.cx, ent.cy, ent.cz, `${ent.type} Center`);
      } else if (ent.type === 'INSERT') {
        test(ent.x, ent.y, ent.z, ent.blockName || 'Block');
      }
    }
    return best;
  }

  function findNearestCadEntity(sx, sy, maxRadius = 12) {
    const project = getProject();
    const visibleLayers = getVisibleLayerSet(project);
    let best = null;
    let bestDist = maxRadius;

    for (const ent of project?.cadEntities || []) {
      if (project?.cadLayers?.length && !visibleLayers.has(ent.layer)) continue;
      if (ent.type === 'LINE') {
        const s1 = worldToScreen(ent.x1, ent.y1);
        const s2 = worldToScreen(ent.x2, ent.y2);
        const d = pointToSegmentDist(sx, sy, s1.x, s1.y, s2.x, s2.y);
        if (d < bestDist) { bestDist = d; best = ent; }
      } else if (ent.type === 'POLYLINE') {
        const pts = getCachedPolyline(ent);
        const count = ent.closed ? pts.length : pts.length - 1;
        for (let i = 0; i < count; i++) {
          const s1 = worldToScreen(pts[i].x, pts[i].y);
          const s2 = worldToScreen(pts[(i + 1) % pts.length].x, pts[(i + 1) % pts.length].y);
          const d = pointToSegmentDist(sx, sy, s1.x, s1.y, s2.x, s2.y);
          if (d < bestDist) { bestDist = d; best = ent; }
        }
      } else if (ent.type === 'CIRCLE' || ent.type === 'ARC') {
        const sp = worldToScreen(ent.cx, ent.cy);
        const rPx = Math.abs(ent.radius || 0) * scale;
        const d = Math.abs(Math.hypot(sx - sp.x, sy - sp.y) - rPx);
        if (d < bestDist) { bestDist = d; best = ent; }
      } else if (ent.type === 'TEXT' || ent.type === 'INSERT') {
        const sp = worldToScreen(ent.x, ent.y);
        const d = Math.hypot(sx - sp.x, sy - sp.y);
        if (d < bestDist + 10) { bestDist = d; best = ent; }
      }
    }
    return best;
  }

  async function loadFileIntoViewer(file) {
    if (!file) return;
    const lower = file.name.toLowerCase();
    try {
      setLoading(`Loading ${file.name}…`);
      // Yield one frame so the loading overlay actually paints before heavy parsing
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (destroyed) return;
      let result;

      if (lower.endsWith('.dwg')) {
        const buf = await file.arrayBuffer();
        result = await parseDwgFile(buf, file.name);
      } else {
        const text = await file.text();
        if (lower.endsWith('.json') || lower.endsWith('.geojson')) {
          const parsed = JSON.parse(text);
          if (parsed.format === 'fieldops-project-bundle' && parsed.project) {
            store.importProjectBundle(parsed);
            toast(`Opened project backup: ${file.name}`);
            setLoading('');
            fitToExtents();
            return;
          }
          const gj = parseGeoJson(text);
          result = {
            points: gj.points,
            linework: gj.linework,
            cadEntities: [],
            cadLayers: [],
            metadata: { format: 'GeoJSON', version: '', units: '' },
            errors: gj.errors
          };
        } else {
          result = parseCadOrSurveyFile({ name: file.name, text });
        }
      }

      const res = store.bulkImportData({
        points: result.points || [],
        linework: result.linework || [],
        cadEntities: result.cadEntities || [],
        cadLayers: result.cadLayers || [],
        cadOverlay: {
          filename: file.name,
          format: result.metadata?.format || 'CAD',
          version: result.metadata?.version || '',
          units: result.metadata?.units || '',
          thumbnailDataUrl: result.thumbnailDataUrl || null
        }
      });

      if (destroyed) return;
      toast(
        `Loaded ${file.name}: ${res.addedPoints + res.updatedPoints} pts, ${res.addedEntities} CAD ent`
      );
      if (result.errors?.length) {
        toast(result.errors[0]);
      }
      fitToExtents();
    } catch (err) {
      if (!destroyed) toast(`Failed to open ${file.name}: ${err.message}`);
    } finally {
      if (!destroyed) setLoading('');
    }
  }

  // Open file & drag-and-drop onto Viewer stage
  container.querySelector('#vw-open-btn')?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (f) loadFileIntoViewer(f);
    e.target.value = '';
  });

  stage.addEventListener('dragover', (e) => {
    e.preventDefault();
    stage.classList.add('dragover');
  });
  stage.addEventListener('dragleave', () => stage.classList.remove('dragover'));
  stage.addEventListener('drop', (e) => {
    e.preventDefault();
    stage.classList.remove('dragover');
    const f = e.dataTransfer?.files?.[0];
    if (f) loadFileIntoViewer(f);
  });

  // Pointer Events (smooth mouse + touch drag, tap, AND 2-finger pinch-to-zoom)
  let dragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let startCenterE = 0;
  let startCenterN = 0;
  let pointerMoved = 0;
  const activePointers = new Map();
  let pinchState = null;

  function beginPinch() {
    const pts = Array.from(activePointers.values());
    if (pts.length < 2) return;
    const [a, b] = pts;
    const rect = cachedCanvasRect || canvas.getBoundingClientRect();
    const midX = (a.x + b.x) / 2 - rect.left;
    const midY = (a.y + b.y) / 2 - rect.top;
    const dist = Math.max(12, Math.hypot(b.x - a.x, b.y - a.y));
    pinchState = {
      startDist: dist,
      startScale: scale,
      worldAnchor: screenToWorld(midX, midY)
    };
    dragging = false;
    pointerMoved = 999;
  }

  canvas.addEventListener('pointerdown', (e) => {
    try {
      canvas.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore pointer capture errors
    }
    cachedCanvasRect = canvas.getBoundingClientRect();
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size === 2) {
      beginPinch();
      return;
    }
    if (activePointers.size > 2) return;
    dragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    startCenterE = centerE;
    startCenterN = centerN;
    pointerMoved = 0;
  });

  canvas.addEventListener('pointermove', (e) => {
    const rect = cachedCanvasRect || canvas.getBoundingClientRect();
    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (activePointers.size >= 2 && pinchState) {
      const [a, b] = Array.from(activePointers.values());
      const dist = Math.max(12, Math.hypot(b.x - a.x, b.y - a.y));
      const midX = (a.x + b.x) / 2 - rect.left;
      const midY = (a.y + b.y) / 2 - rect.top;
      const nextScale = Math.min(Math.max(pinchState.startScale * (dist / pinchState.startDist), 0.05), 60);
      scale = nextScale;
      centerE = pinchState.worldAnchor.e - (midX - canvasWidth / 2) / scale;
      centerN = pinchState.worldAnchor.n + (midY - canvasHeight / 2) / scale;
      pendingHudText = `N ${pinchState.worldAnchor.n.toFixed(2)}  •  E ${pinchState.worldAnchor.e.toFixed(2)}  •  Zoom ${scale.toFixed(1)} px/ft`;
      scheduleCanvasRender();
      return;
    }

    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const w = screenToWorld(sx, sy);
    pendingHudText = `N ${w.n.toFixed(2)}  •  E ${w.e.toFixed(2)}  •  Zoom ${scale.toFixed(1)} px/ft`;

    if (!dragging) {
      if (pendingHudText !== lastHudText) {
        lastHudText = pendingHudText;
        if (hud) hud.textContent = pendingHudText;
      }
      pendingHudText = null;
      return;
    }
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    pointerMoved = Math.max(pointerMoved, Math.hypot(dx, dy));
    centerE = startCenterE - dx / scale;
    centerN = startCenterN + dy / scale;
    scheduleCanvasRender();
  });

  function clearPointer(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) pinchState = null;
  }

  canvas.addEventListener('pointerup', (e) => {
    const wasPinching = Boolean(pinchState);
    clearPointer(e);
    if (wasPinching) {
      dragging = false;
      return;
    }
    if (!dragging) return;
    dragging = false;
    if (pointerMoved < 6) {
      const rect = cachedCanvasRect || canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const hitPt = findNearestPoint(sx, sy);

      if (connectMode) {
        if (hitPt) {
          const num = Number(hitPt.number);
          if (connectPts.length > 0 && connectPts[connectPts.length - 1] === num) {
            connectPts = connectPts.slice(0, -1);
          } else {
            connectPts = [...connectPts, num];
            if (connectPts.length === 1 && !connectName) {
              const key = extractPointCodeKey(hitPt.code, codeGroupMode);
              connectName = `${key} Linework`;
              if (hitPt.layer && store.getAvailablePointLayerNames().includes(hitPt.layer)) {
                connectLayer = hitPt.layer;
              }
            }
          }
        }
      } else if (measureMode) {
        let pick = hitPt
          ? { label: `Pt ${hitPt.number}`, easting: hitPt.easting, northing: hitPt.northing, elevation: hitPt.elevation || 0 }
          : findNearestCadVertex(sx, sy);
        if (pick) {
          if (measurePts.length >= 2) measurePts = [pick];
          else measurePts = [...measurePts, pick];
        }
      } else if (hitPt) {
        selectedPtNum = Number(hitPt.number);
        selectedEntityId = null;
      } else {
        const hitEnt = findNearestCadEntity(sx, sy);
        if (hitEnt) {
          selectedEntityId = hitEnt.id;
          selectedPtNum = null;
        } else {
          selectedPtNum = null;
          selectedEntityId = null;
        }
      }
      renderCanvasAndInspector();
    }
  });

  const cancelDrag = (e) => {
    clearPointer(e);
    dragging = false;
  };
  canvas.addEventListener('pointercancel', cancelDrag);
  canvas.addEventListener('lostpointercapture', cancelDrag);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = cachedCanvasRect || canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const before = screenToWorld(sx, sy);
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    scale = Math.min(Math.max(scale * factor, 0.05), 60);
    centerE = before.e - (sx - canvasWidth / 2) / scale;
    centerN = before.n + (sy - canvasHeight / 2) / scale;
    pendingHudText = `N ${before.n.toFixed(2)}  •  E ${before.e.toFixed(2)}  •  Zoom ${scale.toFixed(1)} px/ft`;
    scheduleCanvasRender();
  }, { passive: false });

  // Floating right-hand corner zoom controls (canvas-only rAF redraw, no DOM thrash)
  const zoomCtrlEl = container.querySelector('.plot-zoom-controls');
  zoomCtrlEl?.addEventListener('pointerdown', (e) => e.stopPropagation());
  container.querySelector('#vw-zoom-in')?.addEventListener('click', (e) => {
    e.stopPropagation();
    scale = Math.min(scale * 1.3, 60);
    scheduleCanvasRender();
  });
  container.querySelector('#vw-zoom-out')?.addEventListener('click', (e) => {
    e.stopPropagation();
    scale = Math.max(scale / 1.3, 0.05);
    scheduleCanvasRender();
  });
  container.querySelector('#vw-fit')?.addEventListener('click', (e) => {
    e.stopPropagation();
    fitToExtents();
  });

  const measureBtn = container.querySelector('#vw-measure');
  const connectBtn = container.querySelector('#vw-connect');

  measureBtn?.addEventListener('click', () => {
    measureMode = !measureMode;
    measurePts = [];
    if (measureMode && connectMode) {
      connectMode = false;
      connectPts = [];
      connectBtn?.classList.remove('btn-primary');
      connectBtn?.classList.add('btn-secondary');
    }
    measureBtn.classList.toggle('btn-primary', measureMode);
    measureBtn.classList.toggle('btn-secondary', !measureMode);
    render();
  });

  connectBtn?.addEventListener('click', () => {
    connectMode = !connectMode;
    connectPts = [];
    if (connectMode && measureMode) {
      measureMode = false;
      measurePts = [];
      measureBtn?.classList.remove('btn-primary');
      measureBtn?.classList.add('btn-secondary');
    }
    connectBtn.classList.toggle('btn-primary', connectMode);
    connectBtn.classList.toggle('btn-secondary', !connectMode);
    render();
  });

  container.querySelectorAll('[data-layer]').forEach((cb) => {
    cb.addEventListener('change', (e) => {
      layers[e.target.getAttribute('data-layer')] = e.target.checked;
      render();
    });
  });

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resizeCanvas()) : null;
  if (ro) ro.observe(stage);
  requestAnimationFrame(() => resizeCanvas());

  return () => {
    destroyed = true;
    activePointers.clear();
    if (ro) ro.disconnect();
    if (canvasRafId !== null) {
      cancelAnimationFrame(canvasRafId);
      canvasRafId = null;
    }
  };
}
