import { escapeHtml } from '../geo.js';
import {
  autoShapeWalls,
  computeBuildingStats,
  dist2D,
  distanceToSegment,
  findClosedBuildings,
  formatDimension,
  parseDimensionInput,
  snapPoint
} from '../sketchMath.js';

const CANVAS_W = 760;
const CANVAS_H = 480;

function makeId(prefix = 'sk') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Render the interactive FIELD NOTES SKETCH sheet modeled after the attached
 * dot-grid cream sketch pad image. Returns a cleanup function for global listeners.
 */
export function renderFieldSketch(container, { store, toast, onBackToSheet }) {
  let activeTool = 'draw'; // 'draw' | 'select' | 'marker-benchmark' | 'marker-turning' | 'marker-control'
  let chainVertexId = null; // Last vertex ID in active draw chain
  let chainStartId = null; // Starting vertex ID of active draw chain (for quick close highlight)
  let selectedWallId = null;
  let selectedMarkerId = null;
  let hoverSnap = null; // { x, y, snappedVertexId, snapType }
  let dragState = null; // { type: 'vertex'|'marker', id, startX, startY, moved }
  let shiftHeld = false;
  let history = []; // Undo stack of serialized { vertices, walls, markers }
  let redoStack = [];

  let dragDraftSketch = null;
  let svgRafId = null;
  let pendingSummaryUpdate = false;
  let pendingGeomUpdate = false;
  let cachedSvgRect = null;
  let destroyed = false;

  const getSketch = () => {
    if (dragDraftSketch) return dragDraftSketch;
    const fb = store.getFieldBook();
    return fb?.sketch || {
      unit: 'ft',
      gridSpacing: 20,
      unitsPerCell: 2,
      snapToGrid: true,
      orthoMode: false,
      showNorthArrow: true,
      showDimensions: true,
      showArea: true,
      showGrid: true,
      vertices: [],
      walls: [],
      markers: [],
      caption: ''
    };
  };

  function snapshot(sk) {
    return JSON.stringify({
      vertices: sk.vertices || [],
      walls: sk.walls || [],
      markers: sk.markers || []
    });
  }

  function pushUndo(sk) {
    history.push(snapshot(sk));
    if (history.length > 40) history.shift();
    redoStack = [];
  }

  function commitSketch(patch, pushHistory = false) {
    const cur = getSketch();
    if (pushHistory) pushUndo(cur);
    store.updateFieldBookSketch(patch);
  }

  function findWallBetween(walls, a, b) {
    return walls.find((w) => (w.a === a && w.b === b) || (w.a === b && w.b === a)) || null;
  }

  function getSvgCoords(svgEl, clientX, clientY) {
    const rect = svgEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    const x = ((clientX - rect.left) / rect.width) * CANVAS_W;
    const y = ((clientY - rect.top) / rect.height) * CANVAS_H;
    return {
      x: Math.max(12, Math.min(CANVAS_W - 12, x)),
      y: Math.max(12, Math.min(CANVAS_H - 12, y))
    };
  }

  function buildGridMarkup(sk) {
    if (!sk.showGrid) return '';
    const step = sk.gridSpacing || 20;
    const lines = [];
    for (let x = step; x < CANVAS_W; x += step) {
      const major = x % (step * 5) === 0;
      lines.push(
        `<line x1="${x}" y1="0" x2="${x}" y2="${CANVAS_H}" class="${major ? 'sk-grid-major' : 'sk-grid-minor'}" />`
      );
    }
    for (let y = step; y < CANVAS_H; y += step) {
      const major = y % (step * 5) === 0;
      lines.push(
        `<line x1="0" y1="${y}" x2="${CANVAS_W}" y2="${y}" class="${major ? 'sk-grid-major' : 'sk-grid-minor'}" />`
      );
    }
    return `<g class="sk-grid-layer" aria-hidden="true">${lines.join('')}</g>`;
  }

  function buildNorthArrowMarkup(sk) {
    if (!sk.showNorthArrow) return '';
    return `
      <g class="sk-north-arrow" transform="translate(${CANVAS_W - 46}, 46)" aria-label="North arrow">
        <circle cx="0" cy="0" r="22" fill="#FBF6E6" fill-opacity="0.92" stroke="#181615" stroke-width="1.5" />
        <path d="M0 -17 L7 10 L0 4 L-7 10 Z" fill="#181615" />
        <path d="M0 -17 L0 4 L-7 10 Z" fill="#4E3BC9" />
        <text x="0" y="-21" text-anchor="middle" class="sk-north-label">N</text>
      </g>
    `;
  }

  function buildLegendMarkup() {
    return `
      <g class="sk-canvas-legend" transform="translate(14, ${CANVAS_H - 22})" aria-hidden="true">
        <rect x="-6" y="-12" width="322" height="22" rx="4" fill="#FBF6E6" fill-opacity="0.9" stroke="#181615" stroke-opacity="0.22" stroke-width="1" />
        <polygon points="8,-6 14,5 2,5" fill="#181615" />
        <text x="19" y="3" class="sk-legend-txt">BENCHMARK</text>
        <circle cx="110" cy="-1" r="3.5" fill="#181615" />
        <text x="119" y="3" class="sk-legend-txt">TURNING POINT</text>
        <circle cx="228" cy="-1" r="5" fill="#FBF6E6" stroke="#181615" stroke-width="1.8" />
        <text x="239" y="3" class="sk-legend-txt">CONTROL</text>
      </g>
    `;
  }

  function buildGeometryInner(sk) {
    const vertices = sk.vertices || [];
    const walls = sk.walls || [];
    const markers = sk.markers || [];
    const vMap = new Map(vertices.map((v) => [v.id, v]));
    const buildings = findClosedBuildings(vertices, walls);

    // Subtle building fills + area labels
    const bldgMarkup = buildings.map((b, idx) => {
      const ptsAttr = b.points.map((p) => `${p.x},${p.y}`).join(' ');
      const stats = computeBuildingStats(b, walls, sk.gridSpacing || 20, sk.unit || 'ft', sk.unitsPerCell || 2);
      const label = sk.showArea
        ? `
          <g class="sk-bldg-label" pointer-events="none">
            <rect x="${b.centroid.x - 58}" y="${b.centroid.y - 18}" width="116" height="36" rx="6" fill="#FBF6E6" fill-opacity="0.92" stroke="#4E3BC9" stroke-width="1.2" />
            <text x="${b.centroid.x}" y="${b.centroid.y - 2}" text-anchor="middle" class="sk-bldg-title">BLDG ${idx + 1}</text>
            <text x="${b.centroid.x}" y="${b.centroid.y + 12}" text-anchor="middle" class="sk-bldg-area">${escapeHtml(stats.areaLabel)}${stats.areaExact ? '' : ' ~'}</text>
          </g>
        `
        : '';
      return `<polygon points="${ptsAttr}" class="sk-bldg-fill" />${label}`;
    }).join('');

    // Walls + dimension callouts
    const wallMarkup = walls.map((w, idx) => {
      const va = vMap.get(w.a);
      const vb = vMap.get(w.b);
      if (!va || !vb) return '';
      const isSelected = w.id === selectedWallId;
      const mx = (va.x + vb.x) / 2;
      const my = (va.y + vb.y) / 2;
      const lenPx = dist2D(va, vb);
      const dx = vb.x - va.x;
      const dy = vb.y - va.y;
      // Perpendicular normal offset so dimension label sits cleanly off the wall
      const nx = lenPx > 0 ? -dy / lenPx : 0;
      const ny = lenPx > 0 ? dx / lenPx : -1;
      const offset = 15;
      const lx = mx + nx * offset;
      const ly = my + ny * offset;

      const parsed = parseDimensionInput(w.dimension);
      const dimText = parsed !== null
        ? formatDimension(parsed, sk.unit || 'ft')
        : '';
      const tag = dimText ? `W${idx + 1}: ${dimText}` : `W${idx + 1}`;
      const pillW = Math.max(30, tag.length * 6.8 + 12);

      const dimMarkup = sk.showDimensions
        ? `
          <g class="sk-wall-dim ${isSelected ? 'is-selected' : ''} ${dimText ? 'has-dim' : ''}" data-wall-dim="${escapeHtml(w.id)}">
            <rect x="${lx - pillW / 2}" y="${ly - 9.5}" width="${pillW}" height="19" rx="4" />
            <text x="${lx}" y="${ly + 3.5}" text-anchor="middle">${escapeHtml(tag)}</text>
          </g>
        `
        : '';

      return `
        <g class="sk-wall-group ${isSelected ? 'is-selected' : ''}" data-wall-id="${escapeHtml(w.id)}">
          <line x1="${va.x}" y1="${va.y}" x2="${vb.x}" y2="${vb.y}" class="sk-wall-hit" />
          <line x1="${va.x}" y1="${va.y}" x2="${vb.x}" y2="${vb.y}" class="sk-wall-line" />
          ${dimMarkup}
        </g>
      `;
    }).join('');

    // Vertices / corners
    const vertexMarkup = vertices.map((v) => {
      const isStart = v.id === chainStartId;
      const isCurrent = v.id === chainVertexId;
      const isHoveredSnap = hoverSnap?.snappedVertexId === v.id;
      const cls = [
        'sk-vertex',
        isCurrent ? 'is-current' : '',
        isStart && chainVertexId && chainVertexId !== chainStartId ? 'is-close-target' : '',
        isHoveredSnap ? 'is-snap' : ''
      ].filter(Boolean).join(' ');
      return `
        <g class="${cls}" data-vertex-id="${escapeHtml(v.id)}">
          <circle cx="${v.x}" cy="${v.y}" r="${isHoveredSnap ? 11 : 7}" class="sk-vertex-ring" />
          <circle cx="${v.x}" cy="${v.y}" r="4.2" class="sk-vertex-dot" />
        </g>
      `;
    }).join('');

    // Survey markers (Benchmark ▲, Turning Point •, Control ○)
    const markerMarkup = markers.map((m) => {
      const isSel = m.id === selectedMarkerId;
      let glyph = '';
      if (m.type === 'benchmark') {
        glyph = `<polygon points="0,-8 8,6 -8,6" fill="#FF6B24" stroke="#181615" stroke-width="1.6" />`;
      } else if (m.type === 'turning') {
        glyph = `<circle cx="0" cy="0" r="4.5" fill="#181615" stroke="#FBF6E6" stroke-width="1.2" />`;
      } else {
        glyph = `<circle cx="0" cy="0" r="6.5" fill="#FBF6E6" stroke="#4E3BC9" stroke-width="2.2" />`;
      }
      return `
        <g class="sk-marker ${isSel ? 'is-selected' : ''}" data-marker-id="${escapeHtml(m.id)}" transform="translate(${m.x}, ${m.y})">
          ${glyph}
          ${m.label ? `<text x="0" y="18" text-anchor="middle" class="sk-marker-label">${escapeHtml(m.label)}</text>` : ''}
        </g>
      `;
    }).join('');

    return `${bldgMarkup}${wallMarkup}${vertexMarkup}${markerMarkup}`;
  }

  function buildPreviewInner(sk) {
    if (!hoverSnap) return '';
    if (activeTool === 'draw') {
      const vertices = sk.vertices || [];
      const vMap = new Map(vertices.map((v) => [v.id, v]));
      let previewMarkup = '';
      if (chainVertexId && vMap.has(chainVertexId)) {
        const from = vMap.get(chainVertexId);
        const dPx = dist2D(from, hoverSnap);
        const estUnits = (dPx / Math.max(1, sk.gridSpacing || 20)) * (sk.unitsPerCell || 2);
        const angleDeg = Math.round((Math.atan2(-(hoverSnap.y - from.y), hoverSnap.x - from.x) * 180) / Math.PI);
        const normAngle = ((angleDeg % 360) + 360) % 360;
        const mx = (from.x + hoverSnap.x) / 2;
        const my = (from.y + hoverSnap.y) / 2;
        const closeTag = hoverSnap.snapType === 'close' ? ' • CLOSE BLDG' : '';
        const labelText = dPx > 2 ? `${formatDimension(estUnits, sk.unit || 'ft')}  (${normAngle}°)${closeTag}` : '';
        previewMarkup = `
          <line x1="${from.x}" y1="${from.y}" x2="${hoverSnap.x}" y2="${hoverSnap.y}" class="sk-preview-line ${hoverSnap.snapType === 'close' ? 'is-close' : ''}" pointer-events="none" />
          ${labelText ? `
            <g class="sk-preview-pill" pointer-events="none">
              <rect x="${mx - labelText.length * 3.4 - 8}" y="${my - 26}" width="${labelText.length * 6.8 + 16}" height="18" rx="9" />
              <text x="${mx}" y="${my - 14}" text-anchor="middle">${escapeHtml(labelText)}</text>
            </g>
          ` : ''}
        `;
      }
      previewMarkup += `
        <circle cx="${hoverSnap.x}" cy="${hoverSnap.y}" r="${hoverSnap.snappedVertexId ? 9 : 4.5}" class="sk-cursor-snap ${hoverSnap.snapType === 'close' ? 'is-close' : ''}" pointer-events="none" />
      `;
      return previewMarkup;
    }
    if (activeTool.startsWith('marker-')) {
      return `<circle cx="${hoverSnap.x}" cy="${hoverSnap.y}" r="8" class="sk-cursor-snap" pointer-events="none" />`;
    }
    return '';
  }

  function buildStaticInner(sk) {
    return `
      <defs>
        <pattern id="sk-hatch" width="10" height="10" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
          <line x1="0" y1="0" x2="0" y2="10" stroke="#4E3BC9" stroke-opacity="0.14" stroke-width="1.2" />
        </pattern>
      </defs>
      ${buildGridMarkup(sk)}
      ${buildNorthArrowMarkup(sk)}
      ${buildLegendMarkup()}
    `;
  }

  function buildSvgInner(sk) {
    return `
      <g id="sk-layer-static">${buildStaticInner(sk)}</g>
      <g id="sk-layer-geometry">${buildGeometryInner(sk)}</g>
      <g id="sk-layer-preview">${buildPreviewInner(sk)}</g>
    `;
  }

  function updateSvgOnly(includeGeometry = true) {
    if (destroyed) return;
    const sk = getSketch();
    if (includeGeometry) {
      const geomEl = container.querySelector('#sk-layer-geometry');
      if (geomEl) {
        geomEl.innerHTML = buildGeometryInner(sk);
      } else {
        const svg = container.querySelector('#sk-svg');
        if (svg) svg.innerHTML = buildSvgInner(sk);
        return;
      }
    }
    const prevEl = container.querySelector('#sk-layer-preview');
    if (prevEl) {
      prevEl.innerHTML = buildPreviewInner(sk);
    } else {
      const svg = container.querySelector('#sk-svg');
      if (svg) svg.innerHTML = buildSvgInner(sk);
    }
  }

  function scheduleSvgUpdate(includeSummary = false, includeGeometry = includeSummary) {
    if (destroyed) return;
    if (includeSummary) pendingSummaryUpdate = true;
    if (includeGeometry) pendingGeomUpdate = true;
    if (svgRafId !== null) return;
    svgRafId = requestAnimationFrame(() => {
      svgRafId = null;
      if (destroyed) return;
      const doSummary = pendingSummaryUpdate;
      const doGeom = pendingGeomUpdate;
      pendingSummaryUpdate = false;
      pendingGeomUpdate = false;
      updateSvgOnly(doGeom);
      if (doSummary) updateSummaryOnly();
    });
  }

  function updateSummaryOnly() {
    const summaryEl = container.querySelector('#sk-bldg-summary');
    if (!summaryEl) return;
    const sk = getSketch();
    const buildings = findClosedBuildings(sk.vertices || [], sk.walls || []);
    summaryEl.innerHTML = buildBuildingSummaryHtml(buildings, sk);
  }

  function buildBuildingSummaryHtml(buildings, sk) {
    if (buildings.length === 0) {
      if ((sk.walls || []).length === 0) {
        return `<div class="sk-summary-empty">Click anywhere on the cream sketch sheet to place Corner 1, keep clicking corners, and click the starting corner to close a building.</div>`;
      }
      return `<div class="sk-summary-empty">Open linework (${sk.walls.length} wall${sk.walls.length === 1 ? '' : 's'}). Click the starting corner to close into a building and calculate area.</div>`;
    }
    return buildings.map((b, idx) => {
      const stats = computeBuildingStats(b, sk.walls || [], sk.gridSpacing || 20, sk.unit || 'ft', sk.unitsPerCell || 2);
      const perimLabel = formatDimension(stats.perimeter, sk.unit || 'ft');
      return `
        <div class="sk-bldg-card">
          <div class="sk-bldg-card-head">
            <strong>Building ${idx + 1}</strong>
            <span class="chip ${stats.allDimensioned ? 'sk-chip-ok' : ''}">${stats.dimensionedCount}/${stats.wallCount} walls dimensioned</span>
          </div>
          <div class="sk-bldg-metrics">
            <div><span class="sk-metric-lbl">Perimeter</span><strong>${escapeHtml(perimLabel || '—')}</strong></div>
            <div><span class="sk-metric-lbl">Area${stats.areaExact ? ' (Exact)' : ' (Est.)'}</span><strong>${escapeHtml(stats.areaLabel)}</strong></div>
          </div>
        </div>
      `;
    }).join('');
  }

  function draw() {
    const sk = getSketch();
    const walls = sk.walls || [];
    const markers = sk.markers || [];
    const buildings = findClosedBuildings(sk.vertices || [], walls);
    const orthoEffective = sk.orthoMode || shiftHeld;

    container.innerHTML = `
      <div class="sk-layout">
        <!-- Left / Main: Authentic Dot-Grid Bordered Cream Field Notes Sketch Sheet -->
        <div class="sk-main-col">
          <div class="panel sk-toolbar">
            <div class="sk-tool-group" role="group" aria-label="Sketch drawing tools">
              <button type="button" class="sk-tool-btn ${activeTool === 'draw' ? 'active' : ''}" data-tool="draw" title="Click corners to draw walls">✎ Draw Wall</button>
              <button type="button" class="sk-tool-btn ${activeTool === 'select' ? 'active' : ''}" data-tool="select" title="Select walls or drag corners">↖ Select / Move</button>
              <button type="button" class="sk-tool-btn ${activeTool === 'marker-benchmark' ? 'active' : ''}" data-tool="marker-benchmark" title="Place Benchmark marker">▲ BM</button>
              <button type="button" class="sk-tool-btn ${activeTool === 'marker-turning' ? 'active' : ''}" data-tool="marker-turning" title="Place Turning Point marker">• TP</button>
              <button type="button" class="sk-tool-btn ${activeTool === 'marker-control' ? 'active' : ''}" data-tool="marker-control" title="Place Control marker">○ CTRL</button>
            </div>
            <div class="sk-tool-group">
              <button type="button" class="btn btn-sm btn-secondary" id="sk-add-rect" title="Insert a 4-wall starter building rectangle">＋ Rect Bldg</button>
              <button type="button" class="btn btn-sm btn-secondary" id="sk-undo" ${history.length === 0 ? 'disabled' : ''}>↶ Undo</button>
              <button type="button" class="btn btn-sm btn-secondary" id="sk-redo" ${redoStack.length === 0 ? 'disabled' : ''}>↷ Redo</button>
              <button type="button" class="btn btn-sm btn-danger" id="sk-clear" ${walls.length === 0 && markers.length === 0 && (sk.vertices || []).length === 0 ? 'disabled' : ''}>Clear</button>
            </div>
          </div>

          <div class="sk-options-bar">
            <label class="sk-toggle"><input type="checkbox" id="sk-snap" ${sk.snapToGrid ? 'checked' : ''} /> Grid Snap</label>
            <label class="sk-toggle"><input type="checkbox" id="sk-ortho" ${sk.orthoMode ? 'checked' : ''} /> Ortho 90° <span class="muted-small">(Shift)</span></label>
            <label class="sk-toggle"><input type="checkbox" id="sk-dims" ${sk.showDimensions ? 'checked' : ''} /> Dims</label>
            <label class="sk-toggle"><input type="checkbox" id="sk-grid" ${sk.showGrid ? 'checked' : ''} /> Grid</label>
            <label class="sk-toggle"><input type="checkbox" id="sk-north" ${sk.showNorthArrow ? 'checked' : ''} /> North Arrow</label>
            <label class="sk-unit-wrap">
              <span>Units</span>
              <select class="input sk-unit-select" id="sk-unit">
                <option value="ft" ${sk.unit === 'ft' ? 'selected' : ''}>Decimal ft</option>
                <option value="ft-in" ${sk.unit === 'ft-in' ? 'selected' : ''}>Feet-Inches</option>
                <option value="m" ${sk.unit === 'm' ? 'selected' : ''}>Meters</option>
              </select>
            </label>
            <button type="button" class="btn btn-sm btn-secondary" id="sk-export-svg">Export SVG</button>
          </div>

          <!-- Cream FIELD NOTES SKETCH sheet with grid & dot-intersection border (matches attached image) -->
          <div class="sk-sheet-frame">
            <div class="sk-sheet-inner">
              <div class="sk-sheet-header">
                <span class="sk-sheet-title">FIELD NOTES SKETCH</span>
              </div>
              <div class="sk-canvas-wrap">
                <svg
                  id="sk-svg"
                  class="sk-svg tool-${escapeHtml(activeTool)} ${orthoEffective ? 'is-ortho' : ''}"
                  viewBox="0 0 ${CANVAS_W} ${CANVAS_H}"
                  preserveAspectRatio="xMidYMid meet"
                  role="img"
                  aria-label="Interactive field notes building sketch canvas"
                >${buildSvgInner(sk)}</svg>
              </div>
              <div class="sk-status-strip">
                <span id="sk-status-hint">
                  ${activeTool === 'draw'
                    ? (chainVertexId
                        ? 'Click next corner • Click starting corner to close building • Esc / Right-click to finish line'
                        : 'Click to place first corner and start drawing walls')
                    : activeTool === 'select'
                      ? 'Click a wall to edit its dimension • Drag any corner or marker to reposition'
                      : 'Click on the sketch to place a survey legend marker'}
                </span>
                ${chainVertexId ? `<button type="button" class="btn-link" id="sk-end-chain">Finish Chain</button>` : ''}
              </div>
            </div>
          </div>
        </div>

        <!-- Right Panel: Wall Dimensions, Building Stats, Markers & Caption -->
        <aside class="sk-side-col">
          <div class="panel sk-side-panel">
            <div class="panel-header">
              <div>
                <h3>Wall Dimensions</h3>
                <p class="panel-sub">Enter length for each wall (e.g. 42.5 or 42' 6")</p>
              </div>
              ${walls.length > 0 ? `<button type="button" class="btn btn-sm btn-primary" id="sk-auto-shape" title="Reshape walls to visually match entered dimensions">Fit to Dims</button>` : ''}
            </div>

            <div id="sk-bldg-summary" class="sk-bldg-summary">${buildBuildingSummaryHtml(buildings, sk)}</div>

            <div class="sk-walls-list">
              ${walls.length === 0
                ? `<div class="sk-empty-walls">No walls drawn yet. Click on the sketch pad or click <strong>＋ Rect Bldg</strong> to start.</div>`
                : walls.map((w, idx) => `
                  <div class="sk-wall-row ${w.id === selectedWallId ? 'is-selected' : ''}" data-wall-row="${escapeHtml(w.id)}">
                    <div class="sk-wall-row-head">
                      <button type="button" class="sk-wall-badge" data-select-wall="${escapeHtml(w.id)}">W${idx + 1}</button>
                      <input
                        type="text"
                        class="input sk-dim-input mono"
                        data-wall-dim-input="${escapeHtml(w.id)}"
                        value="${escapeHtml(w.dimension || '')}"
                        placeholder="${sk.unit === 'm' ? 'e.g. 12.5' : (sk.unit === 'ft-in' ? '42\' 6"' : 'e.g. 42.5')}"
                        aria-label="Wall ${idx + 1} dimension"
                      />
                      <span class="sk-dim-unit">${escapeHtml(sk.unit === 'm' ? 'm' : 'ft')}</span>
                      <button type="button" class="sk-row-del" data-del-wall="${escapeHtml(w.id)}" title="Delete wall W${idx + 1}" aria-label="Delete wall ${idx + 1}">×</button>
                    </div>
                    <div class="sk-wall-row-meta">
                      <input
                        type="text"
                        class="input sk-meta-input"
                        data-wall-label-input="${escapeHtml(w.id)}"
                        value="${escapeHtml(w.label || '')}"
                        placeholder="Label (e.g. North Wall)"
                        aria-label="Wall ${idx + 1} label"
                      />
                      <input
                        type="text"
                        class="input sk-meta-input"
                        data-wall-note-input="${escapeHtml(w.id)}"
                        value="${escapeHtml(w.note || '')}"
                        placeholder="Note (door, bay, window…)"
                        aria-label="Wall ${idx + 1} note"
                      />
                    </div>
                  </div>
                `).join('')}
            </div>

            ${markers.length > 0 ? `
              <div class="panel-divider"></div>
              <div class="sk-markers-section">
                <h4>Survey Markers</h4>
                <div class="sk-markers-list">
                  ${markers.map((m) => {
                    const icon = m.type === 'benchmark' ? '▲' : m.type === 'turning' ? '•' : '○';
                    return `
                      <div class="sk-marker-row ${m.id === selectedMarkerId ? 'is-selected' : ''}">
                        <span class="sk-marker-ico">${icon}</span>
                        <input type="text" class="input sk-meta-input" data-marker-label="${escapeHtml(m.id)}" value="${escapeHtml(m.label || '')}" placeholder="Marker label" />
                        <button type="button" class="sk-row-del" data-del-marker="${escapeHtml(m.id)}" title="Delete marker" aria-label="Delete marker">×</button>
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>
            ` : ''}

            <div class="panel-divider"></div>
            <label class="field">
              <span>Sketch Note / Caption</span>
              <textarea class="input textarea" id="sk-caption" rows="2" placeholder="Describe building orientation, roof type, ties to monument…">${escapeHtml(sk.caption || '')}</textarea>
            </label>

            ${onBackToSheet ? `
              <div class="sk-side-footer">
                <button type="button" class="btn btn-sm btn-secondary" id="sk-go-sheet">← Fill Field Book Sections</button>
              </div>
            ` : ''}
          </div>
        </aside>
      </div>
    `;

    bindEvents();
  }

  function bindEvents() {
    const svg = container.querySelector('#sk-svg');

    // Tool buttons
    container.querySelectorAll('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTool = btn.getAttribute('data-tool');
        if (activeTool !== 'draw') {
          chainVertexId = null;
          chainStartId = null;
          hoverSnap = null;
        }
        draw();
      });
    });

    // End active chain
    container.querySelector('#sk-end-chain')?.addEventListener('click', () => {
      chainVertexId = null;
      chainStartId = null;
      hoverSnap = null;
      draw();
    });

    // Quick Starter Rectangle
    container.querySelector('#sk-add-rect')?.addEventListener('click', () => {
      const sk = getSketch();
      // Offset new rectangle slightly if there are already walls
      const offset = Math.min(80, (sk.walls || []).length * 10);
      const x1 = 160 + offset;
      const y1 = 120 + offset * 0.5;
      const x2 = x1 + 280;
      const y2 = y1 + 180;
      const v1 = { id: makeId('v'), x: x1, y: y1 };
      const v2 = { id: makeId('v'), x: x2, y: y1 };
      const v3 = { id: makeId('v'), x: x2, y: y2 };
      const v4 = { id: makeId('v'), x: x1, y: y2 };
      const newWalls = [
        { id: makeId('w'), a: v1.id, b: v2.id, dimension: '', label: 'North Wall', note: '' },
        { id: makeId('w'), a: v2.id, b: v3.id, dimension: '', label: 'East Wall', note: '' },
        { id: makeId('w'), a: v3.id, b: v4.id, dimension: '', label: 'South Wall', note: '' },
        { id: makeId('w'), a: v4.id, b: v1.id, dimension: '', label: 'West Wall', note: '' }
      ];
      commitSketch({
        vertices: [...(sk.vertices || []), v1, v2, v3, v4],
        walls: [...(sk.walls || []), ...newWalls]
      }, true);
      chainVertexId = null;
      chainStartId = null;
      selectedWallId = newWalls[0].id;
      toast('Added 4-wall rectangle — enter dimensions for each wall');
      draw();
      container.querySelector(`[data-wall-dim-input="${newWalls[0].id}"]`)?.focus();
    });

    // Undo / Redo / Clear
    container.querySelector('#sk-undo')?.addEventListener('click', () => {
      if (history.length === 0) return;
      const cur = getSketch();
      redoStack.push(snapshot(cur));
      const prev = JSON.parse(history.pop());
      chainVertexId = null;
      chainStartId = null;
      selectedWallId = null;
      selectedMarkerId = null;
      commitSketch(prev, false);
      draw();
    });

    container.querySelector('#sk-redo')?.addEventListener('click', () => {
      if (redoStack.length === 0) return;
      const cur = getSketch();
      history.push(snapshot(cur));
      const next = JSON.parse(redoStack.pop());
      chainVertexId = null;
      chainStartId = null;
      commitSketch(next, false);
      draw();
    });

    container.querySelector('#sk-clear')?.addEventListener('click', () => {
      const sk = getSketch();
      if ((sk.walls || []).length === 0 && (sk.vertices || []).length === 0 && (sk.markers || []).length === 0) return;
      commitSketch({ vertices: [], walls: [], markers: [] }, true);
      chainVertexId = null;
      chainStartId = null;
      selectedWallId = null;
      selectedMarkerId = null;
      toast('Sketch cleared');
      draw();
    });

    // Toggles
    const bindToggle = (sel, key) => {
      container.querySelector(sel)?.addEventListener('change', (e) => {
        commitSketch({ [key]: e.target.checked }, false);
        updateSvgOnly();
      });
    };
    bindToggle('#sk-snap', 'snapToGrid');
    bindToggle('#sk-ortho', 'orthoMode');
    bindToggle('#sk-dims', 'showDimensions');
    bindToggle('#sk-grid', 'showGrid');
    bindToggle('#sk-north', 'showNorthArrow');

    container.querySelector('#sk-unit')?.addEventListener('change', (e) => {
      commitSketch({ unit: e.target.value }, false);
      draw();
    });

    // Auto-shape to entered dimensions
    container.querySelector('#sk-auto-shape')?.addEventListener('click', () => {
      const sk = getSketch();
      const hasAny = (sk.walls || []).some((w) => parseDimensionInput(w.dimension) !== null);
      if (!hasAny) {
        toast('Enter at least one wall dimension first');
        return;
      }
      const nextVerts = autoShapeWalls(sk.vertices || [], sk.walls || [], sk.gridSpacing || 20, sk.unitsPerCell || 2);
      commitSketch({ vertices: nextVerts }, true);
      toast('Walls reshaped to entered dimensions');
      draw();
    });

    // Export SVG
    container.querySelector('#sk-export-svg')?.addEventListener('click', () => {
      const svgEl = container.querySelector('#sk-svg');
      if (!svgEl) return;
      const serialized = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CANVAS_W} ${CANVAS_H}" width="${CANVAS_W}" height="${CANVAS_H}" style="background:#FBF6E6">\n${svgEl.innerHTML}\n</svg>`;
      const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const proj = store.getActiveProject();
      a.href = url;
      a.download = `${(proj?.jobNumber || 'field-sketch').replace(/[^a-zA-Z0-9_-]+/g, '')}-sketch.svg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('Sketch exported as SVG');
    });

    container.querySelector('#sk-go-sheet')?.addEventListener('click', () => {
      if (onBackToSheet) onBackToSheet();
    });

    // Caption live auto-save
    container.querySelector('#sk-caption')?.addEventListener('input', (e) => {
      store.updateFieldBookSketch({ caption: e.target.value });
    });

    // Wall Dimension inputs — update canvas & summary live WITHOUT losing input focus!
    container.querySelectorAll('[data-wall-dim-input]').forEach((input) => {
      const wallId = input.getAttribute('data-wall-dim-input');
      input.addEventListener('focus', () => {
        selectedWallId = wallId;
        container.querySelectorAll('.sk-wall-row').forEach((r) => {
          r.classList.toggle('is-selected', r.getAttribute('data-wall-row') === wallId);
        });
        scheduleSvgUpdate(false, true);
      });
      input.addEventListener('input', (e) => {
        const sk = getSketch();
        const walls = (sk.walls || []).map((w) =>
          w.id === wallId ? { ...w, dimension: e.target.value } : w
        );
        store.updateFieldBookSketch({ walls });
        scheduleSvgUpdate(true, true);
      });
    });

    container.querySelectorAll('[data-wall-label-input]').forEach((input) => {
      const wallId = input.getAttribute('data-wall-label-input');
      input.addEventListener('input', (e) => {
        const sk = getSketch();
        const walls = (sk.walls || []).map((w) =>
          w.id === wallId ? { ...w, label: e.target.value } : w
        );
        store.updateFieldBookSketch({ walls });
      });
    });

    container.querySelectorAll('[data-wall-note-input]').forEach((input) => {
      const wallId = input.getAttribute('data-wall-note-input');
      input.addEventListener('input', (e) => {
        const sk = getSketch();
        const walls = (sk.walls || []).map((w) =>
          w.id === wallId ? { ...w, note: e.target.value } : w
        );
        store.updateFieldBookSketch({ walls });
      });
    });

    container.querySelectorAll('[data-select-wall]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const wallId = btn.getAttribute('data-select-wall');
        selectedWallId = wallId;
        draw();
        container.querySelector(`[data-wall-dim-input="${wallId}"]`)?.focus();
      });
    });

    container.querySelectorAll('[data-del-wall]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const wallId = btn.getAttribute('data-del-wall');
        const sk = getSketch();
        const walls = (sk.walls || []).filter((w) => w.id !== wallId);
        // Prune orphaned vertices not referenced by any wall
        const usedVerts = new Set();
        walls.forEach((w) => {
          usedVerts.add(w.a);
          usedVerts.add(w.b);
        });
        const vertices = (sk.vertices || []).filter((v) => usedVerts.has(v.id) || v.id === chainVertexId);
        if (selectedWallId === wallId) selectedWallId = null;
        commitSketch({ vertices, walls }, true);
        draw();
      });
    });

    // Markers edit/delete
    container.querySelectorAll('[data-marker-label]').forEach((input) => {
      const mid = input.getAttribute('data-marker-label');
      input.addEventListener('input', (e) => {
        const sk = getSketch();
        const markers = (sk.markers || []).map((m) =>
          m.id === mid ? { ...m, label: e.target.value } : m
        );
        store.updateFieldBookSketch({ markers });
        scheduleSvgUpdate(false, true);
      });
    });

    container.querySelectorAll('[data-del-marker]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mid = btn.getAttribute('data-del-marker');
        const sk = getSketch();
        const markers = (sk.markers || []).filter((m) => m.id !== mid);
        if (selectedMarkerId === mid) selectedMarkerId = null;
        commitSketch({ markers }, true);
        draw();
      });
    });

    // --- SVG Canvas Pointer Interactions ---
    if (!svg) return;

    svg.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (chainVertexId) {
        chainVertexId = null;
        chainStartId = null;
        hoverSnap = null;
        draw();
      }
    });

    svg.addEventListener('pointerenter', () => {
      cachedSvgRect = svg.getBoundingClientRect();
    });

    svg.addEventListener('pointermove', (e) => {
      const sk = getSketch();
      const rect = cachedSvgRect || svg.getBoundingClientRect();
      cachedSvgRect = rect;
      const raw = rect.width && rect.height
        ? {
            x: Math.max(12, Math.min(CANVAS_W - 12, ((e.clientX - rect.left) / rect.width) * CANVAS_W)),
            y: Math.max(12, Math.min(CANVAS_H - 12, ((e.clientY - rect.top) / rect.height) * CANVAS_H))
          }
        : getSvgCoords(svg, e.clientX, e.clientY);

      if (dragState) {
        const snap = snapPoint(raw.x, raw.y, {
          gridSpacing: sk.gridSpacing || 20,
          snapToGrid: sk.snapToGrid,
          vertices: [],
          snapRadius: 0
        });
        if (Math.hypot(raw.x - dragState.startX, raw.y - dragState.startY) > 3) {
          dragState.moved = true;
        }
        if (dragState.type === 'vertex') {
          const vertices = (sk.vertices || []).map((v) =>
            v.id === dragState.id ? { ...v, x: snap.x, y: snap.y } : v
          );
          dragDraftSketch = { ...sk, vertices };
          scheduleSvgUpdate(true, true);
        } else if (dragState.type === 'marker') {
          const markers = (sk.markers || []).map((m) =>
            m.id === dragState.id ? { ...m, x: snap.x, y: snap.y } : m
          );
          dragDraftSketch = { ...sk, markers };
          scheduleSvgUpdate(false, true);
        }
        return;
      }

      if (activeTool === 'draw' || activeTool.startsWith('marker-')) {
        const vMap = new Map((sk.vertices || []).map((v) => [v.id, v]));
        const orthoFrom = activeTool === 'draw' && chainVertexId ? vMap.get(chainVertexId) : null;
        hoverSnap = snapPoint(raw.x, raw.y, {
          gridSpacing: sk.gridSpacing || 20,
          snapToGrid: sk.snapToGrid,
          vertices: activeTool === 'draw' ? (sk.vertices || []) : [],
          snapRadius: 15,
          orthoFrom,
          orthoMode: activeTool === 'draw' && (sk.orthoMode || shiftHeld),
          preferredVertexId: chainStartId
        });
        scheduleSvgUpdate(false, false);
      }
    });

    svg.addEventListener('pointerleave', () => {
      cachedSvgRect = null;
      if (!dragState && hoverSnap) {
        hoverSnap = null;
        updateSvgOnly(false);
      }
    });

    svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const sk = getSketch();
      const raw = getSvgCoords(svg, e.clientX, e.clientY);

      if (activeTool.startsWith('marker-')) {
        const type = activeTool.replace('marker-', '');
        const snap = snapPoint(raw.x, raw.y, {
          gridSpacing: sk.gridSpacing || 20,
          snapToGrid: sk.snapToGrid,
          vertices: [],
          snapRadius: 0
        });
        const prefix = type === 'benchmark' ? 'BM' : type === 'turning' ? 'TP' : 'CP';
        const count = (sk.markers || []).filter((m) => m.type === type).length + 1;
        const marker = {
          id: makeId('m'),
          type,
          x: snap.x,
          y: snap.y,
          label: `${prefix}${count}`
        };
        selectedMarkerId = marker.id;
        commitSketch({ markers: [...(sk.markers || []), marker] }, true);
        toast(`Placed ${prefix}${count} marker`);
        draw();
        return;
      }

      if (activeTool === 'select') {
        // Check clicking directly on a wall's dimension pill first
        const dimEl = e.target?.closest?.('[data-wall-dim]');
        if (dimEl) {
          const wallId = dimEl.getAttribute('data-wall-dim');
          selectedWallId = wallId;
          selectedMarkerId = null;
          draw();
          container.querySelector(`[data-wall-dim-input="${wallId}"]`)?.focus();
          return;
        }
        // Check vertex hit first
        const hitVertex = (sk.vertices || []).find((v) => Math.hypot(raw.x - v.x, raw.y - v.y) <= 13);
        if (hitVertex) {
          pushUndo(sk);
          dragState = { type: 'vertex', id: hitVertex.id, startX: raw.x, startY: raw.y, moved: false };
          try {
            svg.setPointerCapture?.(e.pointerId);
          } catch {
            // Ignore pointer capture errors
          }
          return;
        }
        // Check marker hit
        const hitMarker = (sk.markers || []).find((m) => Math.hypot(raw.x - m.x, raw.y - m.y) <= 14);
        if (hitMarker) {
          pushUndo(sk);
          selectedMarkerId = hitMarker.id;
          dragState = { type: 'marker', id: hitMarker.id, startX: raw.x, startY: raw.y, moved: false };
          try {
            svg.setPointerCapture?.(e.pointerId);
          } catch {
            // Ignore pointer capture errors
          }
          updateSvgOnly(true);
          return;
        }
        // Check wall hit
        const vMap = new Map((sk.vertices || []).map((v) => [v.id, v]));
        let bestWall = null;
        let bestDist = 12;
        for (const w of sk.walls || []) {
          const va = vMap.get(w.a);
          const vb = vMap.get(w.b);
          if (!va || !vb) continue;
          const d = distanceToSegment(raw.x, raw.y, va.x, va.y, vb.x, vb.y);
          if (d < bestDist) {
            bestDist = d;
            bestWall = w;
          }
        }
        if (bestWall) {
          selectedWallId = bestWall.id;
          selectedMarkerId = null;
          draw();
          container.querySelector(`[data-wall-dim-input="${bestWall.id}"]`)?.focus();
        } else {
          selectedWallId = null;
          selectedMarkerId = null;
          draw();
        }
        return;
      }

      // Draw Wall tool
      const vMap = new Map((sk.vertices || []).map((v) => [v.id, v]));
      const orthoFrom = chainVertexId ? vMap.get(chainVertexId) : null;
      const snap = snapPoint(raw.x, raw.y, {
        gridSpacing: sk.gridSpacing || 20,
        snapToGrid: sk.snapToGrid,
        vertices: sk.vertices || [],
        snapRadius: 15,
        orthoFrom,
        orthoMode: sk.orthoMode || shiftHeld,
        preferredVertexId: chainStartId
      });

      let targetVertexId = snap.snappedVertexId;
      let nextVertices = [...(sk.vertices || [])];
      let nextWalls = [...(sk.walls || [])];

      if (!targetVertexId) {
        const newV = { id: makeId('v'), x: snap.x, y: snap.y };
        nextVertices.push(newV);
        targetVertexId = newV.id;
      }

      if (!chainVertexId) {
        // Start a new chain
        chainVertexId = targetVertexId;
        chainStartId = targetVertexId;
        commitSketch({ vertices: nextVertices, walls: nextWalls }, !snap.snappedVertexId);
        draw();
        return;
      }

      // Clicking the same active vertex ends the chain
      if (targetVertexId === chainVertexId) {
        chainVertexId = null;
        chainStartId = null;
        hoverSnap = null;
        draw();
        return;
      }

      // Create wall if it doesn't already exist
      const existingWall = findWallBetween(nextWalls, chainVertexId, targetVertexId);
      let newWallId = existingWall?.id || null;
      if (!existingWall) {
        const newWall = {
          id: makeId('w'),
          a: chainVertexId,
          b: targetVertexId,
          dimension: '',
          label: '',
          note: ''
        };
        nextWalls.push(newWall);
        newWallId = newWall.id;
      }

      const closedLoop = targetVertexId === chainStartId && nextWalls.length >= 3;
      commitSketch({ vertices: nextVertices, walls: nextWalls }, true);
      selectedWallId = newWallId;

      if (closedLoop) {
        chainVertexId = null;
        chainStartId = null;
        hoverSnap = null;
        toast('Building closed! Enter dimensions for each wall.');
      } else {
        chainVertexId = targetVertexId;
      }
      draw();
    });

    const finishDrag = (commit) => {
      if (!dragState) return;
      const draft = dragDraftSketch;
      const dragType = dragState.type;
      const didMove = dragState.moved;
      dragDraftSketch = null;
      dragState = null;
      if (!didMove || !commit) {
        history.pop();
      } else if (draft) {
        store.updateFieldBookSketch({
          ...(dragType === 'vertex' ? { vertices: draft.vertices } : { markers: draft.markers })
        });
      }
      draw();
    };
    svg.addEventListener('pointerup', () => finishDrag(true));
    svg.addEventListener('pointercancel', () => finishDrag(false));
    svg.addEventListener('lostpointercapture', () => {
      if (dragState) finishDrag(true);
    });

    svg.addEventListener('dblclick', (e) => {
      if (activeTool === 'draw' && chainVertexId) {
        e.preventDefault();
        chainVertexId = null;
        chainStartId = null;
        hoverSnap = null;
        draw();
      }
    });
  }

  function handleKeyDown(e) {
    if (destroyed) return;
    if (e.key === 'Shift') {
      shiftHeld = true;
      updateSvgOnly(false);
      return;
    }
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.key === 'Escape' || e.key === 'Enter') {
      if (chainVertexId) {
        chainVertexId = null;
        chainStartId = null;
        hoverSnap = null;
        draw();
      }
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) {
        container.querySelector('#sk-redo')?.click();
      } else {
        container.querySelector('#sk-undo')?.click();
      }
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedWallId) {
      e.preventDefault();
      container.querySelector(`[data-del-wall="${selectedWallId}"]`)?.click();
    }
  }

  function handleKeyUp(e) {
    if (destroyed) return;
    if (e.key === 'Shift') {
      shiftHeld = false;
      updateSvgOnly(false);
    }
  }

  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);

  draw();

  return () => {
    destroyed = true;
    if (svgRafId !== null) {
      cancelAnimationFrame(svgRafId);
      svgRafId = null;
    }
    dragDraftSketch = null;
    dragState = null;
    cachedSvgRect = null;
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('keyup', handleKeyUp);
  };
}
