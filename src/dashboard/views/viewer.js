import {
  computeAzimuthDeg,
  computeDistance2D,
  computeDistance3D,
  escapeHtml,
  formatBearing,
  formatNumber
} from '../geo.js';

const LAYER_COLORS = {
  Control: '#DC2626',
  Boundary: '#4E3BC9',
  Road: '#374151',
  Utility: '#0D9488',
  Topo: '#D97706'
};

export function renderViewer(container, { store, focusPointNumber = null, navigate }) {
  const layers = {
    grid: true,
    linework: true,
    points: true,
    labels: true
  };

  let measureMode = false;
  let measurePts = []; // [ptNumber1, ptNumber2]
  let selectedPtNum = focusPointNumber !== null ? Number(focusPointNumber) : null;

  // Camera state: screenX = width/2 + (easting - centerE) * scale
  let centerE = 5100;
  let centerN = 5100;
  let scale = 2.0; // pixels per survey unit (ft)
  let canvasWidth = 600;
  let canvasHeight = 420;
  let hasFitted = false;

  container.innerHTML = `
    <div class="viewer-layout">
      <div class="viewer-toolbar panel">
        <div class="viewer-tools-group">
          <button type="button" class="btn btn-sm btn-secondary" id="vw-zoom-in" title="Zoom in">＋</button>
          <button type="button" class="btn btn-sm btn-secondary" id="vw-zoom-out" title="Zoom out">－</button>
          <button type="button" class="btn btn-sm btn-secondary" id="vw-fit">Fit</button>
          <button type="button" class="btn btn-sm ${measureMode ? 'btn-primary' : 'btn-secondary'}" id="vw-measure">📏 Measure</button>
        </div>
        <div class="viewer-layers">
          <label class="toggle-chip"><input type="checkbox" data-layer="grid" checked /> Grid</label>
          <label class="toggle-chip"><input type="checkbox" data-layer="linework" checked /> Linework</label>
          <label class="toggle-chip"><input type="checkbox" data-layer="points" checked /> Points</label>
          <label class="toggle-chip"><input type="checkbox" data-layer="labels" checked /> Labels</label>
        </div>
      </div>

      <div class="viewer-stage panel" id="vw-stage">
        <canvas id="vw-canvas" class="viewer-canvas"></canvas>
        <div class="viewer-hud" id="vw-hud">
          <span>Drag to pan • Scroll to zoom • Tap point to inspect</span>
        </div>
        <div class="viewer-north" aria-hidden="true">N ▲</div>
      </div>

      <div class="viewer-inspector panel" id="vw-inspector"></div>
    </div>
  `;

  const stage = container.querySelector('#vw-stage');
  const canvas = container.querySelector('#vw-canvas');
  const ctx = canvas.getContext('2d');
  const inspector = container.querySelector('#vw-inspector');
  const hud = container.querySelector('#vw-hud');

  function getProject() {
    return store.getActiveProject();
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

  function fitToExtents() {
    const project = getProject();
    const pts = project?.points || [];
    if (pts.length === 0) {
      centerE = 5000;
      centerN = 5000;
      scale = 2;
      render();
      return;
    }

    let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
    for (const p of pts) {
      minE = Math.min(minE, Number(p.easting));
      maxE = Math.max(maxE, Number(p.easting));
      minN = Math.min(minN, Number(p.northing));
      maxN = Math.max(maxN, Number(p.northing));
    }

    centerE = (minE + maxE) / 2;
    centerN = (minN + maxN) / 2;
    const spanE = Math.max(maxE - minE, 20);
    const spanN = Math.max(maxN - minN, 20);
    const padX = Math.max(canvasWidth * 0.16, 48);
    const padY = Math.max(canvasHeight * 0.16, 48);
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

  function drawInspector() {
    const project = getProject();
    const pts = project?.points || [];

    if (measureMode) {
      if (measurePts.length === 2) {
        const p1 = pts.find((p) => Number(p.number) === measurePts[0]);
        const p2 = pts.find((p) => Number(p.number) === measurePts[1]);
        if (p1 && p2) {
          const hd = computeDistance2D(p1, p2);
          const sd = computeDistance3D(p1, p2);
          const dz = Number(p2.elevation || 0) - Number(p1.elevation || 0);
          const brg = formatBearing(computeAzimuthDeg(p1, p2));
          inspector.innerHTML = `
            <div class="inspector-grid">
              <div><span class="ins-label">INVERSE</span><strong>Pt ${escapeHtml(p1.number)} → Pt ${escapeHtml(p2.number)}</strong></div>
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
      }
      inspector.innerHTML = `
        <div class="inspector-empty">
          <strong>Measure Tool Active:</strong> Tap ${measurePts.length === 0 ? 'first' : 'second'} point on the plot${measurePts.length === 1 ? ` (From Pt ${escapeHtml(measurePts[0])})` : ''}.
        </div>
      `;
      return;
    }

    const pt = pts.find((p) => Number(p.number) === Number(selectedPtNum));
    if (!pt) {
      inspector.innerHTML = `
        <div class="inspector-empty">
          <span><strong>${escapeHtml(project?.name || 'Survey Plot')}</strong> — ${pts.length} points, ${(project?.linework || []).length} linework strings. Tap any point to inspect coordinates.</span>
          <button type="button" class="btn btn-sm btn-secondary" id="vw-open-lp">Edit Points</button>
        </div>
      `;
      inspector.querySelector('#vw-open-lp')?.addEventListener('click', () => navigate('linework-points'));
      return;
    }

    inspector.innerHTML = `
      <div class="inspector-grid">
        <div><span class="ins-label">POINT #</span><strong>Pt ${escapeHtml(pt.number)}</strong></div>
        <div><span class="ins-label">NORTHING</span><strong class="mono">${formatNumber(pt.northing, 3)}</strong></div>
        <div><span class="ins-label">EASTING</span><strong class="mono">${formatNumber(pt.easting, 3)}</strong></div>
        <div><span class="ins-label">ELEVATION</span><strong class="mono">${formatNumber(pt.elevation || 0, 3)}</strong></div>
        <div><span class="ins-label">DESCRIPTION</span><strong>${escapeHtml(pt.code)}</strong></div>
        <div><span class="ins-label">LAYER</span><span class="chip">${escapeHtml(pt.layer)}</span></div>
      </div>
    `;
  }

  function render() {
    const project = getProject();
    const pts = project?.points || [];
    const lws = project?.linework || [];
    const byNum = new Map(pts.map((p) => [Number(p.number), p]));

    ctx.clearRect(0, 0, canvasWidth, canvasHeight);
    ctx.fillStyle = '#FAF9FE';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    // Coordinate grid
    if (layers.grid) {
      const topLeft = screenToWorld(0, 0);
      const botRight = screenToWorld(canvasWidth, canvasHeight);
      const step = niceStep(80 / scale);

      ctx.strokeStyle = '#E5E2F3';
      ctx.lineWidth = 1;
      ctx.fillStyle = '#736E8A';
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';

      const startE = Math.floor(topLeft.e / step) * step;
      for (let e = startE; e <= botRight.e; e += step) {
        const sx = worldToScreen(e, centerN).x;
        ctx.beginPath();
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, canvasHeight);
        ctx.stroke();
        if (sx > 30 && sx < canvasWidth - 30) {
          ctx.fillText(`E ${Math.round(e)}`, sx + 3, canvasHeight - 8);
        }
      }

      const startN = Math.floor(botRight.n / step) * step;
      for (let n = startN; n <= topLeft.n; n += step) {
        const sy = worldToScreen(centerE, n).y;
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(canvasWidth, sy);
        ctx.stroke();
        if (sy > 16 && sy < canvasHeight - 20) {
          ctx.fillText(`N ${Math.round(n)}`, 6, sy - 3);
        }
      }
    }

    // Linework
    if (layers.linework) {
      for (const lw of lws) {
        const resolved = (lw.pointNumbers || []).map((num) => byNum.get(Number(num))).filter(Boolean);
        if (resolved.length < 2) continue;
        const color = LAYER_COLORS[lw.layer] || '#4E3BC9';

        ctx.save();
        ctx.beginPath();
        resolved.forEach((p, i) => {
          const sp = worldToScreen(p.easting, p.northing);
          if (i === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        });
        if (lw.closed && resolved.length >= 3) {
          ctx.closePath();
          ctx.fillStyle = `${color}1C`;
          ctx.fill();
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.6;
        if (lw.layer === 'Utility') {
          ctx.setLineDash([7, 5]);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    // Measure rubber line
    if (measurePts.length === 2) {
      const p1 = byNum.get(measurePts[0]);
      const p2 = byNum.get(measurePts[1]);
      if (p1 && p2) {
        const s1 = worldToScreen(p1.easting, p1.northing);
        const s2 = worldToScreen(p2.easting, p2.northing);
        ctx.save();
        ctx.strokeStyle = '#FF6B24';
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 4]);
        ctx.beginPath();
        ctx.moveTo(s1.x, s1.y);
        ctx.lineTo(s2.x, s2.y);
        ctx.stroke();

        const mx = (s1.x + s2.x) / 2;
        const my = (s1.y + s2.y) / 2;
        const label = `${formatNumber(computeDistance2D(p1, p2), 2)} ft`;
        ctx.font = '800 11px system-ui, sans-serif';
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = '#181615';
        ctx.fillRect(mx - tw / 2 - 6, my - 11, tw + 12, 20);
        ctx.fillStyle = '#FFF8EB';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, mx, my - 1);
        ctx.restore();
      }
    }

    // Points & labels
    if (layers.points) {
      for (const p of pts) {
        const sp = worldToScreen(p.easting, p.northing);
        const color = LAYER_COLORS[p.layer] || '#4E3BC9';
        const isSelected = Number(p.number) === Number(selectedPtNum);
        const isMeasured = measurePts.includes(Number(p.number));

        if (isSelected || isMeasured) {
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 12, 0, Math.PI * 2);
          ctx.fillStyle = isMeasured ? 'rgba(255,107,36,0.22)' : 'rgba(78,59,201,0.22)';
          ctx.fill();
          ctx.strokeStyle = isMeasured ? '#FF6B24' : '#4E3BC9';
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        ctx.fillStyle = color;
        ctx.strokeStyle = '#181615';
        ctx.lineWidth = 1.5;

        if (p.layer === 'Control') {
          ctx.beginPath();
          ctx.moveTo(sp.x, sp.y - 7);
          ctx.lineTo(sp.x - 6.5, sp.y + 5);
          ctx.lineTo(sp.x + 6.5, sp.y + 5);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (p.layer === 'Boundary') {
          ctx.fillRect(sp.x - 4.8, sp.y - 4.8, 9.6, 9.6);
          ctx.strokeRect(sp.x - 4.8, sp.y - 4.8, 9.6, 9.6);
        } else {
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 4.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        if (layers.labels) {
          ctx.font = '800 11px system-ui, -apple-system, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillStyle = '#181615';
          ctx.fillText(String(p.number), sp.x + 8, sp.y - 3);
          ctx.font = '600 9.5px system-ui, -apple-system, sans-serif';
          ctx.fillStyle = '#534E6A';
          ctx.fillText((p.code || '').slice(0, 14), sp.x + 8, sp.y + 9);
        }
      }
    }

    drawInspector();
  }

  function resizeCanvas() {
    const rect = stage.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = window.devicePixelRatio || 1;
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
      render();
    }
  }

  function findNearestPoint(sx, sy, maxRadius = 22) {
    const project = getProject();
    let best = null;
    let bestDist = maxRadius;
    for (const p of project?.points || []) {
      const sp = worldToScreen(p.easting, p.northing);
      const d = Math.hypot(sp.x - sx, sp.y - sy);
      if (d <= bestDist) {
        bestDist = d;
        best = p;
      }
    }
    return best;
  }

  // Pointer Events (smooth mouse + touch drag vs tap)
  let dragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let startCenterE = 0;
  let startCenterN = 0;
  let pointerMoved = 0;

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    dragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    startCenterE = centerE;
    startCenterN = centerN;
    pointerMoved = 0;
  });

  canvas.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const w = screenToWorld(sx, sy);
    hud.textContent = `N ${w.n.toFixed(2)}  •  E ${w.e.toFixed(2)}  •  Zoom ${scale.toFixed(1)} px/ft`;

    if (!dragging) return;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    pointerMoved = Math.max(pointerMoved, Math.hypot(dx, dy));
    centerE = startCenterE - dx / scale;
    centerN = startCenterN + dy / scale;
    render();
  });

  canvas.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    if (pointerMoved < 6) {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const hit = findNearestPoint(sx, sy);
      if (hit) {
        if (measureMode) {
          const num = Number(hit.number);
          if (measurePts.length >= 2) {
            measurePts = [num];
          } else if (!measurePts.includes(num)) {
            measurePts = [...measurePts, num];
          }
        } else {
          selectedPtNum = Number(hit.number);
        }
      } else if (!measureMode) {
        selectedPtNum = null;
      }
      render();
    }
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const before = screenToWorld(sx, sy);
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    scale = Math.min(Math.max(scale * factor, 0.2), 40);
    centerE = before.e - (sx - canvasWidth / 2) / scale;
    centerN = before.n + (sy - canvasHeight / 2) / scale;
    render();
  }, { passive: false });

  // Controls
  container.querySelector('#vw-zoom-in')?.addEventListener('click', () => {
    scale = Math.min(scale * 1.3, 40);
    render();
  });
  container.querySelector('#vw-zoom-out')?.addEventListener('click', () => {
    scale = Math.max(scale / 1.3, 0.2);
    render();
  });
  container.querySelector('#vw-fit')?.addEventListener('click', fitToExtents);

  const measureBtn = container.querySelector('#vw-measure');
  measureBtn?.addEventListener('click', () => {
    measureMode = !measureMode;
    measurePts = [];
    measureBtn.classList.toggle('btn-primary', measureMode);
    measureBtn.classList.toggle('btn-secondary', !measureMode);
    render();
  });

  container.querySelectorAll('[data-layer]').forEach((cb) => {
    cb.addEventListener('change', (e) => {
      layers[e.target.getAttribute('data-layer')] = e.target.checked;
      render();
    });
  });

  // Safe sizing after tab switch
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resizeCanvas()) : null;
  if (ro) ro.observe(stage);
  requestAnimationFrame(() => resizeCanvas());

  return () => {
    if (ro) ro.disconnect();
  };
}
