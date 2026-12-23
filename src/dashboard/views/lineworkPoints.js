import {
  computePolygonArea,
  computePolylineLength,
  escapeHtml,
  formatNumber
} from '../geo.js';
import {
  POINT_LAYERS,
  getPointLayerColor,
  isPointLayerVisible
} from '../store.js';
import {
  CODE_GROUP_MODES,
  LINEWORK_ORDER_MODES,
  buildLineworkSpecsFromCodes,
  extractPointCodeKey,
  filterPointsByCodes,
  groupPointsByCode,
  serializePointsByCodeCsv
} from '../codeLinework.js';
import {
  FEATURE_CATEGORIES,
  REASONER_PRESETS,
  normalizeLearnedCodeKey,
  parseCodeCombo,
  reasonAutoLinework
} from '../lineworkReasoner.js';
import {
  CIVIL_AI_QUICK_PROMPTS,
  buildLineworkAIContext,
  formatContextPacketMarkdown,
  requestCivilLineworkAI
} from '../civilLineworkAI.js';

function downloadTextFile(filename, content, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sanitizeFileSlug(str) {
  return String(str || 'points')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'points';
}

export function renderLineworkPoints(container, { store, initialSubTab = 'points', initialIsolateCodes = null, openViewer, toast }) {
  let subTab =
    initialSubTab === 'linework'
      ? 'linework'
      : initialSubTab === 'by-code'
        ? 'by-code'
        : initialSubTab === 'smart'
          ? 'smart'
          : 'points';

  // Points tab state
  let search = '';
  let ptViewMode = 'by-code'; // 'by-layer' | 'by-code' | 'table'
  let codeGroupMode = 'string'; // 'string' | 'base' | 'exact'
  let isolatedCodes = new Set(Array.isArray(initialIsolateCodes) ? initialIsolateCodes : []); // empty = show all
  let collapsedGroups = new Set();
  let collapsedLayerCards = new Set();
  let addingPointLayer = false;
  let ptFormOpen = false;
  let editingPtNum = null;

  // Preview window zoom/pan camera states
  const cbPreviewCam = { zoom: 1, panE: 0, panN: 0 };
  const smPreviewCam = { zoom: 1, panE: 0, panN: 0 };
  const TABLE_ROW_CAP = 120;
  const GROUP_ROW_CAP = 80;
  let tableRowLimit = TABLE_ROW_CAP;
  let searchDebounceTimer = null;
  let destroyed = false;
  let lastSmartCacheSig = '';
  let lastSmartCacheResult = null;

  // Smart Auto-Connect Reasoner state
  let smartPrompt = '';
  let smartSplitParallel = true;
  let smartSplitGaps = true;
  let smartGapSensitivity = 'balanced';
  let smartAutoClose = true;
  let smartUncrossPolygons = true;
  let smartShowCenterlines = true;
  let smartCreateCenterlines = false;
  let smartForceCodes = new Set();
  let smartExcludeCodes = new Set();
  let smartDisabledProposalIds = new Set();
  let smartNameOverrides = {};
  let smartLayerOverrides = {};
  let smartClosedOverrides = {};
  let smartHoverProposalId = null;
  let smartOnlyIsolated = Array.isArray(initialIsolateCodes) && initialIsolateCodes.length > 0;

  // Smart Connect unfamiliar-code review & learning state
  let smartReviewOpen = false;
  let smartReviewCode = null; // baseCode currently being reviewed/taught
  let smartReviewSkippedCodes = new Set(); // skipped during current session only
  let smartReviewDraft = null; // { code, categoryId, label, layer, closed, splitParallel, examples, isEditingExisting }
  let smartLearnedPanelOpen = false;
  let smartHighlightCode = null; // baseCode highlighted on the preview canvas

  // Smart Connect Civil Engineering / Land Surveying AI state
  let smartAIOpen = true;
  let smartAISettingsOpen = false;
  let smartAIForceOffline = false;
  let smartAIInput = '';
  let smartAIBusy = false;
  let smartAIMessages = []; // { id, role: 'user'|'ai', text, result?, appliedIds: Set }
  let smartAIMsgSeq = 1;

  const REVIEW_CATEGORY_ORDER = [
    'road',
    'sidewalk',
    'crosswalk',
    'building',
    'boundary',
    'fence',
    'utility',
    'drainage',
    'point-only',
    'generic'
  ];

  function createReviewDraftForUnfamiliar(unk) {
    const catId = unk.guessedCategoryId || 'generic';
    const cat = FEATURE_CATEGORIES[catId] || FEATURE_CATEGORIES.generic;
    return {
      code: unk.baseCode,
      categoryId: cat.id,
      label: '',
      layer: unk.layerHint && POINT_LAYERS.includes(unk.layerHint) ? unk.layerHint : cat.layer,
      closed: null,
      splitParallel: null,
      examples: [...(unk.sampleDescriptions || [])],
      isEditingExisting: false
    };
  }

  function createReviewDraftForLearned(entry) {
    const cat = FEATURE_CATEGORIES[entry.categoryId] || FEATURE_CATEGORIES.generic;
    return {
      code: entry.code,
      categoryId: cat.id,
      label: entry.label || '',
      layer: entry.layer || cat.layer,
      closed: entry.closed === true ? true : entry.closed === false ? false : null,
      splitParallel: entry.splitParallel === true ? true : entry.splitParallel === false ? false : null,
      examples: [...(entry.examples || [])],
      isEditingExisting: true
    };
  }

  function createBlankReviewDraft() {
    return {
      code: '',
      categoryId: 'road',
      label: '',
      layer: FEATURE_CATEGORIES.road.layer,
      closed: null,
      splitParallel: null,
      examples: [],
      isEditingExisting: false,
      isManualNew: true
    };
  }

  // Connect-by-Code builder state
  let builderSelectedCodes = new Set();
  let builderConnectMode = 'separate'; // 'separate' | 'combined'
  let builderOrderMode = 'point-number'; // 'point-number' | 'point-number-desc' | 'nearest-neighbor' | 'manual'
  let builderClosedAll = false;
  let builderClosedByCode = {};
  let builderNameByCode = {};
  let builderLayerByCode = {};
  let builderCombinedName = '';
  let builderCombinedLayer = '';
  let builderExcludedPts = new Set();
  let builderManualSeqByCode = {}; // { [codeKey]: number[] }
  let builderManualCombinedSeq = [];
  let builderExpandedPts = new Set(); // codes whose individual point picker is expanded
  let builderDimOthers = true;
  let builderLastProjectId = null;

  // Linework manual form state
  let lwFormOpen = false;
  let editingLwId = null;
  let lwDraftPoints = [];
  let lwPickerCodeFilter = ''; // '' = all

  function resetSmartSelections() {
    smartDisabledProposalIds = new Set();
    smartNameOverrides = {};
    smartLayerOverrides = {};
    smartClosedOverrides = {};
    smartHoverProposalId = null;
  }

  function syncProjectState(project) {
    if (!project) return;
    if (builderLastProjectId !== project.id) {
      builderLastProjectId = project.id;
      isolatedCodes = new Set();
      collapsedGroups = new Set();
      collapsedLayerCards = new Set();
      addingPointLayer = false;
      cbPreviewCam.zoom = 1;
      cbPreviewCam.panE = 0;
      cbPreviewCam.panN = 0;
      smPreviewCam.zoom = 1;
      smPreviewCam.panE = 0;
      smPreviewCam.panN = 0;
      builderSelectedCodes = new Set();
      builderClosedByCode = {};
      builderNameByCode = {};
      builderLayerByCode = {};
      builderCombinedName = '';
      builderCombinedLayer = '';
      builderExcludedPts = new Set();
      builderManualSeqByCode = {};
      builderManualCombinedSeq = [];
      builderExpandedPts = new Set();
      lwPickerCodeFilter = '';
      smartForceCodes = new Set();
      smartExcludeCodes = new Set();
      smartOnlyIsolated = false;
      smartReviewOpen = false;
      smartReviewCode = null;
      smartReviewSkippedCodes = new Set();
      smartReviewDraft = null;
      smartHighlightCode = null;
      smartAIMessages = [];
      smartAIInput = '';
      smartAIBusy = false;
      resetSmartSelections();
    }
  }

  function pruneStaleCodeSelections(groups) {
    const validKeys = new Set(groups.map((g) => g.key));
    for (const k of Array.from(isolatedCodes)) {
      if (!validKeys.has(k)) isolatedCodes.delete(k);
    }
    for (const k of Array.from(builderSelectedCodes)) {
      if (!validKeys.has(k)) builderSelectedCodes.delete(k);
    }
    if (lwPickerCodeFilter && !validKeys.has(lwPickerCodeFilter)) {
      lwPickerCodeFilter = '';
    }
  }

  function openConnectForCodes(codes) {
    builderSelectedCodes = new Set(codes);
    builderExcludedPts = new Set();
    builderManualSeqByCode = {};
    builderManualCombinedSeq = [];
    if (codes.length === 1) {
      builderExpandedPts = new Set(codes);
    }
    subTab = 'by-code';
    draw();
  }

  function bindPreviewCanvasNavigation(canvas, cam, redrawFn, onPointTap = null) {
    if (!canvas) return;
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let startPanE = 0;
    let startPanN = 0;
    let moved = 0;
    let rafId = null;
    let cachedRect = null;
    const pointers = new Map();
    let pinch = null;

    const scheduleRedraw = () => {
      if (destroyed || rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (destroyed || !canvas.isConnected) return;
        redrawFn();
      });
    };

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const metrics = canvas._viewMetrics;
      const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
      const nextZoom = Math.min(Math.max(cam.zoom * factor, 0.25), 25);
      if (metrics && metrics.scale > 0) {
        const rect = cachedRect || canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const worldE = metrics.midE + (sx - metrics.width / 2) / metrics.scale;
        const worldN = metrics.midN - (sy - metrics.height / 2) / metrics.scale;
        const nextScale = metrics.baseScale * nextZoom;
        cam.zoom = nextZoom;
        cam.panE = worldE - (sx - metrics.width / 2) / nextScale - metrics.baseMidE;
        cam.panN = worldN + (sy - metrics.height / 2) / nextScale - metrics.baseMidN;
      } else {
        cam.zoom = nextZoom;
      }
      scheduleRedraw();
    }, { passive: false });

    canvas.addEventListener('pointerdown', (e) => {
      try {
        canvas.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore unsupported/synthetic pointer capture errors
      }
      cachedRect = canvas.getBoundingClientRect();
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [a, b] = Array.from(pointers.values());
        const metrics = canvas._viewMetrics;
        const midX = (a.x + b.x) / 2 - cachedRect.left;
        const midY = (a.y + b.y) / 2 - cachedRect.top;
        pinch = {
          startDist: Math.max(12, Math.hypot(b.x - a.x, b.y - a.y)),
          startZoom: cam.zoom,
          worldE: metrics && metrics.scale > 0 ? metrics.midE + (midX - metrics.width / 2) / metrics.scale : 0,
          worldN: metrics && metrics.scale > 0 ? metrics.midN - (midY - metrics.height / 2) / metrics.scale : 0
        };
        dragging = false;
        moved = 999;
        return;
      }
      if (pointers.size > 2) return;
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      startPanE = cam.panE;
      startPanN = cam.panN;
      moved = 0;
    });

    canvas.addEventListener('pointermove', (e) => {
      if (pointers.has(e.pointerId)) {
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (pointers.size >= 2 && pinch) {
        const [a, b] = Array.from(pointers.values());
        const rect = cachedRect || canvas.getBoundingClientRect();
        const metrics = canvas._viewMetrics;
        const dist = Math.max(12, Math.hypot(b.x - a.x, b.y - a.y));
        const nextZoom = Math.min(Math.max(pinch.startZoom * (dist / pinch.startDist), 0.25), 25);
        cam.zoom = nextZoom;
        if (metrics && metrics.baseScale > 0) {
          const midX = (a.x + b.x) / 2 - rect.left;
          const midY = (a.y + b.y) / 2 - rect.top;
          const nextScale = metrics.baseScale * nextZoom;
          cam.panE = pinch.worldE - (midX - metrics.width / 2) / nextScale - metrics.baseMidE;
          cam.panN = pinch.worldN + (midY - metrics.height / 2) / nextScale - metrics.baseMidN;
        }
        scheduleRedraw();
        return;
      }
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      moved = Math.max(moved, Math.hypot(dx, dy));
      const metrics = canvas._viewMetrics;
      if (metrics && metrics.scale > 0 && moved >= 3) {
        cam.panE = startPanE - dx / metrics.scale;
        cam.panN = startPanN + dy / metrics.scale;
        scheduleRedraw();
      }
    });

    const endPointer = (e) => {
      const wasPinching = Boolean(pinch);
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (wasPinching) {
        dragging = false;
        cachedRect = null;
        return;
      }
      if (!dragging) return;
      dragging = false;
      if (e.type === 'pointerup' && moved < 6 && typeof onPointTap === 'function') {
        const rect = cachedRect || canvas.getBoundingClientRect();
        onPointTap(e.clientX - rect.left, e.clientY - rect.top);
      }
      cachedRect = null;
    };
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('lostpointercapture', endPointer);
  }

  function renderPreviewCanvas(canvas, project, groups, specs) {
    if (!canvas) return;
    if (!canvas._cachedSize) {
      const rect = canvas.getBoundingClientRect();
      canvas._cachedSize = {
        width: Math.max(260, Math.round(rect.width || 380)),
        height: Math.max(220, Math.round(rect.height || 260))
      };
    }
    const { width, height } = canvas._cachedSize;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#FAF9FE';
    ctx.fillRect(0, 0, width, height);

    const layerVisMap = new Map();
    for (const l of project?.pointLayers || []) {
      if (l && l.name) layerVisMap.set(l.name, l.visible !== false);
    }
    const allPts = layerVisMap.size === 0
      ? (project?.points || [])
      : (project?.points || []).filter((p) => {
          const clean = String(p.layer || 'Topo').trim() || 'Topo';
          return layerVisMap.has(clean) ? layerVisMap.get(clean) : true;
        });
    const selectedGroups = groups.filter((g) => builderSelectedCodes.has(g.key));
    const selectedPts = selectedGroups.flatMap((g) => g.points);
    const boundsPts = selectedPts.length > 0 ? selectedPts : allPts;

    if (boundsPts.length === 0) {
      ctx.fillStyle = '#65607A';
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        (project?.points || []).length > 0 ? 'All point layers are hidden' : 'No survey points to preview',
        width / 2,
        height / 2
      );
      canvas._hitPoints = [];
      canvas._viewMetrics = null;
      return;
    }

    let minE = Infinity;
    let maxE = -Infinity;
    let minN = Infinity;
    let maxN = -Infinity;
    for (const p of boundsPts) {
      minE = Math.min(minE, Number(p.easting));
      maxE = Math.max(maxE, Number(p.easting));
      minN = Math.min(minN, Number(p.northing));
      maxN = Math.max(maxN, Number(p.northing));
    }

    const spanE = Math.max(maxE - minE, 10);
    const spanN = Math.max(maxN - minN, 10);
    const pad = 34;
    const baseScale = Math.min((width - pad * 2) / spanE, (height - pad * 2) / spanN);
    const scale = baseScale * cbPreviewCam.zoom;
    const baseMidE = (minE + maxE) / 2;
    const baseMidN = (minN + maxN) / 2;
    const midE = baseMidE + cbPreviewCam.panE;
    const midN = baseMidN + cbPreviewCam.panN;
    canvas._viewMetrics = { width, height, scale, baseScale, midE, midN, baseMidE, baseMidN };

    const toScreen = (e, n) => ({
      x: width / 2 + (Number(e) - midE) * scale,
      y: height / 2 - (Number(n) - midN) * scale
    });

    // Subtle background grid
    ctx.strokeStyle = '#ECE9F6';
    ctx.lineWidth = 1;
    const gridSteps = 5;
    for (let i = 1; i < gridSteps; i++) {
      const gx = (width / gridSteps) * i;
      const gy = (height / gridSteps) * i;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
      ctx.stroke();
    }

    // Dimmed non-selected points (optional context)
    if (builderDimOthers && builderSelectedCodes.size > 0) {
      for (const p of allPts) {
        const key = extractPointCodeKey(p.code, codeGroupMode);
        if (builderSelectedCodes.has(key)) continue;
        const sp = toScreen(p.easting, p.northing);
        if (sp.x < -10 || sp.x > width + 10 || sp.y < -10 || sp.y > height + 10) continue;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 3, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(130, 125, 155, 0.28)';
        ctx.fill();
      }
    }

    // Preview linework strings
    for (const spec of specs) {
      const pts = spec.points || [];
      if (pts.length < 2) continue;
      ctx.save();
      ctx.beginPath();
      pts.forEach((p, i) => {
        const sp = toScreen(p.easting, p.northing);
        if (i === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      });
      if (spec.closed && pts.length >= 3) {
        ctx.closePath();
        ctx.fillStyle = `${spec.color}20`;
        ctx.fill();
      }
      ctx.strokeStyle = spec.color || '#4E3BC9';
      ctx.lineWidth = 2.6;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();

      // Direction arrows on midpoints of each segment
      const segCount = spec.closed ? pts.length : pts.length - 1;
      ctx.fillStyle = spec.color || '#4E3BC9';
      for (let i = 0; i < segCount; i++) {
        const a = toScreen(pts[i].easting, pts[i].northing);
        const b = toScreen(pts[(i + 1) % pts.length].easting, pts[(i + 1) % pts.length].northing);
        const segLen = Math.hypot(b.x - a.x, b.y - a.y);
        if (segLen < 22) continue;
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        ctx.beginPath();
        ctx.moveTo(mx + Math.cos(ang) * 5, my + Math.sin(ang) * 5);
        ctx.lineTo(mx + Math.cos(ang + 2.45) * 4.5, my + Math.sin(ang + 2.45) * 4.5);
        ctx.lineTo(mx + Math.cos(ang - 2.45) * 4.5, my + Math.sin(ang - 2.45) * 4.5);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // Build sequence index lookup for connected points
    const seqLookup = new Map();
    for (const spec of specs) {
      spec.pointNumbers.forEach((num, idx) => {
        seqLookup.set(num, idx + 1);
      });
    }

    // Draw selected/isolated points (or all points when nothing selected yet)
    const activeDrawGroups = selectedGroups.length > 0 ? selectedGroups : groups;
    const hitPoints = [];
    const totalDrawPts = activeDrawGroups.reduce((sum, g) => sum + g.points.length, 0);
    const drawCbLabels = totalDrawPts <= 250;

    if (drawCbLabels) {
      ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
    }

    for (const g of activeDrawGroups) {
      for (const p of g.points) {
        const sp = toScreen(p.easting, p.northing);
        const ptNum = Number(p.number);
        const isExcluded = builderExcludedPts.has(ptNum);
        const seqIdx = seqLookup.get(ptNum);

        hitPoints.push({ x: sp.x, y: sp.y, number: ptNum, codeKey: g.key });

        if (sp.x < -12 || sp.x > width + 12 || sp.y < -12 || sp.y > height + 12) continue;

        ctx.beginPath();
        ctx.arc(sp.x, sp.y, isExcluded ? 3.5 : 5, 0, Math.PI * 2);
        ctx.fillStyle = isExcluded ? '#FFFFFF' : g.color;
        ctx.fill();
        ctx.lineWidth = isExcluded ? 1.5 : 1.6;
        ctx.strokeStyle = isExcluded ? '#94A3B8' : '#181615';
        ctx.stroke();

        // Point number label (capped for smooth 60fps pan/zoom on large sites)
        if (drawCbLabels || seqIdx) {
          if (!drawCbLabels) {
            ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
          }
          ctx.fillStyle = isExcluded ? '#94A3B8' : '#181615';
          const badge = seqIdx ? ` (#${seqIdx})` : '';
          ctx.fillText(`${ptNum}${badge}`, sp.x + 7, sp.y - 4);
        }
      }
    }

    canvas._hitPoints = hitPoints;
  }

  function renderSmartPreviewCanvas(canvas, project, reasoning) {
    if (!canvas) return;
    if (!canvas._cachedSize) {
      const rect = canvas.getBoundingClientRect();
      canvas._cachedSize = {
        width: Math.max(260, Math.round(rect.width || 420)),
        height: Math.max(280, Math.round(rect.height || 340))
      };
    }
    const { width, height } = canvas._cachedSize;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#FAF9FE';
    ctx.fillRect(0, 0, width, height);

    const layerVisMap = new Map();
    for (const l of project?.pointLayers || []) {
      if (l && l.name) layerVisMap.set(l.name, l.visible !== false);
    }
    const allPts = layerVisMap.size === 0
      ? (project?.points || [])
      : (project?.points || []).filter((p) => {
          const clean = String(p.layer || 'Topo').trim() || 'Topo';
          return layerVisMap.has(clean) ? layerVisMap.get(clean) : true;
        });
    const activeProposals = reasoning.proposals.filter((p) => !smartDisabledProposalIds.has(p.id));
    const highlightTargetCode = smartHighlightCode || (smartReviewOpen && smartReviewDraft?.code ? smartReviewDraft.code : null);
    const highlightPts = highlightTargetCode
      ? allPts.filter((p) => {
          const target = String(highlightTargetCode).toUpperCase();
          return parseCodeCombo(p.code).some((tok) => normalizeLearnedCodeKey(tok) === target);
        })
      : [];
    const focusPts = activeProposals.length > 0
      ? [...activeProposals.flatMap((p) => p.points), ...highlightPts]
      : allPts;

    if (focusPts.length === 0) {
      ctx.fillStyle = '#65607A';
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        (project?.points || []).length > 0 ? 'All point layers are hidden' : 'No survey points to analyze',
        width / 2,
        height / 2
      );
      canvas._viewMetrics = null;
      return;
    }

    let minE = Infinity;
    let maxE = -Infinity;
    let minN = Infinity;
    let maxN = -Infinity;
    for (const p of focusPts) {
      minE = Math.min(minE, Number(p.easting));
      maxE = Math.max(maxE, Number(p.easting));
      minN = Math.min(minN, Number(p.northing));
      maxN = Math.max(maxN, Number(p.northing));
    }

    const spanE = Math.max(maxE - minE, 10);
    const spanN = Math.max(maxN - minN, 10);
    const pad = 38;
    const baseScale = Math.min((width - pad * 2) / spanE, (height - pad * 2) / spanN);
    const scale = baseScale * smPreviewCam.zoom;
    const baseMidE = (minE + maxE) / 2;
    const baseMidN = (minN + maxN) / 2;
    const midE = baseMidE + smPreviewCam.panE;
    const midN = baseMidN + smPreviewCam.panN;
    canvas._viewMetrics = { width, height, scale, baseScale, midE, midN, baseMidE, baseMidN };

    const toScreen = (e, n) => ({
      x: width / 2 + (Number(e) - midE) * scale,
      y: height / 2 - (Number(n) - midN) * scale
    });

    // Grid
    ctx.strokeStyle = '#ECE9F6';
    ctx.lineWidth = 1;
    for (let i = 1; i < 6; i++) {
      const gx = (width / 6) * i;
      const gy = (height / 6) * i;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
      ctx.stroke();
    }

    const connectedNums = new Set(activeProposals.flatMap((p) => p.pointNumbers));

    // Dimmed skipped/unconnected points (label-capped for smooth 60fps pan/zoom)
    const drawDimLabels = allPts.length <= 220;
    if (drawDimLabels) {
      ctx.font = '600 9px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
    }
    for (const p of allPts) {
      if (connectedNums.has(Number(p.number))) continue;
      const sp = toScreen(p.easting, p.northing);
      if (sp.x < -12 || sp.x > width + 12 || sp.y < -12 || sp.y > height + 12) continue;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(100, 116, 139, 0.35)';
      ctx.fill();
      if (drawDimLabels) {
        ctx.fillStyle = 'rgba(100, 116, 139, 0.65)';
        ctx.fillText(String(p.number), sp.x + 5, sp.y - 2);
      }
    }

    // Draw proposed linework
    for (const prop of reasoning.proposals) {
      const enabled = !smartDisabledProposalIds.has(prop.id);
      const isHover = smartHoverProposalId === prop.id;
      const closed = smartClosedOverrides[prop.id] !== undefined ? Boolean(smartClosedOverrides[prop.id]) : prop.closed;
      const pts = prop.points || [];
      if (pts.length < 2) continue;

      ctx.save();
      ctx.globalAlpha = enabled ? (smartHoverProposalId && !isHover ? 0.32 : 1) : 0.18;
      ctx.beginPath();
      pts.forEach((p, i) => {
        const sp = toScreen(p.easting, p.northing);
        if (i === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      });
      if (closed && pts.length >= 3) {
        ctx.closePath();
        ctx.fillStyle = `${prop.color}24`;
        ctx.fill();
      }
      ctx.strokeStyle = isHover ? '#FF6B24' : prop.color;
      ctx.lineWidth = isHover ? 4.2 : prop.categoryId === 'road' ? 3.2 : 2.6;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      if (!enabled) ctx.setLineDash([5, 5]);
      else if (prop.categoryId === 'utility') ctx.setLineDash([7, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Direction arrows
      if (enabled) {
        const segCount = closed ? pts.length : pts.length - 1;
        ctx.fillStyle = isHover ? '#FF6B24' : prop.color;
        for (let i = 0; i < segCount; i++) {
          const a = toScreen(pts[i].easting, pts[i].northing);
          const b = toScreen(pts[(i + 1) % pts.length].easting, pts[(i + 1) % pts.length].northing);
          if (Math.hypot(b.x - a.x, b.y - a.y) < 28) continue;
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          const ang = Math.atan2(b.y - a.y, b.x - a.x);
          ctx.beginPath();
          ctx.moveTo(mx + Math.cos(ang) * 4.8, my + Math.sin(ang) * 4.8);
          ctx.lineTo(mx + Math.cos(ang + 2.45) * 4.2, my + Math.sin(ang + 2.45) * 4.2);
          ctx.lineTo(mx + Math.cos(ang - 2.45) * 4.2, my + Math.sin(ang - 2.45) * 4.2);
          ctx.closePath();
          ctx.fill();
        }
      }

      // Vertices
      for (const p of pts) {
        const sp = toScreen(p.easting, p.northing);
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, isHover ? 4.8 : 3.8, 0, Math.PI * 2);
        ctx.fillStyle = isHover ? '#FF6B24' : prop.color;
        ctx.fill();
        ctx.strokeStyle = '#181615';
        ctx.lineWidth = 1.1;
        ctx.stroke();

        if (isHover || pts.length <= 8) {
          ctx.font = '700 9.5px ui-monospace, monospace';
          ctx.fillStyle = '#181615';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(p.number), sp.x + 6, sp.y - 3);
        }
      }
      ctx.restore();
    }

    // Dashed synthesized corridor centerlines + width badges
    if (smartShowCenterlines) {
      for (const ins of reasoning.insights) {
        if (ins.type !== 'corridor' || !ins.centerlinePoints || ins.centerlinePoints.length < 2) continue;
        const anyDisabled = (ins.sourceIds || []).some((sid) => smartDisabledProposalIds.has(sid));
        if (anyDisabled) continue;

        ctx.save();
        ctx.strokeStyle = ins.categoryId === 'sidewalk' ? '#0F766E' : '#C2410C';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ins.centerlinePoints.forEach((cp, idx) => {
          const sp = toScreen(cp.easting, cp.northing);
          if (idx === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        });
        ctx.stroke();
        ctx.setLineDash([]);

        const midIdx = Math.floor(ins.centerlinePoints.length / 2);
        const midPt = ins.centerlinePoints[midIdx];
        const mp = toScreen(midPt.easting, midPt.northing);
        const badgeText = `${ins.suggestedCode} • ${ins.widthFt.toFixed(1)} ft`;
        ctx.font = '800 10px system-ui, sans-serif';
        const tw = ctx.measureText(badgeText).width;
        ctx.fillStyle = '#181615';
        ctx.fillRect(mp.x - tw / 2 - 6, mp.y - 9, tw + 12, 18);
        ctx.fillStyle = '#FFF8EB';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, mp.x, mp.y);
        ctx.restore();
      }
    }

    // Mark combo junction vertices (e.g., EA+EC) with a crisp diamond marker
    const drawnJunctionPts = new Set();
    for (const prop of activeProposals) {
      if (!prop.junctionPoints?.length) continue;
      for (const junc of prop.junctionPoints) {
        if (drawnJunctionPts.has(junc.pointNumber)) continue;
        const pt = (prop.points || []).find((p) => Number(p.number) === junc.pointNumber);
        if (!pt) continue;
        drawnJunctionPts.add(junc.pointNumber);
        const sp = toScreen(pt.easting, pt.northing);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(sp.x, sp.y - 7.5);
        ctx.lineTo(sp.x + 7.5, sp.y);
        ctx.lineTo(sp.x, sp.y + 7.5);
        ctx.lineTo(sp.x - 7.5, sp.y);
        ctx.closePath();
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = '#7C3AED';
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.font = '800 9.5px ui-monospace, monospace';
        ctx.fillStyle = '#5B21B6';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(junc.rawCode, sp.x + 9, sp.y - 7);
        ctx.restore();
      }
    }

    // Highlight points belonging to the code currently under review
    if (highlightPts.length > 0) {
      ctx.save();
      if (highlightPts.length >= 2) {
        const sortedHl = [...highlightPts].sort((a, b) => Number(a.number) - Number(b.number));
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        sortedHl.forEach((p, idx) => {
          const sp = toScreen(p.easting, p.northing);
          if (idx === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        });
        ctx.stroke();
        ctx.setLineDash([]);
      }
      for (const p of highlightPts) {
        const sp = toScreen(p.easting, p.northing);
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 11, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
        ctx.fill();
        ctx.strokeStyle = '#D97706';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#F59E0B';
        ctx.fill();
        ctx.strokeStyle = '#181615';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.font = '800 10px ui-monospace, monospace';
        ctx.fillStyle = '#92400E';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(`Pt ${p.number}`, sp.x + 13, sp.y - 1);
      }
      ctx.restore();
    }
  }

  function draw() {
    if (destroyed) return;
    const project = store.getActiveProject();
    if (!project) {
      container.innerHTML = `<div class="empty-state">Select a project first.</div>`;
      return;
    }

    syncProjectState(project);

    const pts = project.points || [];
    const lws = project.linework || [];
    const pointLayers = store.getPointLayers();
    const availLayers = store.getAvailablePointLayerNames();
    const layerOptionsCache = new Map();
    const getLayerOptionsHtml = (selectedLayer) => {
      const key = selectedLayer || 'Topo';
      let html = layerOptionsCache.get(key);
      if (html === undefined) {
        html = availLayers
          .map((l) => `<option value="${escapeHtml(l)}" ${key === l ? 'selected' : ''}>${escapeHtml(l)}</option>`)
          .join('');
        layerOptionsCache.set(key, html);
      }
      return html;
    };
    const layerVisMap = new Map();
    for (let i = 0; i < pointLayers.length; i++) {
      layerVisMap.set(pointLayers[i].name, pointLayers[i].visible);
    }
    const visiblePts = layerVisMap.size === 0
      ? pts
      : pts.filter((p) => {
          const clean = String(p.layer || 'Topo').trim() || 'Topo';
          return layerVisMap.has(clean) ? layerVisMap.get(clean) : true;
        });
    const hiddenLayerCount = pointLayers.filter((l) => !l.visible).length;
    const visibleLayerCount = pointLayers.length - hiddenLayerCount;
    const byNum = new Map();
    for (let i = 0; i < pts.length; i++) {
      byNum.set(Number(pts[i].number), pts[i]);
    }
    const codeGroups = groupPointsByCode(visiblePts, codeGroupMode);
    pruneStaleCodeSelections(codeGroups);

    // Points tab filtering: visible point layers + search + isolated codes
    const q = search.trim().toLowerCase();
    const isolatedList = Array.from(isolatedCodes);
    const codeFilteredPts = filterPointsByCodes(visiblePts, isolatedList, codeGroupMode);
    const filteredPts = !q
      ? codeFilteredPts
      : codeFilteredPts.filter((p) =>
          String(p.number).includes(q) ||
          (p.code || '').toLowerCase().includes(q) ||
          (p.layer || '').toLowerCase().includes(q)
        );

    const filteredGroups = codeGroups
      .filter((g) => isolatedCodes.size === 0 || isolatedCodes.has(g.key))
      .map((g) => {
        if (!q) return g;
        const matchingPts = g.points.filter(
          (p) =>
            String(p.number).includes(q) ||
            (p.code || '').toLowerCase().includes(q) ||
            (p.layer || '').toLowerCase().includes(q) ||
            g.key.toLowerCase().includes(q)
        );
        return { ...g, points: matchingPts, count: matchingPts.length };
      })
      .filter((g) => g.points.length > 0);

    // Single-pass Layer-grouped cards (avoids O(layers * points) scanning)
    const ptsByLayerMap = new Map();
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const lname = String(p.layer || 'Topo').trim() || 'Topo';
      let bucket = ptsByLayerMap.get(lname);
      if (!bucket) {
        bucket = [];
        ptsByLayerMap.set(lname, bucket);
      }
      bucket.push(p);
    }
    const layerGroups = pointLayers
      .map((l) => {
        const layerPts = ptsByLayerMap.get(l.name) || [];
        const matchingPts = !q
          ? layerPts
          : layerPts.filter(
              (p) =>
                String(p.number).includes(q) ||
                (p.code || '').toLowerCase().includes(q) ||
                l.name.toLowerCase().includes(q)
            );
        let minPt = Infinity;
        let maxPt = -Infinity;
        for (let i = 0; i < matchingPts.length; i++) {
          const n = Number(matchingPts[i].number);
          if (Number.isFinite(n)) {
            if (n < minPt) minPt = n;
            if (n > maxPt) maxPt = n;
          }
        }
        return {
          ...l,
          points: matchingPts,
          totalCount: layerPts.length,
          minPt: Number.isFinite(minPt) ? minPt : null,
          maxPt: Number.isFinite(maxPt) ? maxPt : null
        };
      })
      .filter((lg) => !q || lg.points.length > 0 || lg.name.toLowerCase().includes(q));

    // Only compute Connect-by-Code specs when on the by-code tab
    const builderSelectedArray = Array.from(builderSelectedCodes);
    const builderResult = subTab === 'by-code'
      ? buildLineworkSpecsFromCodes(visiblePts, builderSelectedArray, {
          mode: codeGroupMode,
          connectMode: builderConnectMode,
          orderMode: builderOrderMode,
          closed: builderClosedAll,
          closedByCode: builderClosedByCode,
          nameByCode: builderNameByCode,
          layerByCode: builderLayerByCode,
          combinedName: builderCombinedName,
          combinedLayer: builderCombinedLayer,
          excludePointNumbers: builderExcludedPts,
          customSequenceByCode: builderManualSeqByCode,
          customCombinedSequence: builderManualCombinedSeq
        })
      : { specs: [], skipped: [] };

    // Memoized Smart Auto-Connect Reasoner (computed lazily for large sites when not on Smart tab)
    const learnedCodes = store.getLearnedCodes();
    const visibleLayerSig = pointLayers.map((l) => `${l.name}:${l.visible ? 1 : 0}`).join(',');
    const smartSig = [
      project.id,
      project.updatedAt || 0,
      visiblePts.length,
      visibleLayerSig,
      smartPrompt,
      smartSplitParallel ? 1 : 0,
      smartSplitGaps ? 1 : 0,
      smartGapSensitivity,
      smartAutoClose ? 1 : 0,
      smartUncrossPolygons ? 1 : 0,
      Array.from(smartForceCodes).sort().join(','),
      Array.from(smartExcludeCodes).sort().join(','),
      smartOnlyIsolated && isolatedCodes.size > 0 ? Array.from(isolatedCodes).sort().join(',') : '',
      learnedCodes.length
    ].join('|');

    let smartResult;
    let smartCountKnown = true;
    if (smartSig === lastSmartCacheSig && lastSmartCacheResult) {
      smartResult = lastSmartCacheResult;
    } else if (subTab === 'smart') {
      smartResult = reasonAutoLinework(visiblePts, {
        prompt: smartPrompt,
        splitParallel: smartSplitParallel,
        splitGaps: smartSplitGaps,
        gapSensitivity: smartGapSensitivity,
        autoClose: smartAutoClose,
        uncrossPolygons: smartUncrossPolygons,
        forceCodes: Array.from(smartForceCodes),
        excludeCodes: Array.from(smartExcludeCodes),
        isolateCodes: smartOnlyIsolated && isolatedCodes.size > 0 ? Array.from(isolatedCodes) : null,
        learnedCodes
      });
      lastSmartCacheSig = smartSig;
      lastSmartCacheResult = smartResult;
    } else {
      smartCountKnown = false;
      smartResult = { proposals: [], skipped: [], insights: [], unfamiliarCodes: [], summary: {} };
    }
    const smartActiveProposals = smartResult.proposals.filter((p) => !smartDisabledProposalIds.has(p.id));
    const smartCorridors = smartResult.insights.filter(
      (ins) =>
        ins.type === 'corridor' &&
        ins.centerlinePoints?.length >= 2 &&
        !(ins.sourceIds || []).some((sid) => smartDisabledProposalIds.has(sid))
    );
    const unfamiliarQueue = smartResult.unfamiliarCodes || [];
    const activeUnfamiliar = smartReviewOpen && !smartReviewDraft?.isEditingExisting && !smartReviewDraft?.isManualNew
      ? unfamiliarQueue.find((u) => u.baseCode === smartReviewCode) || unfamiliarQueue[0] || null
      : null;
    if (smartReviewOpen && !smartReviewDraft?.isEditingExisting && !smartReviewDraft?.isManualNew) {
      if (activeUnfamiliar) {
        if (!smartReviewDraft || smartReviewDraft.code !== activeUnfamiliar.baseCode) {
          smartReviewCode = activeUnfamiliar.baseCode;
          smartReviewDraft = createReviewDraftForUnfamiliar(activeUnfamiliar);
        }
      } else {
        smartReviewOpen = false;
        smartReviewCode = null;
        smartReviewDraft = null;
      }
    }

    const editPt = editingPtNum !== null ? pts.find((p) => Number(p.number) === Number(editingPtNum)) : null;
    const editLw = editingLwId ? lws.find((lw) => lw.id === editingLwId) : null;

    // Points visible in manual linework picker
    const lwPickerPts = lwPickerCodeFilter
      ? filterPointsByCodes(pts, [lwPickerCodeFilter], codeGroupMode)
      : pts;

    container.innerHTML = `
      <div class="module-toolbar">
        <div class="subtab-bar" role="tablist">
          <button type="button" class="subtab-btn ${subTab === 'points' ? 'active' : ''}" data-subtab="points">Points (${pts.length})</button>
          <button type="button" class="subtab-btn ${subTab === 'smart' ? 'active' : ''}" data-subtab="smart">✨ Smart Connect${smartCountKnown ? ` (${smartResult.proposals.length})` : ''}${unfamiliarQueue.length > 0 ? ` <span class="smart-tab-dot" title="${unfamiliarQueue.length} unfamiliar code${unfamiliarQueue.length === 1 ? '' : 's'} to review">${unfamiliarQueue.length}</span>` : ''}</button>
          <button type="button" class="subtab-btn ${subTab === 'by-code' ? 'active' : ''}" data-subtab="by-code">Connect by Code (${codeGroups.length})</button>
          <button type="button" class="subtab-btn ${subTab === 'linework' ? 'active' : ''}" data-subtab="linework">Linework (${lws.length})</button>
        </div>
        <div class="toolbar-right">
          ${subTab === 'points' ? `
            <input class="input search-input" id="lp-search" type="search" placeholder="Filter Pt#, code, layer…" value="${escapeHtml(search)}" />
            <div class="lp-segmented" role="group" aria-label="Points display mode">
              <button type="button" class="lp-seg-btn ${ptViewMode === 'by-layer' ? 'active' : ''}" data-pt-view="by-layer">By Layer</button>
              <button type="button" class="lp-seg-btn ${ptViewMode === 'by-code' ? 'active' : ''}" data-pt-view="by-code">By Code</button>
              <button type="button" class="lp-seg-btn ${ptViewMode === 'table' ? 'active' : ''}" data-pt-view="table">All Points</button>
            </div>
            <button type="button" class="btn btn-primary" id="lp-add-pt-btn">${ptFormOpen && editingPtNum === null ? 'Close' : '+ Add Point'}</button>
          ` : subTab === 'smart' ? `
            <button type="button" class="btn btn-sm ${smartAIOpen ? 'btn-primary' : 'btn-secondary'}" id="sm-toggle-ai">🤖 Civil / Survey AI</button>
            ${unfamiliarQueue.length > 0 ? `
              <button type="button" class="btn btn-sm smart-btn-review" id="sm-open-review">🧠 Review Unfamiliar (${unfamiliarQueue.length})</button>
            ` : ''}
            <button type="button" class="btn btn-sm ${smartLearnedPanelOpen ? 'btn-primary' : 'btn-secondary'}" id="sm-toggle-learned">📚 Learned (${learnedCodes.length})</button>
            ${isolatedCodes.size > 0 ? `
              <label class="toggle-chip">
                <input type="checkbox" id="sm-only-iso" ${smartOnlyIsolated ? 'checked' : ''} />
                <span>Isolated codes only (${isolatedCodes.size})</span>
              </label>
            ` : ''}
            <button type="button" class="btn btn-secondary btn-sm" id="sm-select-all">Select All</button>
            <button type="button" class="btn btn-secondary btn-sm" id="sm-clear-sel">Select None</button>
          ` : subTab === 'by-code' ? `
            <label class="inline-field">
              <span>Group by:</span>
              <select class="input input-sm" id="lp-code-mode">
                ${CODE_GROUP_MODES.map((m) => `<option value="${m.id}" ${codeGroupMode === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`).join('')}
              </select>
            </label>
            <button type="button" class="btn btn-secondary btn-sm" id="cb-select-all">Select Connectable</button>
            <button type="button" class="btn btn-secondary btn-sm" id="cb-clear-all" ${builderSelectedCodes.size === 0 ? 'disabled' : ''}>Clear</button>
          ` : `
            <button type="button" class="btn btn-secondary" id="lp-goto-smart">✨ Smart Connect</button>
            <button type="button" class="btn btn-secondary" id="lp-goto-by-code">🔗 Connect by Code</button>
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
                <input class="input" name="code" required value="${escapeHtml(editPt?.code || '')}" placeholder="e.g. EOP1, FNC1, IPF 5/8 REBAR" />
              </label>
              <label class="field">
                <span>Layer</span>
                <select class="input" name="layer">
                  ${availLayers.map((l) => `<option value="${escapeHtml(l)}" ${(editPt?.layer || 'Topo') === l ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}
                </select>
              </label>
            </div>
            <div class="form-actions">
              <button type="button" class="btn btn-secondary" id="lp-pt-cancel">Cancel</button>
              <button type="submit" class="btn btn-primary">${editPt ? 'Save Point' : 'Add Point'}</button>
            </div>
          </form>
        ` : ''}

        ${(pts.length > 0 || pointLayers.length > 0) ? `
          <div class="panel code-filter-bar pt-layer-bar">
            <div class="code-filter-head">
              <div class="code-filter-title-row">
                <span class="cad-bar-title">Point Layers (${visibleLayerCount}/${pointLayers.length} on)</span>
                ${hiddenLayerCount > 0 ? `<span class="chip">${visiblePts.length} / ${pts.length} pts shown</span>` : ''}
              </div>
              <div class="code-filter-actions">
                ${hiddenLayerCount > 0 ? `<button type="button" class="btn btn-sm btn-secondary" id="lp-layers-all-on">All On</button>` : ''}
                ${visibleLayerCount > 0 ? `<button type="button" class="btn btn-sm btn-secondary" id="lp-layers-all-off">All Off</button>` : ''}
                ${pts.length > 0 ? `<button type="button" class="btn btn-sm btn-secondary" id="lp-split-layers-by-code" title="Separate points into individual layers by their base feature code">Split by Code</button>` : ''}
                <button type="button" class="btn btn-sm btn-secondary" id="lp-add-layer-toggle">${addingPointLayer ? 'Cancel' : '+ New Layer'}</button>
              </div>
            </div>
            <div class="cad-layer-chips">
              ${pointLayers
                .map((l) => `
                  <button type="button" class="cad-layer-chip ${l.visible ? 'is-on' : 'is-off'}" data-lp-toggle-layer="${escapeHtml(l.name)}" title="Click to turn ${escapeHtml(l.name)} layer ${l.visible ? 'off' : 'on'}">
                    <i class="legend-dot" style="background:${escapeHtml(l.color)}"></i>
                    <span>${escapeHtml(l.name)} (${l.count})</span>
                  </button>
                `)
                .join('')}
            </div>
            ${addingPointLayer ? `
              <form class="pt-layer-inline-form" id="lp-add-layer-form">
                <input class="input input-sm" id="lp-new-layer-name" type="text" placeholder="Layer name (e.g. Trees, Curbs, Drainage)…" required />
                <input class="pt-layer-color-input" id="lp-new-layer-color" type="color" value="#2563EB" title="Layer color" aria-label="Layer color" />
                <button type="submit" class="btn btn-sm btn-primary">Create Layer</button>
              </form>
            ` : ''}
            ${hiddenLayerCount > 0 ? `
              <div class="code-iso-summary">
                <strong>${hiddenLayerCount}</strong> layer${hiddenLayerCount === 1 ? '' : 's'} turned off — showing <strong>${visiblePts.length}</strong> of ${pts.length} points in plots &amp; lists.
              </div>
            ` : ''}
          </div>
        ` : ''}

        ${pts.length > 0 ? `
          <div class="panel code-filter-bar">
            <div class="code-filter-head">
              <div class="code-filter-title-row">
                <span class="cad-bar-title">Separate & Isolate by Code (${codeGroups.length})</span>
                <select class="input input-sm" id="lp-pt-code-mode" aria-label="Code grouping mode">
                  ${CODE_GROUP_MODES.map((m) => `<option value="${m.id}" ${codeGroupMode === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`).join('')}
                </select>
              </div>
              <div class="code-filter-actions">
                ${isolatedCodes.size > 0 ? `
                  <button type="button" class="btn btn-sm btn-primary" id="lp-smart-isolated">✨ Smart Connect (${isolatedCodes.size})</button>
                  <button type="button" class="btn btn-sm btn-secondary" id="lp-connect-isolated">🔗 Connect Isolated</button>
                  <button type="button" class="btn btn-sm btn-secondary" id="lp-view-isolated">📐 Isolate in CAD</button>
                  <button type="button" class="btn btn-sm btn-secondary" id="lp-export-isolated">⬇ Export CSV</button>
                  <button type="button" class="btn btn-sm btn-secondary" id="lp-clear-isolate">Show All</button>
                ` : `
                  <button type="button" class="btn btn-sm btn-primary" id="lp-open-smart">✨ Smart Connect</button>
                  <button type="button" class="btn btn-sm btn-secondary" id="lp-open-builder">🔗 Build by Code</button>
                `}
              </div>
            </div>
            <div class="code-chip-strip">
              <button type="button" class="code-chip ${isolatedCodes.size === 0 ? 'is-active' : ''}" data-iso-all="1">
                <span>All Codes</span>
                <span class="code-chip-count">${visiblePts.length}</span>
              </button>
              ${codeGroups
                .map((g) => {
                  const isIso = isolatedCodes.has(g.key);
                  return `
                    <button type="button" class="code-chip ${isIso ? 'is-active' : ''}" data-iso-code="${escapeHtml(g.key)}" title="Click to isolate/toggle ${escapeHtml(g.key)} (${g.count} pts)">
                      <i class="code-dot" style="background:${escapeHtml(g.color)}"></i>
                      <span>${escapeHtml(g.key)}</span>
                      <span class="code-chip-count">${g.count}</span>
                    </button>
                  `;
                })
                .join('')}
            </div>
            ${isolatedCodes.size > 0 ? `
              <div class="code-iso-summary">
                Showing <strong>${filteredPts.length}</strong> of ${visiblePts.length} visible points in isolated code${isolatedCodes.size > 1 ? 's' : ''}:
                <strong>${isolatedList.map((c) => escapeHtml(c)).join(', ')}</strong>
              </div>
            ` : ''}
          </div>
        ` : ''}

        ${ptViewMode === 'by-layer' ? `
          ${layerGroups.length === 0 ? `
            <div class="empty-state">${pts.length === 0 ? 'No point layers yet. Click <strong>+ Add Point</strong> or <strong>+ New Layer</strong>.' : 'No matching layers.'}</div>
          ` : `
            <div class="code-groups-stack">
              ${layerGroups
                .map((lg) => {
                  const isCollapsed = collapsedLayerCards.has(lg.name);
                  const isSolo = lg.visible && visibleLayerCount === 1 && pointLayers.length > 1;
                  return `
                    <section class="panel code-group-card ${lg.visible ? '' : 'is-layer-off'}">
                      <div class="code-group-head">
                        <button type="button" class="code-group-toggle" data-toggle-layer-card="${escapeHtml(lg.name)}" aria-expanded="${!isCollapsed}">
                          <span class="code-caret">${isCollapsed ? '▸' : '▾'}</span>
                          <i class="code-dot code-dot-lg" style="background:${escapeHtml(lg.color)}"></i>
                          <strong class="code-group-name">${escapeHtml(lg.name)}</strong>
                          <span class="chip">${lg.points.length} pt${lg.points.length === 1 ? '' : 's'}</span>
                          <span class="chip ${lg.visible ? 'chip-layer-on' : 'chip-layer-off'}">${lg.visible ? 'ON' : 'OFF'}</span>
                          ${lg.minPt !== null ? `<span class="muted-small mono">Pt ${lg.minPt}${lg.maxPt !== lg.minPt ? `–${lg.maxPt}` : ''}</span>` : ''}
                        </button>
                        <div class="code-group-actions">
                          <button type="button" class="btn btn-sm ${lg.visible ? 'btn-primary' : 'btn-secondary'}" data-lp-toggle-layer="${escapeHtml(lg.name)}">${lg.visible ? 'Hide' : 'Show'}</button>
                          <button type="button" class="btn btn-sm ${isSolo ? 'btn-primary' : 'btn-secondary'}" data-lp-solo-layer="${escapeHtml(lg.name)}">${isSolo ? 'Solo ✓' : 'Solo'}</button>
                          <button type="button" class="btn btn-sm btn-secondary" data-lp-viewer-layer="${escapeHtml(lg.name)}">CAD</button>
                          ${lg.isCustom ? `<button type="button" class="btn btn-sm btn-danger" data-lp-del-layer="${escapeHtml(lg.name)}" title="Delete custom layer (points move to Topo)">Delete</button>` : ''}
                        </div>
                      </div>
                      ${!isCollapsed ? `
                        ${lg.points.length === 0 ? `
                          <div class="muted-small" style="padding:10px 14px;">No points on this layer yet. Use any point's Layer dropdown to assign points here.</div>
                        ` : `
                          <div class="table-wrap code-group-table-wrap">
                            <table class="data-table">
                              <thead>
                                <tr>
                                  <th>Pt#</th>
                                  <th>Northing</th>
                                  <th>Easting</th>
                                  <th>Elev</th>
                                  <th>Description</th>
                                  <th>Layer</th>
                                  <th>Actions</th>
                                </tr>
                              </thead>
                              <tbody>
                                ${lg.points
                                  .slice(0, GROUP_ROW_CAP)
                                  .map(
                                    (p) => `
                                  <tr>
                                    <td><strong>${escapeHtml(p.number)}</strong></td>
                                    <td class="mono">${formatNumber(p.northing, 3)}</td>
                                    <td class="mono">${formatNumber(p.easting, 3)}</td>
                                    <td class="mono">${formatNumber(p.elevation || 0, 3)}</td>
                                    <td>${escapeHtml(p.code)}</td>
                                    <td>
                                      <select class="input input-sm pt-layer-inline-select" data-pt-layer-move="${escapeHtml(p.number)}" aria-label="Layer for Pt ${escapeHtml(p.number)}">
                                        ${getLayerOptionsHtml(p.layer)}
                                      </select>
                                    </td>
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
                            ${lg.points.length > GROUP_ROW_CAP ? `<div class="muted-small" style="padding:8px 12px;">Showing first ${GROUP_ROW_CAP} of ${lg.points.length} points on this layer. Filter above or switch to All Points to see more.</div>` : ''}
                          </div>
                        `}
                      ` : ''}
                    </section>
                  `;
                })
                .join('')}
            </div>
          `}
        ` : ptViewMode === 'by-code' ? `
          ${filteredGroups.length === 0 ? `
            <div class="empty-state">${pts.length === 0 ? 'No survey points yet. Click <strong>+ Add Point</strong> or import a file.' : hiddenLayerCount > 0 ? 'No visible points match (some point layers are turned off).' : 'No matching point codes.'}</div>
          ` : `
            <div class="code-groups-stack">
              ${filteredGroups
                .map((g) => {
                  const isCollapsed = collapsedGroups.has(g.key);
                  const isIsoOnly = isolatedCodes.size === 1 && isolatedCodes.has(g.key);
                  return `
                    <section class="panel code-group-card">
                      <div class="code-group-head">
                        <button type="button" class="code-group-toggle" data-toggle-group="${escapeHtml(g.key)}" aria-expanded="${!isCollapsed}">
                          <span class="code-caret">${isCollapsed ? '▸' : '▾'}</span>
                          <i class="code-dot code-dot-lg" style="background:${escapeHtml(g.color)}"></i>
                          <strong class="code-group-name">${escapeHtml(g.key)}</strong>
                          <span class="chip">${g.count} pt${g.count === 1 ? '' : 's'}</span>
                          <span class="chip">${escapeHtml(g.layer)}</span>
                          ${g.minPt !== null ? `<span class="muted-small mono">Pt ${g.minPt}${g.maxPt !== g.minPt ? `–${g.maxPt}` : ''}</span>` : ''}
                        </button>
                        <div class="code-group-actions">
                          <select class="input input-sm pt-layer-move-group" data-move-code-layer="${escapeHtml(g.key)}" title="Move all ${escapeHtml(g.key)} points to a layer" aria-label="Move ${escapeHtml(g.key)} points to layer">
                            <option value="">Move to layer…</option>
                            ${availLayers.map((l) => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`).join('')}
                          </select>
                          <button type="button" class="btn btn-sm ${isIsoOnly ? 'btn-primary' : 'btn-secondary'}" data-solo-code="${escapeHtml(g.key)}">${isIsoOnly ? 'Isolated ✓' : 'Isolate'}</button>
                          <button type="button" class="btn btn-sm btn-secondary" data-connect-code="${escapeHtml(g.key)}" ${g.count < 2 ? 'title="Select with another code to connect"' : ''}>🔗 Connect</button>
                          <button type="button" class="btn btn-sm btn-secondary" data-viewer-code="${escapeHtml(g.key)}">CAD</button>
                          <button type="button" class="btn btn-sm btn-secondary" data-export-code="${escapeHtml(g.key)}">CSV</button>
                        </div>
                      </div>
                      ${!isCollapsed ? `
                        <div class="table-wrap code-group-table-wrap">
                          <table class="data-table">
                            <thead>
                              <tr>
                                <th>Pt#</th>
                                <th>Northing</th>
                                <th>Easting</th>
                                <th>Elev</th>
                                <th>Description</th>
                                <th>Layer</th>
                                <th>Actions</th>
                              </tr>
                            </thead>
                            <tbody>
                              ${g.points
                                .slice(0, GROUP_ROW_CAP)
                                .map(
                                  (p) => `
                                <tr>
                                  <td><strong>${escapeHtml(p.number)}</strong></td>
                                  <td class="mono">${formatNumber(p.northing, 3)}</td>
                                  <td class="mono">${formatNumber(p.easting, 3)}</td>
                                  <td class="mono">${formatNumber(p.elevation || 0, 3)}</td>
                                  <td>${escapeHtml(p.code)}</td>
                                  <td>
                                    <select class="input input-sm pt-layer-inline-select" data-pt-layer-move="${escapeHtml(p.number)}" aria-label="Layer for Pt ${escapeHtml(p.number)}">
                                      ${getLayerOptionsHtml(p.layer)}
                                    </select>
                                  </td>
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
                          ${g.points.length > GROUP_ROW_CAP ? `<div class="muted-small" style="padding:8px 12px;">Showing first ${GROUP_ROW_CAP} of ${g.points.length} points in ${escapeHtml(g.key)}. Filter above or switch to All Points to see more.</div>` : ''}
                        </div>
                      ` : ''}
                    </section>
                  `;
                })
                .join('')}
            </div>
          `}
        ` : `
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
                  ? `<tr><td colspan="7" class="table-empty">${hiddenLayerCount > 0 ? 'No visible points match (some point layers are turned off).' : 'No matching points.'}</td></tr>`
                  : filteredPts
                      .slice(0, tableRowLimit)
                      .map(
                        (p) => `
                    <tr>
                      <td><strong>${escapeHtml(p.number)}</strong></td>
                      <td class="mono">${formatNumber(p.northing, 3)}</td>
                      <td class="mono">${formatNumber(p.easting, 3)}</td>
                      <td class="mono">${formatNumber(p.elevation || 0, 3)}</td>
                      <td>${escapeHtml(p.code)}</td>
                      <td>
                        <select class="input input-sm pt-layer-inline-select" data-pt-layer-move="${escapeHtml(p.number)}" aria-label="Layer for Pt ${escapeHtml(p.number)}">
                          ${getLayerOptionsHtml(p.layer)}
                        </select>
                      </td>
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
            ${filteredPts.length > tableRowLimit ? `
              <div class="table-cap-bar">
                <span class="muted-small">Showing ${tableRowLimit} of ${filteredPts.length} points for smooth performance.</span>
                <div class="row-actions">
                  <button type="button" class="btn btn-sm btn-secondary" id="lp-show-more-rows">Show +${Math.min(TABLE_ROW_CAP, filteredPts.length - tableRowLimit)}</button>
                  <button type="button" class="btn btn-sm btn-secondary" id="lp-show-all-rows">Show All (${filteredPts.length})</button>
                </div>
              </div>
            ` : ''}
          </div>
        `}
      ` : subTab === 'smart' ? `
        ${pts.length === 0 ? `
          <div class="empty-state">Add or import survey points first. Smart Connect reasons over point codes and geometry to auto-build roads, sidewalks, buildings, fences, and utilities.</div>
        ` : `
          <div class="panel smart-goal-panel">
            <div class="smart-goal-row">
              <label class="field smart-prompt-field">
                <span>Reasoning Goal (optional plain English)</span>
                <input class="input" id="sm-prompt" type="text" value="${escapeHtml(smartPrompt)}" placeholder="e.g. connect roads and sidewalks, close buildings, skip fences, split gaps over 30 ft" />
              </label>
              <button type="button" class="btn btn-primary" id="sm-rerun">✨ Re-Analyze</button>
            </div>
            <div class="smart-preset-row">
              ${REASONER_PRESETS.map((pr) => `
                <button type="button" class="code-chip ${smartPrompt.trim().toLowerCase() === pr.prompt.toLowerCase() ? 'is-active' : ''}" data-sm-preset="${escapeHtml(pr.prompt)}">${escapeHtml(pr.label)}</button>
              `).join('')}
            </div>
            ${smartResult.intent.notes.length > 0 ? `
              <div class="smart-intent-notes">
                <strong>Applied reasoning instructions:</strong> ${smartResult.intent.notes.map((n) => escapeHtml(n)).join(' • ')}
              </div>
            ` : ''}
            <div class="smart-options-row">
              <label class="toggle-chip">
                <input type="checkbox" id="sm-split-parallel" ${smartSplitParallel ? 'checked' : ''} />
                <span>Split parallel road/sidewalk edges</span>
              </label>
              <label class="toggle-chip">
                <input type="checkbox" id="sm-split-gaps" ${smartSplitGaps ? 'checked' : ''} />
                <span>Split large gaps</span>
              </label>
              <label class="inline-field">
                <span>Gap sensitivity:</span>
                <select class="input input-sm" id="sm-gap-sens" ${!smartSplitGaps ? 'disabled' : ''}>
                  <option value="tight" ${smartGapSensitivity === 'tight' ? 'selected' : ''}>Tight (split more)</option>
                  <option value="balanced" ${smartGapSensitivity === 'balanced' ? 'selected' : ''}>Balanced</option>
                  <option value="loose" ${smartGapSensitivity === 'loose' ? 'selected' : ''}>Loose (bridge wider)</option>
                </select>
              </label>
              <label class="toggle-chip">
                <input type="checkbox" id="sm-auto-close" ${smartAutoClose ? 'checked' : ''} />
                <span>Auto-close buildings & boundary</span>
              </label>
              <label class="toggle-chip">
                <input type="checkbox" id="sm-uncross" ${smartUncrossPolygons ? 'checked' : ''} />
                <span>Uncross bowties (2-opt)</span>
              </label>
              <label class="toggle-chip">
                <input type="checkbox" id="sm-show-cl" ${smartShowCenterlines ? 'checked' : ''} />
                <span>Show corridor centerlines</span>
              </label>
            </div>
          </div>

          ${smartAIOpen ? (() => {
            const aiCfg = store.getDitfaConfig();
            const hasGateway = Boolean(String(aiCfg.gatewayUrl || '').trim()) && !smartAIForceOffline;
            const engineBadge = hasGateway
              ? `Connected: ${escapeHtml(aiCfg.model || 'OpenAI-Compatible Gateway')}`
              : 'Offline PE/PLS Engine';
            return `
            <section class="panel smart-ai-panel" aria-label="Civil Engineering and Land Surveying AI">
              <div class="smart-ai-head">
                <div class="smart-ai-title-wrap">
                  <span class="smart-ai-badge-icon">🤖</span>
                  <div>
                    <div class="smart-ai-title-row">
                      <strong>Civil Engineering &amp; Survey AI</strong>
                      <span class="smart-ai-status ${hasGateway ? 'is-online' : 'is-offline'}">${engineBadge}</span>
                    </div>
                    <p class="panel-sub">Audits road cross-sections, curb reveals, ADA sidewalks, MUTCD crosswalks, fences/gates &amp; unfamiliar codes — with one-click fixes.</p>
                  </div>
                </div>
                <div class="row-actions">
                  <button type="button" class="btn btn-sm btn-secondary" id="sm-ai-copy-ctx" title="Copy grounded engineering context packet JSON">Copy Packet</button>
                  <button type="button" class="btn btn-sm ${smartAISettingsOpen ? 'btn-primary' : 'btn-secondary'}" id="sm-ai-settings-btn">⚙ Engine</button>
                  ${smartAIMessages.length > 0 ? `<button type="button" class="btn btn-sm btn-secondary" id="sm-ai-clear">Clear</button>` : ''}
                  <button type="button" class="btn btn-sm btn-secondary" id="sm-ai-close">Hide</button>
                </div>
              </div>

              ${smartAISettingsOpen ? `
                <div class="smart-ai-settings">
                  <div class="form-grid">
                    <label class="field">
                      <span>Optional LLM Gateway URL (OpenAI / Ollama / LM Studio)</span>
                      <input class="input input-sm mono" id="sm-ai-gateway" type="url" placeholder="e.g. http://localhost:11434 or https://api.openai.com" value="${escapeHtml(aiCfg.gatewayUrl || '')}" />
                    </label>
                    <label class="field">
                      <span>Model Name</span>
                      <input class="input input-sm mono" id="sm-ai-model" type="text" placeholder="e.g. gpt-4o-mini, llama3.1" value="${escapeHtml(aiCfg.model || '')}" />
                    </label>
                    <label class="field">
                      <span>API Key (optional, stored locally only)</span>
                      <input class="input input-sm mono" id="sm-ai-key" type="password" placeholder="sk-..." value="${escapeHtml(aiCfg.apiKey || '')}" />
                    </label>
                  </div>
                  <div class="smart-ai-settings-foot">
                    <label class="toggle-chip">
                      <input type="checkbox" id="sm-ai-force-offline" ${smartAIForceOffline ? 'checked' : ''} />
                      <span>Use built-in Offline PE/PLS Engine only</span>
                    </label>
                    <div class="row-actions">
                      <button type="button" class="btn btn-sm btn-primary" id="sm-ai-save-cfg">Save Engine Settings</button>
                    </div>
                  </div>
                </div>
              ` : ''}

              <div class="smart-ai-chips">
                ${CIVIL_AI_QUICK_PROMPTS.map((qp) => `
                  <button type="button" class="code-chip" data-sm-ai-quick="${escapeHtml(qp.prompt)}" ${smartAIBusy ? 'disabled' : ''}>${escapeHtml(qp.label)}</button>
                `).join('')}
              </div>

              ${smartAIMessages.length > 0 ? `
                <div class="smart-ai-stream" id="sm-ai-stream" aria-live="polite">
                  ${smartAIMessages.map((msg) => {
                    if (msg.role === 'user') {
                      return `<div class="smart-ai-msg is-user"><span class="smart-ai-msg-role">You</span><div>${escapeHtml(msg.text)}</div></div>`;
                    }
                    const res = msg.result || {};
                    const findings = res.findings || [];
                    const actions = res.actions || [];
                    const appliedIds = msg.appliedIds || new Set();
                    const remainingCount = actions.filter((a) => !appliedIds.has(a.id)).length;
                    return `
                      <div class="smart-ai-msg is-ai">
                        <div class="smart-ai-msg-head">
                          <strong>${escapeHtml(res.engineLabel || 'PE/PLS AI')}</strong>
                          ${res.fallbackNotice ? `<span class="smart-ai-fallback">${escapeHtml(res.fallbackNotice)}</span>` : ''}
                        </div>
                        <div class="smart-ai-summary">${escapeHtml(res.summary || msg.text || '')}</div>
                        ${findings.length > 0 ? `
                          <ul class="smart-ai-findings">
                            ${findings.map((f) => `
                              <li class="sev-${escapeHtml(f.severity || 'info')}">
                                <strong>${escapeHtml(f.title)}:</strong> ${escapeHtml(f.detail)}
                              </li>
                            `).join('')}
                          </ul>
                        ` : ''}
                        ${actions.length > 0 ? `
                          <div class="smart-ai-actions-box">
                            <div class="smart-ai-actions-head">
                              <strong>Recommended Changes (${actions.length})</strong>
                              ${remainingCount > 1 ? `<button type="button" class="btn btn-sm btn-primary" data-sm-ai-apply-all="${escapeHtml(msg.id)}">Apply All (${remainingCount})</button>` : ''}
                            </div>
                            <div class="smart-ai-action-list">
                              ${actions.map((act) => {
                                const done = appliedIds.has(act.id);
                                return `
                                  <div class="smart-ai-action-row ${done ? 'is-done' : ''}">
                                    <div class="smart-ai-action-copy">
                                      <strong>${escapeHtml(act.label)}</strong>
                                      ${act.reason ? `<span class="muted-small"> — ${escapeHtml(act.reason)}</span>` : ''}
                                    </div>
                                    <button type="button" class="btn btn-sm ${done ? 'btn-secondary' : 'btn-primary'}" data-sm-ai-apply="${escapeHtml(msg.id)}|${escapeHtml(act.id)}" ${done ? 'disabled' : ''}>${done ? 'Applied ✓' : 'Apply'}</button>
                                  </div>
                                `;
                              }).join('')}
                            </div>
                          </div>
                        ` : ''}
                      </div>
                    `;
                  }).join('')}
                  ${smartAIBusy ? `<div class="smart-ai-msg is-ai smart-ai-thinking">Analyzing linework, slopes, curbs, crosswalks &amp; fencing…</div>` : ''}
                </div>
              ` : smartAIBusy ? `
                <div class="smart-ai-stream"><div class="smart-ai-msg is-ai smart-ai-thinking">Analyzing linework, slopes, curbs, crosswalks &amp; fencing…</div></div>
              ` : ''}

              <form class="smart-ai-composer" id="sm-ai-form">
                <input class="input" id="sm-ai-input" type="text" placeholder="Ask about your linework… (e.g. 'check curb reveal', 'explain Pt 12', 'audit all')" value="${escapeHtml(smartAIInput)}" ${smartAIBusy ? 'disabled' : ''} />
                <button type="submit" class="btn btn-primary" ${smartAIBusy ? 'disabled' : ''}>${smartAIBusy ? 'Thinking…' : 'Ask AI'}</button>
              </form>
            </section>
            `;
          })() : ''}

          ${unfamiliarQueue.length > 0 && !smartReviewOpen ? `
            <div class="panel smart-review-banner">
              <div class="smart-review-banner-copy">
                <span class="smart-review-icon">🧠</span>
                <div>
                  <strong>${unfamiliarQueue.length} unfamiliar code${unfamiliarQueue.length === 1 ? '' : 's'} detected</strong>
                  <span class="muted-small"> — Help Smart Connect learn what ${unfamiliarQueue.slice(0, 5).map((u) => `<code>${escapeHtml(u.baseCode)}</code>`).join(', ')}${unfamiliarQueue.length > 5 ? ` +${unfamiliarQueue.length - 5} more` : ''} mean${unfamiliarQueue.length === 1 ? 's' : ''}. It will store and remember them across projects.</span>
                </div>
              </div>
              <button type="button" class="btn btn-sm smart-btn-review" id="sm-start-review">Review &amp; Teach →</button>
            </div>
          ` : ''}

          ${smartReviewOpen && smartReviewDraft ? `
            <section class="panel smart-review-panel" aria-label="Review and teach survey code">
              <div class="smart-review-head">
                <div>
                  <h3>
                    ${smartReviewDraft.isEditingExisting
                      ? `Edit Learned Code: <code>${escapeHtml(smartReviewDraft.code)}</code>`
                      : smartReviewDraft.isManualNew
                        ? 'Teach Smart Connect a New Code'
                        : `Help Smart Connect Learn: <code>${escapeHtml(smartReviewDraft.code)}</code>`}
                  </h3>
                  <p class="panel-sub">
                    ${smartReviewDraft.isEditingExisting
                      ? 'Update what this code means — Smart Connect will apply it immediately across your project.'
                      : smartReviewDraft.isManualNew
                        ? 'Pre-teach a company or field-crew code so Smart Connect recognizes it automatically next time.'
                        : (() => {
                            const idx = unfamiliarQueue.findIndex((u) => u.baseCode === smartReviewDraft.code);
                            return `Unfamiliar code ${idx >= 0 ? idx + 1 : 1} of ${unfamiliarQueue.length} • Stored permanently once saved`;
                          })()}
                  </p>
                </div>
                <button type="button" class="btn btn-sm btn-secondary" id="sm-close-review">Close</button>
              </div>

              ${!smartReviewDraft.isEditingExisting && !smartReviewDraft.isManualNew && unfamiliarQueue.length > 1 ? `
                <div class="smart-review-queue">
                  ${unfamiliarQueue.map((u) => {
                    const isCur = u.baseCode === smartReviewDraft.code;
                    const isSkip = smartReviewSkippedCodes.has(u.baseCode);
                    return `
                      <button type="button" class="code-chip ${isCur ? 'is-active' : ''} ${isSkip ? 'is-muted' : ''}" data-sm-queue="${escapeHtml(u.baseCode)}">
                        <span>${escapeHtml(u.baseCode)}</span>
                        <span class="code-chip-count">${u.count}</span>
                      </button>
                    `;
                  }).join('')}
                </div>
              ` : ''}

              ${activeUnfamiliar ? `
                <div class="smart-review-context">
                  <div class="smart-review-meta">
                    <span class="chip">${activeUnfamiliar.count} pt${activeUnfamiliar.count === 1 ? '' : 's'}</span>
                    ${activeUnfamiliar.layerHint ? `<span class="chip">Layer: ${escapeHtml(activeUnfamiliar.layerHint)}</span>` : ''}
                    ${activeUnfamiliar.stringKeys.length > 0 ? `<span class="chip mono">${activeUnfamiliar.stringKeys.slice(0, 4).map((k) => escapeHtml(k)).join(', ')}${activeUnfamiliar.stringKeys.length > 4 ? '…' : ''}</span>` : ''}
                    ${activeUnfamiliar.sampleDescriptions.length > 0 ? `<span class="muted-small">Samples: ${activeUnfamiliar.sampleDescriptions.map((d) => escapeHtml(d)).join(' • ')}</span>` : ''}
                  </div>
                  <div class="smart-review-guess">
                    <span>💡</span>
                    <div>
                      <strong>Smart Connect's best guess: ${escapeHtml((FEATURE_CATEGORIES[activeUnfamiliar.guessedCategoryId] || FEATURE_CATEGORIES.generic).label)}</strong>
                      <div class="muted-small">${escapeHtml(activeUnfamiliar.guessReason)}</div>
                    </div>
                  </div>
                </div>
              ` : ''}

              ${smartReviewDraft.isManualNew ? `
                <div class="smart-review-manual-row">
                  <label class="field">
                    <span>Survey Code (base code) *</span>
                    <input class="input mono" id="sm-rev-code-input" type="text" placeholder="e.g. CLB, XDRN, STMP" value="${escapeHtml(smartReviewDraft.code)}" />
                  </label>
                </div>
              ` : ''}

              <div class="smart-review-field-label">What kind of feature is this?</div>
              <div class="smart-cat-grid" role="radiogroup" aria-label="Feature category">
                ${REVIEW_CATEGORY_ORDER.map((catId) => {
                  const cat = FEATURE_CATEGORIES[catId];
                  const selected = smartReviewDraft.categoryId === catId;
                  return `
                    <button type="button" class="smart-cat-btn ${selected ? 'is-selected' : ''}" data-sm-rev-cat="${escapeHtml(catId)}" style="--cat-color:${escapeHtml(cat.color)}">
                      <span class="smart-cat-icon">${escapeHtml(cat.icon)}</span>
                      <span class="smart-cat-label">${escapeHtml(cat.label)}</span>
                    </button>
                  `;
                }).join('')}
              </div>

              <div class="smart-review-options">
                <label class="field smart-rev-label-field">
                  <span>Friendly Meaning / Description (optional)</span>
                  <input class="input input-sm" id="sm-rev-label" type="text" placeholder="e.g. Concrete Lip / Barrier, Tree Stump, Cross Drain" value="${escapeHtml(smartReviewDraft.label)}" />
                </label>
                <label class="field">
                  <span>Default Layer</span>
                  <select class="input input-sm" id="sm-rev-layer">
                    ${availLayers.map((l) => `<option value="${escapeHtml(l)}" ${smartReviewDraft.layer === l ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}
                  </select>
                </label>
                ${smartReviewDraft.categoryId !== 'point-only' ? `
                  <label class="field">
                    <span>Polygon Closure</span>
                    <select class="input input-sm" id="sm-rev-closed">
                      <option value="default" ${smartReviewDraft.closed === null ? 'selected' : ''}>Category default (${(FEATURE_CATEGORIES[smartReviewDraft.categoryId] || FEATURE_CATEGORIES.generic).defaultClosed ? 'Close' : 'Open'})</option>
                      <option value="true" ${smartReviewDraft.closed === true ? 'selected' : ''}>Always close loop</option>
                      <option value="false" ${smartReviewDraft.closed === false ? 'selected' : ''}>Always keep open</option>
                    </select>
                  </label>
                  <label class="field">
                    <span>Parallel Splitting</span>
                    <select class="input input-sm" id="sm-rev-parallel">
                      <option value="default" ${smartReviewDraft.splitParallel === null ? 'selected' : ''}>Category default (${(FEATURE_CATEGORIES[smartReviewDraft.categoryId] || FEATURE_CATEGORIES.generic).parallelSplit?.enabled ? 'Auto-split' : 'Off'})</option>
                      <option value="true" ${smartReviewDraft.splitParallel === true ? 'selected' : ''}>Always split parallel edges</option>
                      <option value="false" ${smartReviewDraft.splitParallel === false ? 'selected' : ''}>Keep single string</option>
                    </select>
                  </label>
                ` : ''}
              </div>

              <div class="smart-review-actions">
                <div class="smart-review-actions-left">
                  <span class="muted-small">💾 Saved to Smart Connect memory across all projects &amp; synced devices.</span>
                </div>
                <div class="smart-review-actions-right">
                  ${!smartReviewDraft.isEditingExisting && !smartReviewDraft.isManualNew && unfamiliarQueue.length > 1 ? `
                    <button type="button" class="btn btn-sm btn-secondary" id="sm-rev-prev">← Prev</button>
                    <button type="button" class="btn btn-sm btn-secondary" id="sm-rev-skip">Skip</button>
                  ` : ''}
                  <button type="button" class="btn btn-primary" id="sm-rev-save">
                    ${smartReviewDraft.isEditingExisting
                      ? 'Save Changes'
                      : smartReviewDraft.isManualNew
                        ? 'Teach Code'
                        : unfamiliarQueue.length > 1
                          ? 'Save &amp; Learn →'
                          : 'Save &amp; Learn ✓'}
                  </button>
                </div>
              </div>
            </section>
          ` : ''}

          ${smartLearnedPanelOpen ? `
            <section class="panel smart-learned-panel" aria-label="Learned codes library">
              <div class="panel-header">
                <div>
                  <h3>📚 Smart Connect Learned Codes (${learnedCodes.length})</h3>
                  <p class="panel-sub">Codes you've taught Smart Connect are remembered for future imports and synced across devices.</p>
                </div>
                <div class="row-actions">
                  <button type="button" class="btn btn-sm btn-primary" id="sm-new-learned">+ Teach Code</button>
                  <button type="button" class="btn btn-sm btn-secondary" id="sm-close-learned">Hide</button>
                </div>
              </div>
              ${learnedCodes.length === 0 ? `
                <div class="muted-text">No learned codes yet. Review an unfamiliar code above or click <strong>+ Teach Code</strong> to add one.</div>
              ` : `
                <div class="smart-learned-list">
                  ${learnedCodes.map((entry) => {
                    const cat = FEATURE_CATEGORIES[entry.categoryId] || FEATURE_CATEGORIES.generic;
                    return `
                      <div class="smart-learned-row">
                        <div class="smart-learned-info">
                          <i class="code-dot code-dot-lg" style="background:${escapeHtml(cat.color)}"></i>
                          <strong class="mono">${escapeHtml(entry.code)}</strong>
                          <span class="chip">${escapeHtml(cat.icon)} ${escapeHtml(cat.label)}</span>
                          ${entry.layer ? `<span class="chip">${escapeHtml(entry.layer)}</span>` : ''}
                          ${entry.closed === true ? `<span class="chip">Always Close</span>` : entry.closed === false ? `<span class="chip">Always Open</span>` : ''}
                          ${entry.splitParallel === true ? `<span class="chip">Split Parallel</span>` : entry.splitParallel === false ? `<span class="chip">Single String</span>` : ''}
                          ${entry.label ? `<span class="muted-small">— ${escapeHtml(entry.label)}</span>` : ''}
                        </div>
                        <div class="row-actions">
                          <button type="button" class="btn btn-sm btn-secondary" data-sm-edit-learned="${escapeHtml(entry.code)}">Edit</button>
                          <button type="button" class="btn btn-sm btn-danger" data-sm-forget-learned="${escapeHtml(entry.code)}">Forget</button>
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              `}
            </section>
          ` : ''}

          <div class="cb-workspace">
            <div class="panel smart-proposals-panel">
              <div class="panel-header">
                <div>
                  <h3>1. Reasoned Linework Proposals</h3>
                  <p class="panel-sub">
                    ${smartActiveProposals.length} / ${smartResult.proposals.length} strings selected •
                    ${smartResult.summary.totalPointsConnected} points connected •
                    ${smartResult.summary.corridorsDetected} corridor${smartResult.summary.corridorsDetected === 1 ? '' : 's'} detected${smartResult.summary.designAssociationsCount > 0 ? ` • ${smartResult.summary.designAssociationsCount} design link${smartResult.summary.designAssociationsCount === 1 ? '' : 's'}` : ''}${smartResult.summary.comboJunctionsCount > 0 ? ` • ${smartResult.summary.comboJunctionsCount} junction${smartResult.summary.comboJunctionsCount === 1 ? '' : 's'}` : ''}${smartResult.summary.learnedAppliedCount > 0 ? ` • ${smartResult.summary.learnedAppliedCount} learned` : ''}
                  </p>
                </div>
                <span class="chip">${smartResult.proposals.length} proposed</span>
              </div>

              ${smartResult.insights.length > 0 ? `
                <div class="smart-insights-box">
                  ${smartResult.insights.map((ins) => {
                    const icon = ins.type === 'corridor' ? '🛣️'
                      : ins.type === 'road-section' ? '🛣️'
                        : ins.type === 'curb-assembly' ? '🧱'
                          : ins.type === 'sidewalk-design' ? '🚶'
                            : ins.type === 'crosswalk-design' ? '🦓'
                              : ins.type === 'intersection' ? '➕'
                                : ins.type === 'driveway-break' ? '🚗'
                                  : ins.type === 'fence-design' ? '🚧'
                                    : ins.type === 'junction' ? '🔗'
                                      : '↔️';
                    return `
                    <div class="smart-insight-item">
                      <span class="smart-insight-icon">${icon}</span>
                      <div>
                        <strong>${escapeHtml(ins.title)}</strong>
                        <span class="muted-small"> — ${escapeHtml(ins.detail)}</span>
                      </div>
                    </div>
                    `;
                  }).join('')}
                </div>
              ` : ''}

              ${smartResult.proposals.length === 0 ? `
                <div class="muted-text cb-empty-hint">
                  No connectable linework found with the current goal. Try switching preset to <strong>All Features</strong> or forcing a skipped code below.
                </div>
              ` : `
                <div class="smart-proposal-list">
                  ${smartResult.proposals.map((prop) => {
                    const checked = !smartDisabledProposalIds.has(prop.id);
                    const propName = smartNameOverrides[prop.id] !== undefined ? smartNameOverrides[prop.id] : prop.name;
                    const propLayer = smartLayerOverrides[prop.id] || prop.layer;
                    const propClosed = smartClosedOverrides[prop.id] !== undefined ? Boolean(smartClosedOverrides[prop.id]) : prop.closed;
                    const confClass = prop.confidenceLevel === 'high' ? 'conf-high' : prop.confidenceLevel === 'medium' ? 'conf-med' : 'conf-rev';

                    return `
                      <article class="smart-prop-card ${checked ? 'is-selected' : ''} ${prop.hasWarning ? 'has-warn' : ''}" data-sm-card="${escapeHtml(prop.id)}">
                        <div class="smart-prop-top">
                          <label class="smart-prop-check">
                            <input type="checkbox" data-sm-toggle="${escapeHtml(prop.id)}" ${checked ? 'checked' : ''} />
                            <i class="code-dot code-dot-lg" style="background:${escapeHtml(prop.color)}"></i>
                            <span class="smart-prop-title">
                              <strong>${escapeHtml(prop.categoryIcon)} ${escapeHtml(propName)}</strong>
                              <span class="chip">${escapeHtml(prop.categoryLabel)}</span>
                              ${prop.designProfile ? `<span class="smart-badge-design" title="Matched civil engineering design profile">${escapeHtml(prop.designProfile)}</span>` : ''}
                              ${prop.junctionPoints?.length > 0 ? `<span class="smart-badge-junction" title="Connected through shared code-combo junction${prop.junctionPoints.length === 1 ? '' : 's'}">🔗 ${prop.junctionPoints.length} junction${prop.junctionPoints.length === 1 ? '' : 's'}</span>` : ''}
                              ${prop.isLearned ? `<span class="smart-badge-learned" title="Classified using a code you taught Smart Connect">Learned</span>` : ''}
                              ${prop.isUnknown ? `<span class="smart-badge-unfamiliar" title="Unfamiliar code — click Teach to help Smart Connect learn it">Unfamiliar</span>` : ''}
                            </span>
                          </label>
                          <div class="smart-prop-top-right">
                            ${prop.isUnknown ? `<button type="button" class="btn btn-sm btn-secondary smart-inline-teach" data-sm-review-code="${escapeHtml(prop.baseCode)}">Teach</button>` : ''}
                            <span class="smart-conf-badge ${confClass}" title="Reasoning confidence score">${prop.confidence}%</span>
                          </div>
                        </div>

                        <div class="smart-prop-edit">
                          <input class="input input-sm" type="text" data-sm-name="${escapeHtml(prop.id)}" value="${escapeHtml(propName)}" aria-label="Name for ${escapeHtml(prop.name)}" />
                          <select class="input input-sm" data-sm-layer="${escapeHtml(prop.id)}" aria-label="Layer for ${escapeHtml(prop.name)}">
                            ${availLayers.map((l) => `<option value="${escapeHtml(l)}" ${propLayer === l ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}
                          </select>
                          <label class="toggle-chip">
                            <input type="checkbox" data-sm-closed="${escapeHtml(prop.id)}" ${propClosed ? 'checked' : ''} ${prop.points.length < 3 ? 'disabled' : ''} />
                            <span>Closed</span>
                          </label>
                        </div>

                        <div class="smart-prop-meta mono">
                          ${prop.pointNumbers.length} pts • ${formatNumber(prop.length, 1)} ft${prop.area && propClosed ? ` • ${formatNumber(prop.area.sqFt, 0)} sf` : ''}${prop.widthFt ? ` • ~${prop.widthFt.toFixed(1)} ft wide` : ''}
                        </div>
                        <div class="cb-spec-chain mono">${prop.pointNumbers.map((n) => `Pt ${n}`).join(' → ')}${propClosed ? ` → Pt ${prop.pointNumbers[0]}` : ''}</div>

                        <ul class="smart-reason-list">
                          ${prop.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
                        </ul>
                      </article>
                    `;
                  }).join('')}
                </div>
              `}

              ${smartResult.skipped.length > 0 ? `
                <div class="smart-skipped-panel">
                  <div class="smart-skipped-head">
                    <strong>Kept Unconnected (${smartResult.skipped.length})</strong>
                    <span class="muted-small">Point-only, single-shot, or filtered codes</span>
                  </div>
                  <div class="smart-skipped-list">
                    ${smartResult.skipped.map((sk) => `
                      <div class="smart-skipped-row">
                        <div>
                          <strong>${escapeHtml(sk.codeKey)}</strong>
                          <span class="chip">${sk.count} pt${sk.count === 1 ? '' : 's'}</span>
                          ${sk.isGateMarker ? `<span class="smart-badge-gate" title="Gate marker — used to break fence linework cleanly">Gate Break</span>` : ''}
                          ${sk.isSearchTie ? `<span class="smart-badge-srch" title="Search tie / check shot — kept without linework">Search Tie</span>` : ''}
                          ${sk.isUtilityPoint ? `<span class="smart-badge-utilpt" title="Utility point / marker — typically kept without linework">Utility Point</span>` : ''}
                          ${sk.isLearned ? `<span class="smart-badge-learned">Learned</span>` : ''}
                          ${sk.isUnknown ? `<span class="smart-badge-unfamiliar">Unfamiliar</span>` : ''}
                          <div class="muted-small">${escapeHtml(sk.reason)}</div>
                        </div>
                        <div class="row-actions">
                          ${sk.isUnknown && sk.baseCode ? `
                            <button type="button" class="btn btn-sm btn-secondary" data-sm-review-code="${escapeHtml(sk.baseCode)}">Teach</button>
                          ` : ''}
                          ${sk.canForce ? `
                            <button type="button" class="btn btn-sm btn-secondary" data-sm-force="${escapeHtml(sk.codeKey)}">Force Connect</button>
                          ` : ''}
                        </div>
                      </div>
                    `).join('')}
                  </div>
                </div>
              ` : ''}
            </div>

            <div class="cb-preview-col">
              <div class="panel cb-preview-panel">
                <div class="panel-header">
                  <div>
                    <h3>2. Spatial Reasoning Preview</h3>
                    <p class="panel-sub">Hover any proposal card to highlight it on the plot. Dashed lines mark detected road/sidewalk centerlines.</p>
                  </div>
                  <button type="button" class="btn btn-sm btn-secondary" id="sm-open-cad">📐 CAD Viewer</button>
                </div>

                ${pointLayers.length > 0 ? `
                  <div class="preview-layer-strip">
                    <span class="preview-layer-label">Layers:</span>
                    <div class="cad-layer-chips">
                      ${pointLayers
                        .map((l) => `
                          <button type="button" class="cad-layer-chip ${l.visible ? 'is-on' : 'is-off'}" data-lp-toggle-layer="${escapeHtml(l.name)}" title="Turn ${escapeHtml(l.name)} points ${l.visible ? 'off' : 'on'}">
                            <i class="legend-dot" style="background:${escapeHtml(l.color)}"></i>
                            <span>${escapeHtml(l.name)} (${l.count})</span>
                          </button>
                        `)
                        .join('')}
                    </div>
                  </div>
                ` : ''}

                <div class="cb-canvas-wrap smart-canvas-wrap">
                  <canvas id="sm-preview-canvas" class="cb-preview-canvas"></canvas>
                  <div class="plot-zoom-controls is-compact" id="sm-zoom-controls" aria-label="Spatial preview zoom controls">
                    <button type="button" class="plot-zoom-btn" id="sm-zoom-in" title="Zoom in" aria-label="Zoom in">＋</button>
                    <button type="button" class="plot-zoom-btn" id="sm-zoom-out" title="Zoom out" aria-label="Zoom out">－</button>
                    <button type="button" class="plot-zoom-btn plot-zoom-fit" id="sm-zoom-fit" title="Fit to extents" aria-label="Fit to extents">Fit</button>
                  </div>
                </div>

                <div class="smart-legend">
                  <span><i class="code-dot" style="background:#EA580C"></i> Road / Curb</span>
                  <span><i class="code-dot" style="background:#0D9488"></i> Sidewalk</span>
                  <span><i class="code-dot" style="background:#D97706"></i> Crosswalk</span>
                  <span><i class="code-dot" style="background:#181615"></i> Building</span>
                  <span><i class="code-dot" style="background:#4E3BC9"></i> Boundary</span>
                  <span><i class="code-dot" style="background:#7C3AED"></i> Fence</span>
                  <span><i class="code-dot" style="background:#2563EB"></i> Utility</span>
                  <span><i class="code-dot" style="background:#0284C7"></i> Breakline</span>
                </div>

                ${smartCorridors.length > 0 ? `
                  <label class="toggle-chip smart-cl-opt">
                    <input type="checkbox" id="sm-create-cl" ${smartCreateCenterlines ? 'checked' : ''} />
                    <span>Also add synthesized centerline points & strings (${smartCorridors.length} corridor${smartCorridors.length === 1 ? '' : 's'})</span>
                  </label>
                ` : ''}

                <div class="form-actions">
                  <button type="button" class="btn btn-primary" id="sm-create-btn" ${smartActiveProposals.length === 0 ? 'disabled' : ''}>
                    ✨ Create Selected Linework (${smartActiveProposals.length}${smartCreateCenterlines && smartCorridors.length ? ` + ${smartCorridors.length} CL` : ''})
                  </button>
                </div>
              </div>
            </div>
          </div>
        `}
      ` : subTab === 'by-code' ? `
        ${pts.length === 0 ? `
          <div class="empty-state">Add or import survey points first to separate codes and build linework.</div>
        ` : `
          <div class="panel cb-controls-bar">
            <label class="field">
              <span>Connection Mode</span>
              <select class="input input-sm" id="cb-connect-mode">
                <option value="separate" ${builderConnectMode === 'separate' ? 'selected' : ''}>Separate linework per code</option>
                <option value="combined" ${builderConnectMode === 'combined' ? 'selected' : ''}>Combine selected codes into 1 string</option>
              </select>
            </label>
            <label class="field">
              <span>Point Connection Order</span>
              <select class="input input-sm" id="cb-order-mode">
                ${LINEWORK_ORDER_MODES.map((m) => `<option value="${m.id}" ${builderOrderMode === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`).join('')}
              </select>
            </label>
            <label class="toggle-chip cb-check-chip">
              <input type="checkbox" id="cb-closed-all" ${builderClosedAll ? 'checked' : ''} />
              <span>Close polygon${builderConnectMode === 'separate' ? 's' : ''}</span>
            </label>
            <label class="toggle-chip cb-check-chip">
              <input type="checkbox" id="cb-dim-others" ${builderDimOthers ? 'checked' : ''} />
              <span>Show other codes dimmed</span>
            </label>
          </div>

          <div class="cb-workspace">
            <div class="panel cb-code-list">
              <div class="panel-header">
                <div>
                  <h3>1. Isolate & Choose Codes to Connect</h3>
                  <p class="panel-sub">Check the codes you want to isolate and turn into linework.</p>
                </div>
                <span class="chip">${builderSelectedCodes.size} / ${codeGroups.length} selected</span>
              </div>

              <div class="cb-checklist">
                ${codeGroups
                  .map((g) => {
                    const isChecked = builderSelectedCodes.has(g.key);
                    const isExpanded = builderExpandedPts.has(g.key);
                    const activeCount = g.points.filter((p) => !builderExcludedPts.has(Number(p.number))).length;
                    const wantClosed = builderClosedByCode[g.key] !== undefined ? builderClosedByCode[g.key] : builderClosedAll;
                    const lwName = builderNameByCode[g.key] !== undefined ? builderNameByCode[g.key] : `${g.key} Linework`;
                    const lwLayer = builderLayerByCode[g.key] || g.layer;
                    const manualSeq = builderManualSeqByCode[g.key] || [];

                    return `
                      <div class="cb-code-item ${isChecked ? 'is-selected' : ''}">
                        <div class="cb-code-row">
                          <label class="cb-code-check">
                            <input type="checkbox" data-cb-toggle="${escapeHtml(g.key)}" ${isChecked ? 'checked' : ''} />
                            <i class="code-dot code-dot-lg" style="background:${escapeHtml(g.color)}"></i>
                            <div class="cb-code-meta">
                              <strong>${escapeHtml(g.key)}</strong>
                              <span class="muted-small">${g.count} pt${g.count === 1 ? '' : 's'} • Pt ${g.minPt}${g.maxPt !== g.minPt ? `–${g.maxPt}` : ''} • ${escapeHtml(g.layer)}</span>
                            </div>
                          </label>
                          <div class="cb-code-row-right">
                            ${!g.canConnect && builderConnectMode === 'separate'
                              ? `<span class="chip chip-warn">1 pt</span>`
                              : `<span class="chip">${activeCount}/${g.count}</span>`}
                            ${isChecked ? `
                              <button type="button" class="btn btn-sm btn-secondary" data-cb-expand="${escapeHtml(g.key)}">${isExpanded ? 'Hide pts' : 'Points'}</button>
                            ` : ''}
                          </div>
                        </div>

                        ${isChecked && builderConnectMode === 'separate' ? `
                          <div class="cb-code-settings">
                            <input class="input input-sm" type="text" data-cb-name="${escapeHtml(g.key)}" value="${escapeHtml(lwName)}" placeholder="Linework name" aria-label="Linework name for ${escapeHtml(g.key)}" />
                            <select class="input input-sm" data-cb-layer="${escapeHtml(g.key)}" aria-label="Layer for ${escapeHtml(g.key)}">
                              ${availLayers.map((l) => `<option value="${escapeHtml(l)}" ${lwLayer === l ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}
                            </select>
                            <label class="toggle-chip">
                              <input type="checkbox" data-cb-closed="${escapeHtml(g.key)}" ${wantClosed ? 'checked' : ''} ${activeCount < 3 ? 'disabled' : ''} />
                              <span>Closed</span>
                            </label>
                          </div>
                        ` : ''}

                        ${isChecked && isExpanded ? `
                          <div class="cb-pt-drawer">
                            <div class="cb-pt-drawer-head">
                              <span class="muted-small">
                                ${builderOrderMode === 'manual'
                                  ? 'Click points in the exact order to connect:'
                                  : 'Click points to include or exclude from connection:'}
                              </span>
                              ${builderOrderMode === 'manual'
                                ? `<button type="button" class="btn-link" data-cb-clear-manual="${escapeHtml(g.key)}">Reset order</button>`
                                : `<button type="button" class="btn-link" data-cb-include-all="${escapeHtml(g.key)}">Include all</button>`}
                            </div>
                            <div class="pt-chips">
                              ${g.points
                                .map((p) => {
                                  const num = Number(p.number);
                                  if (builderOrderMode === 'manual') {
                                    const seq = builderConnectMode === 'combined' ? builderManualCombinedSeq : manualSeq;
                                    const idx = seq.indexOf(num);
                                    return `
                                      <button type="button" class="pt-chip ${idx >= 0 ? 'selected' : ''}" data-cb-manual-pt="${num}" data-cb-code="${escapeHtml(g.key)}">
                                        ${idx >= 0 ? `<span class="seq-num">${idx + 1}</span>` : ''}Pt ${num}
                                      </button>
                                    `;
                                  }
                                  const included = !builderExcludedPts.has(num);
                                  return `
                                    <button type="button" class="pt-chip ${included ? 'selected' : ''}" data-cb-pt="${num}">
                                      Pt ${num} <small>${included ? '✓' : 'off'}</small>
                                    </button>
                                  `;
                                })
                                .join('')}
                            </div>
                          </div>
                        ` : ''}
                      </div>
                    `;
                  })
                  .join('')}
              </div>

              ${builderConnectMode === 'combined' && builderSelectedCodes.size > 0 ? `
                <div class="cb-combined-box">
                  <h4>Combined Linework Settings</h4>
                  <div class="form-grid">
                    <label class="field">
                      <span>Linework Name</span>
                      <input class="input input-sm" id="cb-combined-name" value="${escapeHtml(builderCombinedName)}" placeholder="${escapeHtml(`${builderSelectedArray.slice(0, 3).join(' + ')} Combined`)}" />
                    </label>
                    <label class="field">
                      <span>Layer</span>
                      <select class="input input-sm" id="cb-combined-layer">
                        ${availLayers.map((l) => `<option value="${escapeHtml(l)}" ${(builderCombinedLayer || codeGroups.find((g) => g.key === builderSelectedArray[0])?.layer || 'Boundary') === l ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}
                      </select>
                    </label>
                  </div>
                  ${builderOrderMode === 'manual' ? `
                    <div class="cb-pt-drawer">
                      <div class="cb-pt-drawer-head">
                        <span class="muted-small">Click isolated points in connection order (or tap them on the preview plot):</span>
                        <button type="button" class="btn-link" id="cb-clear-combined-manual">Clear order</button>
                      </div>
                      <div class="pt-chips">
                        ${filterPointsByCodes(pts, builderSelectedArray, codeGroupMode)
                          .map((p) => {
                            const num = Number(p.number);
                            const idx = builderManualCombinedSeq.indexOf(num);
                            return `
                              <button type="button" class="pt-chip ${idx >= 0 ? 'selected' : ''}" data-cb-manual-pt="${num}" data-cb-code="${escapeHtml(extractPointCodeKey(p.code, codeGroupMode))}">
                                ${idx >= 0 ? `<span class="seq-num">${idx + 1}</span>` : ''}Pt ${num} <small>${escapeHtml(extractPointCodeKey(p.code, codeGroupMode))}</small>
                              </button>
                            `;
                          })
                          .join('')}
                      </div>
                    </div>
                  ` : ''}
                </div>
              ` : ''}
            </div>

            <div class="cb-preview-col">
              <div class="panel cb-preview-panel">
                <div class="panel-header">
                  <div>
                    <h3>2. Live Isolation & Linework Preview</h3>
                    <p class="panel-sub">
                      ${builderOrderMode === 'manual'
                        ? 'Tip: Click points directly on the plot to set your exact connection sequence.'
                        : 'Preview updates live as you isolate codes, exclude points, or switch order.'}
                    </p>
                  </div>
                  ${builderSelectedCodes.size > 0 ? `
                    <button type="button" class="btn btn-sm btn-secondary" id="cb-open-cad">📐 Draw in CAD Viewer</button>
                  ` : ''}
                </div>

                ${pointLayers.length > 0 ? `
                  <div class="preview-layer-strip">
                    <span class="preview-layer-label">Layers:</span>
                    <div class="cad-layer-chips">
                      ${pointLayers
                        .map((l) => `
                          <button type="button" class="cad-layer-chip ${l.visible ? 'is-on' : 'is-off'}" data-lp-toggle-layer="${escapeHtml(l.name)}" title="Turn ${escapeHtml(l.name)} points ${l.visible ? 'off' : 'on'}">
                            <i class="legend-dot" style="background:${escapeHtml(l.color)}"></i>
                            <span>${escapeHtml(l.name)} (${l.count})</span>
                          </button>
                        `)
                        .join('')}
                    </div>
                  </div>
                ` : ''}

                <div class="cb-canvas-wrap">
                  <canvas id="cb-preview-canvas" class="cb-preview-canvas"></canvas>
                  <div class="plot-zoom-controls is-compact" id="cb-zoom-controls" aria-label="Linework preview zoom controls">
                    <button type="button" class="plot-zoom-btn" id="cb-zoom-in" title="Zoom in" aria-label="Zoom in">＋</button>
                    <button type="button" class="plot-zoom-btn" id="cb-zoom-out" title="Zoom out" aria-label="Zoom out">－</button>
                    <button type="button" class="plot-zoom-btn plot-zoom-fit" id="cb-zoom-fit" title="Fit to extents" aria-label="Fit to extents">Fit</button>
                  </div>
                </div>

                <div class="cb-specs-summary">
                  ${builderResult.specs.length === 0 ? `
                    <div class="muted-text cb-empty-hint">
                      ${builderSelectedCodes.size === 0
                        ? 'Select one or more point codes on the left to isolate them and preview linework.'
                        : builderOrderMode === 'manual'
                          ? 'Click at least 2 isolated points on the plot or in the point drawer to connect them.'
                          : 'Selected code(s) need at least 2 included points to create linework.'}
                    </div>
                  ` : `
                    <div class="cb-spec-list">
                      ${builderResult.specs
                        .map(
                          (s) => `
                        <div class="cb-spec-row">
                          <div class="cb-spec-top">
                            <span class="cb-spec-title">
                              <i class="code-dot" style="background:${escapeHtml(s.color)}"></i>
                              <strong>${escapeHtml(s.name)}</strong>
                            </span>
                            <span class="chip">${escapeHtml(s.layer)}</span>
                            <span class="chip">${s.closed ? 'Closed' : 'Open'}</span>
                            <span class="mono muted-small">${formatNumber(s.length, 2)} ft${s.area ? ` • ${formatNumber(s.area.sqFt, 1)} sf` : ''}</span>
                          </div>
                          <div class="cb-spec-chain mono">${s.pointNumbers.map((n) => `Pt ${n}`).join(' → ')}${s.closed ? ` → Pt ${s.pointNumbers[0]}` : ''}</div>
                        </div>
                      `
                        )
                        .join('')}
                    </div>
                  `}

                  ${builderResult.skipped.length > 0 ? `
                    <div class="cb-skipped-note">
                      Skipped (${builderResult.skipped.length}): ${builderResult.skipped.map((sk) => `${escapeHtml(sk.code)} (${escapeHtml(sk.reason)})`).join(', ')}
                    </div>
                  ` : ''}
                </div>

                <div class="form-actions">
                  <button type="button" class="btn btn-primary" id="cb-create-btn" ${builderResult.specs.length === 0 ? 'disabled' : ''}>
                    + Create Linework (${builderResult.specs.length} ${builderResult.specs.length === 1 ? 'string' : 'strings'})
                  </button>
                </div>
              </div>
            </div>
          </div>
        `}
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
                  ${availLayers.map((l) => `<option value="${escapeHtml(l)}" ${editLw?.layer === l ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}
                </select>
              </label>
              <label class="field checkbox-field">
                <input type="checkbox" name="closed" ${editLw?.closed ? 'checked' : ''} />
                <span>Closed polygon (calculate area)</span>
              </label>
            </div>
            <div class="pt-picker">
              <div class="pt-picker-head">
                <span class="field-label">Isolate by code & click points in order:</span>
                <div class="pt-picker-actions">
                  ${lwPickerPts.length >= 2 ? `<button type="button" class="btn btn-sm btn-secondary" id="lw-add-shown">Add shown (${lwPickerPts.length})</button>` : ''}
                  <button type="button" class="btn btn-sm btn-secondary" id="lw-clear-seq">Clear sequence</button>
                </div>
              </div>
              ${codeGroups.length > 0 ? `
                <div class="code-chip-strip lw-picker-codes">
                  <button type="button" class="code-chip ${lwPickerCodeFilter === '' ? 'is-active' : ''}" data-lw-code-filter="">
                    <span>All</span>
                    <span class="code-chip-count">${pts.length}</span>
                  </button>
                  ${codeGroups
                    .map(
                      (g) => `
                    <button type="button" class="code-chip ${lwPickerCodeFilter === g.key ? 'is-active' : ''}" data-lw-code-filter="${escapeHtml(g.key)}">
                      <i class="code-dot" style="background:${escapeHtml(g.color)}"></i>
                      <span>${escapeHtml(g.key)}</span>
                      <span class="code-chip-count">${g.count}</span>
                    </button>
                  `
                    )
                    .join('')}
                </div>
              ` : ''}
              <div class="pt-chips">
                ${lwPickerPts
                  .slice(0, 200)
                  .map((p) => {
                    const idx = lwDraftPoints.indexOf(Number(p.number));
                    return `<button type="button" class="pt-chip ${idx >= 0 ? 'selected' : ''}" data-pick-pt="${escapeHtml(p.number)}">
                      ${idx >= 0 ? `<span class="seq-num">${idx + 1}</span>` : ''}Pt ${escapeHtml(p.number)} <small>${escapeHtml(p.code)}</small>
                    </button>`;
                  })
                  .join('')}
              </div>
              ${lwPickerPts.length > 200 ? `<div class="muted-small" style="margin-top:6px;">Showing first 200 of ${lwPickerPts.length} points — select a code chip above to narrow the list.</div>` : ''}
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
            ? `<div class="empty-state">No linework strings yet. Click <strong>🔗 Connect by Code</strong> or <strong>+ New Linework</strong> to connect survey points.</div>`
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

    // --- Event bindings ---

    // Sub-tab switch
    container.querySelectorAll('[data-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        subTab = btn.getAttribute('data-subtab');
        draw();
      });
    });

    // Points tab controls (debounced search to avoid re-rendering on every keystroke)
    const searchInput = container.querySelector('#lp-search');
    searchInput?.addEventListener('input', (e) => {
      search = e.target.value;
      tableRowLimit = TABLE_ROW_CAP;
      const pos = e.target.selectionStart;
      if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        searchDebounceTimer = null;
        if (destroyed) return;
        draw();
        const next = container.querySelector('#lp-search');
        if (next) {
          next.focus();
          try {
            next.setSelectionRange(pos, pos);
          } catch {
            // ignore
          }
        }
      }, 120);
    });

    container.querySelector('#lp-show-more-rows')?.addEventListener('click', () => {
      tableRowLimit += TABLE_ROW_CAP;
      draw();
    });
    container.querySelector('#lp-show-all-rows')?.addEventListener('click', () => {
      tableRowLimit = filteredPts.length;
      draw();
    });

    container.querySelectorAll('[data-pt-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        ptViewMode = btn.getAttribute('data-pt-view');
        draw();
      });
    });

    // Point Layers controls (Points tab + Preview strips)
    container.querySelectorAll('[data-lp-toggle-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const layerName = btn.getAttribute('data-lp-toggle-layer');
        store.togglePointLayer(layerName);
        draw();
      });
    });

    container.querySelector('#lp-layers-all-on')?.addEventListener('click', () => {
      store.setAllPointLayersVisibility(true);
      draw();
    });

    container.querySelector('#lp-layers-all-off')?.addEventListener('click', () => {
      store.setAllPointLayersVisibility(false);
      draw();
    });

    container.querySelector('#lp-split-layers-by-code')?.addEventListener('click', () => {
      const res = store.separatePointsByCodeIntoLayers((p) => extractPointCodeKey(p.code, 'base'));
      toast(`Separated points into ${res.layerCount} code-based layer${res.layerCount === 1 ? '' : 's'}`);
      ptViewMode = 'by-layer';
      draw();
    });

    container.querySelector('#lp-add-layer-toggle')?.addEventListener('click', () => {
      addingPointLayer = !addingPointLayer;
      draw();
      if (addingPointLayer) {
        container.querySelector('#lp-new-layer-name')?.focus();
      }
    });

    container.querySelector('#lp-add-layer-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const nameVal = container.querySelector('#lp-new-layer-name')?.value || '';
      const colorVal = container.querySelector('#lp-new-layer-color')?.value || '';
      const created = store.addPointLayer(nameVal, colorVal);
      if (created) {
        addingPointLayer = false;
        toast(`Created point layer "${created.name}"`);
        draw();
      }
    });

    container.querySelectorAll('[data-toggle-layer-card]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.getAttribute('data-toggle-layer-card');
        if (collapsedLayerCards.has(name)) collapsedLayerCards.delete(name);
        else collapsedLayerCards.add(name);
        draw();
      });
    });

    container.querySelectorAll('[data-lp-solo-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.getAttribute('data-lp-solo-layer');
        const curLayers = store.getPointLayers();
        const curVisible = curLayers.filter((l) => l.visible);
        if (curVisible.length === 1 && curVisible[0].name === name) {
          store.setAllPointLayersVisibility(true);
        } else {
          store.soloPointLayer(name);
        }
        draw();
      });
    });

    container.querySelectorAll('[data-lp-viewer-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.getAttribute('data-lp-viewer-layer');
        store.setPointLayerVisibility(name, true);
        openViewer(null);
      });
    });

    container.querySelectorAll('[data-lp-del-layer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.getAttribute('data-lp-del-layer');
        if (store.deletePointLayer(name, 'Topo')) {
          toast(`Deleted layer "${name}" (any points moved to Topo)`);
          draw();
        }
      });
    });

    container.querySelectorAll('[data-pt-layer-move]').forEach((sel) => {
      sel.addEventListener('change', (e) => {
        const ptNum = Number(sel.getAttribute('data-pt-layer-move'));
        const nextLayer = e.target.value;
        store.updatePoint(ptNum, { layer: nextLayer });
        toast(`Moved Pt ${ptNum} to "${nextLayer}"`);
        draw();
      });
    });

    container.querySelectorAll('[data-move-code-layer]').forEach((sel) => {
      sel.addEventListener('change', (e) => {
        const codeKey = sel.getAttribute('data-move-code-layer');
        const nextLayer = e.target.value;
        if (!nextLayer) return;
        const grp = filteredGroups.find((g) => g.key === codeKey);
        if (grp && grp.points.length > 0) {
          const moved = store.setPointsLayer(grp.points.map((p) => p.number), nextLayer);
          toast(`Moved ${moved} "${codeKey}" point${moved === 1 ? '' : 's'} to layer "${nextLayer}"`);
          draw();
        }
      });
    });

    container.querySelector('#lp-pt-code-mode')?.addEventListener('change', (e) => {
      codeGroupMode = e.target.value;
      isolatedCodes = new Set();
      builderSelectedCodes = new Set();
      draw();
    });

    container.querySelector('[data-iso-all]')?.addEventListener('click', () => {
      isolatedCodes = new Set();
      draw();
    });

    container.querySelectorAll('[data-iso-code]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-iso-code');
        if (isolatedCodes.has(key)) isolatedCodes.delete(key);
        else isolatedCodes.add(key);
        draw();
      });
    });

    container.querySelector('#lp-clear-isolate')?.addEventListener('click', () => {
      isolatedCodes = new Set();
      draw();
    });

    container.querySelector('#lp-connect-isolated')?.addEventListener('click', () => {
      openConnectForCodes(Array.from(isolatedCodes));
    });

    container.querySelector('#lp-smart-isolated')?.addEventListener('click', () => {
      smartOnlyIsolated = true;
      resetSmartSelections();
      subTab = 'smart';
      draw();
    });

    container.querySelector('#lp-open-smart')?.addEventListener('click', () => {
      smartOnlyIsolated = false;
      subTab = 'smart';
      draw();
    });

    container.querySelector('#lp-open-builder')?.addEventListener('click', () => {
      subTab = 'by-code';
      draw();
    });

    container.querySelector('#lp-view-isolated')?.addEventListener('click', () => {
      openViewer(null, { isolateCodes: Array.from(isolatedCodes), codeMode: codeGroupMode });
    });

    container.querySelector('#lp-export-isolated')?.addEventListener('click', () => {
      const codes = Array.from(isolatedCodes);
      const csv = serializePointsByCodeCsv(pts, codes, codeGroupMode);
      const slug = sanitizeFileSlug(codes.join('_') || 'points');
      downloadTextFile(`${slug}_points.csv`, csv);
      toast(`Exported ${filteredPts.length} points for ${codes.join(', ')}`);
    });

    container.querySelectorAll('[data-toggle-group]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-toggle-group');
        if (collapsedGroups.has(key)) collapsedGroups.delete(key);
        else collapsedGroups.add(key);
        draw();
      });
    });

    container.querySelectorAll('[data-solo-code]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-solo-code');
        if (isolatedCodes.size === 1 && isolatedCodes.has(key)) {
          isolatedCodes = new Set();
        } else {
          isolatedCodes = new Set([key]);
        }
        draw();
      });
    });

    container.querySelectorAll('[data-connect-code]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-connect-code');
        openConnectForCodes([key]);
      });
    });

    container.querySelectorAll('[data-viewer-code]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-viewer-code');
        openViewer(null, { isolateCodes: [key], codeMode: codeGroupMode });
      });
    });

    container.querySelectorAll('[data-export-code]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-export-code');
        const csv = serializePointsByCodeCsv(pts, [key], codeGroupMode);
        const count = filterPointsByCodes(pts, [key], codeGroupMode).length;
        downloadTextFile(`${sanitizeFileSlug(key)}_points.csv`, csv);
        toast(`Exported ${count} ${key} points`);
      });
    });

    // Point CRUD actions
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

    // --- Connect by Code builder bindings ---
    container.querySelector('#lp-code-mode')?.addEventListener('change', (e) => {
      codeGroupMode = e.target.value;
      builderSelectedCodes = new Set();
      builderManualSeqByCode = {};
      builderManualCombinedSeq = [];
      draw();
    });

    container.querySelector('#cb-select-all')?.addEventListener('click', () => {
      const connectable = codeGroups.filter((g) => builderConnectMode === 'combined' || g.canConnect);
      builderSelectedCodes = new Set(connectable.map((g) => g.key));
      draw();
    });

    container.querySelector('#cb-clear-all')?.addEventListener('click', () => {
      builderSelectedCodes = new Set();
      builderManualSeqByCode = {};
      builderManualCombinedSeq = [];
      draw();
    });

    container.querySelector('#cb-connect-mode')?.addEventListener('change', (e) => {
      builderConnectMode = e.target.value;
      draw();
    });

    container.querySelector('#cb-order-mode')?.addEventListener('change', (e) => {
      builderOrderMode = e.target.value;
      if (builderOrderMode === 'manual') {
        // Expand selected code point drawers so manual picking is immediately accessible
        for (const k of builderSelectedCodes) builderExpandedPts.add(k);
      }
      draw();
    });

    container.querySelector('#cb-closed-all')?.addEventListener('change', (e) => {
      builderClosedAll = e.target.checked;
      builderClosedByCode = {};
      draw();
    });

    container.querySelector('#cb-dim-others')?.addEventListener('change', (e) => {
      builderDimOthers = e.target.checked;
      draw();
    });

    container.querySelectorAll('[data-cb-toggle]').forEach((cb) => {
      cb.addEventListener('change', (e) => {
        const key = cb.getAttribute('data-cb-toggle');
        if (e.target.checked) builderSelectedCodes.add(key);
        else builderSelectedCodes.delete(key);
        draw();
      });
    });

    container.querySelectorAll('[data-cb-expand]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-cb-expand');
        if (builderExpandedPts.has(key)) builderExpandedPts.delete(key);
        else builderExpandedPts.add(key);
        draw();
      });
    });

    container.querySelectorAll('[data-cb-name]').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const key = inp.getAttribute('data-cb-name');
        builderNameByCode[key] = e.target.value;
        // Update summary/button without stealing focus
        const nextRes = buildLineworkSpecsFromCodes(pts, Array.from(builderSelectedCodes), {
          mode: codeGroupMode,
          connectMode: builderConnectMode,
          orderMode: builderOrderMode,
          closed: builderClosedAll,
          closedByCode: builderClosedByCode,
          nameByCode: builderNameByCode,
          layerByCode: builderLayerByCode,
          combinedName: builderCombinedName,
          combinedLayer: builderCombinedLayer,
          excludePointNumbers: builderExcludedPts,
          customSequenceByCode: builderManualSeqByCode,
          customCombinedSequence: builderManualCombinedSeq
        });
        const specIdx = nextRes.specs.findIndex((s) => s.code === key);
        if (specIdx >= 0) {
          const titleEl = container.querySelectorAll('.cb-spec-title strong')[specIdx];
          if (titleEl) titleEl.textContent = nextRes.specs[specIdx].name;
        }
      });
    });

    container.querySelectorAll('[data-cb-layer]').forEach((sel) => {
      sel.addEventListener('change', (e) => {
        builderLayerByCode[sel.getAttribute('data-cb-layer')] = e.target.value;
        draw();
      });
    });

    container.querySelectorAll('[data-cb-closed]').forEach((cb) => {
      cb.addEventListener('change', (e) => {
        builderClosedByCode[cb.getAttribute('data-cb-closed')] = e.target.checked;
        draw();
      });
    });

    container.querySelectorAll('[data-cb-pt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const num = Number(btn.getAttribute('data-cb-pt'));
        if (builderExcludedPts.has(num)) builderExcludedPts.delete(num);
        else builderExcludedPts.add(num);
        draw();
      });
    });

    container.querySelectorAll('[data-cb-include-all]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-cb-include-all');
        const g = codeGroups.find((x) => x.key === key);
        if (g) {
          for (const n of g.pointNumbers) builderExcludedPts.delete(n);
        }
        draw();
      });
    });

    const toggleManualPoint = (num, codeKey) => {
      if (builderConnectMode === 'combined') {
        const idx = builderManualCombinedSeq.indexOf(num);
        if (idx >= 0) builderManualCombinedSeq.splice(idx, 1);
        else builderManualCombinedSeq.push(num);
      } else {
        const seq = Array.isArray(builderManualSeqByCode[codeKey])
          ? [...builderManualSeqByCode[codeKey]]
          : [];
        const idx = seq.indexOf(num);
        if (idx >= 0) seq.splice(idx, 1);
        else seq.push(num);
        builderManualSeqByCode[codeKey] = seq;
      }
      draw();
    };

    container.querySelectorAll('[data-cb-manual-pt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const num = Number(btn.getAttribute('data-cb-manual-pt'));
        const codeKey = btn.getAttribute('data-cb-code');
        toggleManualPoint(num, codeKey);
      });
    });

    container.querySelectorAll('[data-cb-clear-manual]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-cb-clear-manual');
        builderManualSeqByCode[key] = [];
        draw();
      });
    });

    container.querySelector('#cb-clear-combined-manual')?.addEventListener('click', () => {
      builderManualCombinedSeq = [];
      draw();
    });

    container.querySelector('#cb-combined-name')?.addEventListener('input', (e) => {
      builderCombinedName = e.target.value;
      const titleEl = container.querySelector('.cb-spec-title strong');
      if (titleEl) {
        titleEl.textContent = builderCombinedName.trim() || `${builderSelectedArray.slice(0, 3).join(' + ')} Combined`;
      }
    });

    container.querySelector('#cb-combined-layer')?.addEventListener('change', (e) => {
      builderCombinedLayer = e.target.value;
      draw();
    });

    container.querySelector('#cb-open-cad')?.addEventListener('click', () => {
      openViewer(null, {
        isolateCodes: Array.from(builderSelectedCodes),
        codeMode: codeGroupMode,
        connectMode: true
      });
    });

    container.querySelector('#cb-create-btn')?.addEventListener('click', () => {
      const finalRes = buildLineworkSpecsFromCodes(pts, Array.from(builderSelectedCodes), {
        mode: codeGroupMode,
        connectMode: builderConnectMode,
        orderMode: builderOrderMode,
        closed: builderClosedAll,
        closedByCode: builderClosedByCode,
        nameByCode: builderNameByCode,
        layerByCode: builderLayerByCode,
        combinedName: builderCombinedName,
        combinedLayer: builderCombinedLayer,
        excludePointNumbers: builderExcludedPts,
        customSequenceByCode: builderManualSeqByCode,
        customCombinedSequence: builderManualCombinedSeq
      });
      if (finalRes.specs.length === 0) return;

      const created = store.addLineworkBatch(
        finalRes.specs.map((s) => ({
          name: s.name,
          layer: s.layer,
          closed: s.closed,
          pointNumbers: s.pointNumbers
        }))
      );
      toast(`Created ${created.length} linework string${created.length === 1 ? '' : 's'}`);
      builderManualSeqByCode = {};
      builderManualCombinedSeq = [];
      subTab = 'linework';
      draw();
    });

    // Draw preview canvas & support pan, wheel zoom, corner zoom controls, and point tap
    const previewCanvas = container.querySelector('#cb-preview-canvas');
    if (previewCanvas) {
      const redrawCbPreview = () => renderPreviewCanvas(previewCanvas, project, codeGroups, builderResult.specs);
      requestAnimationFrame(redrawCbPreview);
      bindPreviewCanvasNavigation(previewCanvas, cbPreviewCam, redrawCbPreview, (x, y) => {
        const hitPoints = previewCanvas._hitPoints || [];
        if (hitPoints.length === 0) return;
        let best = null;
        let bestDist = 16;
        for (const hp of hitPoints) {
          const d = Math.hypot(hp.x - x, hp.y - y);
          if (d <= bestDist) {
            bestDist = d;
            best = hp;
          }
        }
        if (!best) return;
        if (!builderSelectedCodes.has(best.codeKey)) {
          builderSelectedCodes.add(best.codeKey);
          draw();
          return;
        }
        if (builderOrderMode === 'manual') {
          toggleManualPoint(best.number, best.codeKey);
        } else {
          if (builderExcludedPts.has(best.number)) builderExcludedPts.delete(best.number);
          else builderExcludedPts.add(best.number);
          draw();
        }
      });

      const cbZoomCtrl = container.querySelector('#cb-zoom-controls');
      cbZoomCtrl?.addEventListener('pointerdown', (e) => e.stopPropagation());
      container.querySelector('#cb-zoom-in')?.addEventListener('click', (e) => {
        e.stopPropagation();
        cbPreviewCam.zoom = Math.min(cbPreviewCam.zoom * 1.35, 25);
        redrawCbPreview();
      });
      container.querySelector('#cb-zoom-out')?.addEventListener('click', (e) => {
        e.stopPropagation();
        cbPreviewCam.zoom = Math.max(cbPreviewCam.zoom / 1.35, 0.25);
        redrawCbPreview();
      });
      container.querySelector('#cb-zoom-fit')?.addEventListener('click', (e) => {
        e.stopPropagation();
        cbPreviewCam.zoom = 1;
        cbPreviewCam.panE = 0;
        cbPreviewCam.panN = 0;
        redrawCbPreview();
      });
    }

    // --- Smart Auto-Connect Review & Learning bindings ---
    const openReviewForCode = (baseCode) => {
      const target = unfamiliarQueue.find((u) => u.baseCode === baseCode);
      if (target) {
        smartReviewOpen = true;
        smartReviewCode = target.baseCode;
        smartReviewDraft = createReviewDraftForUnfamiliar(target);
        smartHighlightCode = target.baseCode;
        draw();
        return;
      }
      const existing = learnedCodes.find((c) => c.code === baseCode);
      if (existing) {
        smartReviewOpen = true;
        smartReviewCode = existing.code;
        smartReviewDraft = createReviewDraftForLearned(existing);
        smartHighlightCode = existing.code;
        draw();
      }
    };

    const startUnfamiliarReview = () => {
      const next = unfamiliarQueue.find((u) => !smartReviewSkippedCodes.has(u.baseCode)) || unfamiliarQueue[0];
      if (!next) {
        toast('No unfamiliar codes left to review');
        return;
      }
      smartReviewOpen = true;
      smartReviewCode = next.baseCode;
      smartReviewDraft = createReviewDraftForUnfamiliar(next);
      smartHighlightCode = next.baseCode;
      draw();
    };

    container.querySelector('#sm-open-review')?.addEventListener('click', startUnfamiliarReview);
    container.querySelector('#sm-start-review')?.addEventListener('click', startUnfamiliarReview);

    // --- Civil Engineering & Land Surveying AI handlers ---
    const applySingleAIAction = (act) => {
      if (!act) return false;
      if (act.type === 'enable_proposal') {
        smartDisabledProposalIds.delete(act.proposalId);
        return true;
      }
      if (act.type === 'disable_proposal') {
        smartDisabledProposalIds.add(act.proposalId);
        return true;
      }
      if (act.type === 'rename_proposal') {
        smartNameOverrides[act.proposalId] = act.name;
        return true;
      }
      if (act.type === 'set_layer') {
        smartLayerOverrides[act.proposalId] = act.layer;
        return true;
      }
      if (act.type === 'set_closed') {
        smartClosedOverrides[act.proposalId] = Boolean(act.closed);
        return true;
      }
      if (act.type === 'force_code') {
        smartExcludeCodes.delete(act.codeKey);
        smartForceCodes.add(act.codeKey);
        return true;
      }
      if (act.type === 'exclude_code') {
        smartForceCodes.delete(act.codeKey);
        smartExcludeCodes.add(act.codeKey);
        return true;
      }
      if (act.type === 'learn_code') {
        store.learnCode({
          code: act.code,
          categoryId: act.categoryId,
          label: act.codeLabel || '',
          layer: act.layer || FEATURE_CATEGORIES[act.categoryId]?.layer || 'Topo',
          closed: typeof act.closed === 'boolean' ? act.closed : null,
          splitParallel: typeof act.splitParallel === 'boolean' ? act.splitParallel : null
        });
        return true;
      }
      if (act.type === 'set_option') {
        if (act.option === 'splitParallel') smartSplitParallel = Boolean(act.value);
        else if (act.option === 'splitGaps') smartSplitGaps = Boolean(act.value);
        else if (act.option === 'gapSensitivity') smartGapSensitivity = act.value;
        else if (act.option === 'autoClose') smartAutoClose = Boolean(act.value);
        else if (act.option === 'uncrossPolygons') smartUncrossPolygons = Boolean(act.value);
        else if (act.option === 'createCenterlines') smartCreateCenterlines = Boolean(act.value);
        else if (act.option === 'showCenterlines') smartShowCenterlines = Boolean(act.value);
        return true;
      }
      if (act.type === 'set_prompt') {
        smartPrompt = act.prompt || '';
        resetSmartSelections();
        return true;
      }
      return false;
    };

    const runAIQuery = async (questionText) => {
      const qText = String(questionText || '').trim();
      if (!qText || smartAIBusy) return;
      smartAIOpen = true;
      smartAIInput = '';
      smartAIMessages.push({
        id: `smai_${smartAIMsgSeq++}`,
        role: 'user',
        text: qText
      });
      smartAIBusy = true;
      draw();

      const history = smartAIMessages
        .filter((m) => m.role === 'user' || m.role === 'ai')
        .slice(0, -1)
        .map((m) => ({
          role: m.role === 'ai' ? 'assistant' : 'user',
          content: m.role === 'ai' ? (m.result?.summary || m.text || '') : m.text
        }));

      try {
        const res = await requestCivilLineworkAI({
          question: qText,
          points: pts,
          smartResult,
          options: {
            prompt: smartPrompt,
            splitParallel: smartSplitParallel,
            splitGaps: smartSplitGaps,
            gapSensitivity: smartGapSensitivity,
            autoClose: smartAutoClose,
            uncrossPolygons: smartUncrossPolygons,
            createCenterlines: smartCreateCenterlines,
            learnedCodes
          },
          config: store.getDitfaConfig(),
          history,
          forceOffline: smartAIForceOffline
        });
        smartAIMessages.push({
          id: `smai_${smartAIMsgSeq++}`,
          role: 'ai',
          text: res.summary || '',
          result: res,
          appliedIds: new Set()
        });
      } finally {
        smartAIBusy = false;
        if (destroyed) return;
        draw();
        const stream = container.querySelector('#sm-ai-stream');
        if (stream) stream.scrollTop = stream.scrollHeight;
      }
    };

    container.querySelector('#sm-toggle-ai')?.addEventListener('click', () => {
      smartAIOpen = !smartAIOpen;
      draw();
    });
    container.querySelector('#sm-ai-close')?.addEventListener('click', () => {
      smartAIOpen = false;
      draw();
    });
    container.querySelector('#sm-ai-settings-btn')?.addEventListener('click', () => {
      smartAISettingsOpen = !smartAISettingsOpen;
      draw();
    });
    container.querySelector('#sm-ai-clear')?.addEventListener('click', () => {
      smartAIMessages = [];
      draw();
    });
    container.querySelector('#sm-ai-copy-ctx')?.addEventListener('click', async () => {
      const packet = formatContextPacketMarkdown(
        buildLineworkAIContext(pts, smartResult, {
          prompt: smartPrompt,
          splitParallel: smartSplitParallel,
          splitGaps: smartSplitGaps,
          gapSensitivity: smartGapSensitivity,
          autoClose: smartAutoClose,
          uncrossPolygons: smartUncrossPolygons,
          createCenterlines: smartCreateCenterlines,
          learnedCodes
        })
      );
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(packet);
          toast('Copied Civil/Survey AI context packet to clipboard');
        } else {
          toast('Clipboard unavailable in this browser');
        }
      } catch {
        toast('Could not copy to clipboard');
      }
    });
    container.querySelector('#sm-ai-force-offline')?.addEventListener('change', (e) => {
      smartAIForceOffline = Boolean(e.target.checked);
      draw();
    });
    container.querySelector('#sm-ai-save-cfg')?.addEventListener('click', () => {
      const gw = container.querySelector('#sm-ai-gateway')?.value || '';
      const mdl = container.querySelector('#sm-ai-model')?.value || '';
      const key = container.querySelector('#sm-ai-key')?.value || '';
      store.updateDitfaConfig({
        gatewayUrl: gw.trim(),
        model: mdl.trim(),
        apiKey: key.trim()
      });
      smartAISettingsOpen = false;
      toast(gw.trim() ? 'Saved LLM Gateway settings for Civil/Survey AI' : 'Switched to Offline PE/PLS Engine');
      draw();
    });
    container.querySelector('#sm-ai-input')?.addEventListener('input', (e) => {
      smartAIInput = e.target.value;
    });
    container.querySelector('#sm-ai-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      runAIQuery(smartAIInput || 'Audit all proposed linework and recommend improvements.');
    });
    container.querySelectorAll('[data-sm-ai-quick]').forEach((btn) => {
      btn.addEventListener('click', () => runAIQuery(btn.getAttribute('data-sm-ai-quick')));
    });
    container.querySelectorAll('[data-sm-ai-apply]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [msgId, actId] = (btn.getAttribute('data-sm-ai-apply') || '').split('|');
        const msg = smartAIMessages.find((m) => m.id === msgId);
        const act = msg?.result?.actions?.find((a) => a.id === actId);
        if (act && applySingleAIAction(act)) {
          msg.appliedIds.add(act.id);
          toast(`Applied: ${act.label}`);
          draw();
        }
      });
    });
    container.querySelectorAll('[data-sm-ai-apply-all]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const msgId = btn.getAttribute('data-sm-ai-apply-all');
        const msg = smartAIMessages.find((m) => m.id === msgId);
        if (!msg?.result?.actions) return;
        let count = 0;
        const learnBatch = [];
        for (const act of msg.result.actions) {
          if (msg.appliedIds.has(act.id)) continue;
          if (act.type === 'learn_code') {
            learnBatch.push({
              code: act.code,
              categoryId: act.categoryId,
              label: act.codeLabel || '',
              layer: act.layer || FEATURE_CATEGORIES[act.categoryId]?.layer || 'Topo',
              closed: typeof act.closed === 'boolean' ? act.closed : null,
              splitParallel: typeof act.splitParallel === 'boolean' ? act.splitParallel : null
            });
            msg.appliedIds.add(act.id);
            count++;
          } else if (applySingleAIAction(act)) {
            msg.appliedIds.add(act.id);
            count++;
          }
        }
        if (learnBatch.length > 0) {
          store.learnCodesBatch(learnBatch);
        }
        toast(`Applied ${count} AI recommendation${count === 1 ? '' : 's'}`);
        draw();
      });
    });
    container.querySelector('#sm-toggle-learned')?.addEventListener('click', () => {
      smartLearnedPanelOpen = !smartLearnedPanelOpen;
      draw();
    });
    container.querySelector('#sm-close-learned')?.addEventListener('click', () => {
      smartLearnedPanelOpen = false;
      draw();
    });
    container.querySelector('#sm-new-learned')?.addEventListener('click', () => {
      smartReviewOpen = true;
      smartReviewCode = null;
      smartReviewDraft = createBlankReviewDraft();
      smartHighlightCode = null;
      draw();
    });
    container.querySelector('#sm-close-review')?.addEventListener('click', () => {
      smartReviewOpen = false;
      smartReviewCode = null;
      smartReviewDraft = null;
      smartHighlightCode = null;
      draw();
    });

    container.querySelectorAll('[data-sm-review-code]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openReviewForCode(btn.getAttribute('data-sm-review-code'));
      });
    });

    container.querySelectorAll('[data-sm-queue]').forEach((btn) => {
      const code = btn.getAttribute('data-sm-queue');
      btn.addEventListener('click', () => openReviewForCode(code));
      btn.addEventListener('mouseenter', () => {
        smartHighlightCode = code;
        const c = container.querySelector('#sm-preview-canvas');
        if (c) renderSmartPreviewCanvas(c, project, smartResult);
      });
      btn.addEventListener('mouseleave', () => {
        smartHighlightCode = smartReviewOpen && smartReviewDraft?.code ? smartReviewDraft.code : null;
        const c = container.querySelector('#sm-preview-canvas');
        if (c) renderSmartPreviewCanvas(c, project, smartResult);
      });
    });

    container.querySelector('#sm-rev-code-input')?.addEventListener('input', (e) => {
      if (smartReviewDraft) {
        smartReviewDraft.code = e.target.value.toUpperCase();
      }
    });

    container.querySelectorAll('[data-sm-rev-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!smartReviewDraft) return;
        const nextCatId = btn.getAttribute('data-sm-rev-cat');
        const nextCat = FEATURE_CATEGORIES[nextCatId];
        if (!nextCat) return;
        smartReviewDraft.categoryId = nextCatId;
        smartReviewDraft.layer = nextCat.layer;
        if (nextCatId === 'point-only') {
          smartReviewDraft.closed = null;
          smartReviewDraft.splitParallel = null;
        }
        draw();
      });
    });

    container.querySelector('#sm-rev-label')?.addEventListener('input', (e) => {
      if (smartReviewDraft) smartReviewDraft.label = e.target.value;
    });
    container.querySelector('#sm-rev-layer')?.addEventListener('change', (e) => {
      if (smartReviewDraft) smartReviewDraft.layer = e.target.value;
    });
    container.querySelector('#sm-rev-closed')?.addEventListener('change', (e) => {
      if (!smartReviewDraft) return;
      smartReviewDraft.closed = e.target.value === 'true' ? true : e.target.value === 'false' ? false : null;
    });
    container.querySelector('#sm-rev-parallel')?.addEventListener('change', (e) => {
      if (!smartReviewDraft) return;
      smartReviewDraft.splitParallel = e.target.value === 'true' ? true : e.target.value === 'false' ? false : null;
    });

    container.querySelector('#sm-rev-prev')?.addEventListener('click', () => {
      if (unfamiliarQueue.length === 0) return;
      const curIdx = unfamiliarQueue.findIndex((u) => u.baseCode === smartReviewCode);
      const prevIdx = curIdx > 0 ? curIdx - 1 : unfamiliarQueue.length - 1;
      openReviewForCode(unfamiliarQueue[prevIdx].baseCode);
    });

    container.querySelector('#sm-rev-skip')?.addEventListener('click', () => {
      if (!smartReviewCode || unfamiliarQueue.length === 0) return;
      smartReviewSkippedCodes.add(smartReviewCode);
      const curIdx = unfamiliarQueue.findIndex((u) => u.baseCode === smartReviewCode);
      const next = unfamiliarQueue[(curIdx + 1) % unfamiliarQueue.length];
      openReviewForCode(next.baseCode);
    });

    container.querySelector('#sm-rev-save')?.addEventListener('click', () => {
      if (!smartReviewDraft) return;
      const normalizedKey = normalizeLearnedCodeKey(smartReviewDraft.code) || String(smartReviewDraft.code || '').trim().toUpperCase();
      if (!normalizedKey) {
        toast('Enter a survey code to teach Smart Connect');
        return;
      }
      const cat = FEATURE_CATEGORIES[smartReviewDraft.categoryId] || FEATURE_CATEGORIES.generic;
      const wasEditing = Boolean(smartReviewDraft.isEditingExisting);
      const wasManualNew = Boolean(smartReviewDraft.isManualNew);
      const curIdx = unfamiliarQueue.findIndex((u) => u.baseCode === normalizedKey);
      const nextCandidates = unfamiliarQueue.filter((u) => u.baseCode !== normalizedKey);

      store.learnCode({
        code: normalizedKey,
        categoryId: cat.id,
        label: smartReviewDraft.label,
        layer: smartReviewDraft.layer || cat.layer,
        closed: cat.id === 'point-only' ? null : smartReviewDraft.closed,
        splitParallel: cat.id === 'point-only' ? null : smartReviewDraft.splitParallel,
        examples: smartReviewDraft.examples || [],
        source: wasManualNew ? 'manual' : 'review'
      });
      smartReviewSkippedCodes.delete(normalizedKey);
      smartForceCodes.delete(normalizedKey);
      smartExcludeCodes.delete(normalizedKey);
      resetSmartSelections();

      if (!wasEditing && !wasManualNew && nextCandidates.length > 0) {
        const nextUnk = nextCandidates.find((u, i) => i >= curIdx && !smartReviewSkippedCodes.has(u.baseCode))
          || nextCandidates.find((u) => !smartReviewSkippedCodes.has(u.baseCode))
          || nextCandidates[0];
        smartReviewOpen = true;
        smartReviewCode = nextUnk.baseCode;
        smartReviewDraft = createReviewDraftForUnfamiliar(nextUnk);
        smartHighlightCode = nextUnk.baseCode;
        toast(`Learned "${normalizedKey}" as ${cat.label} (${nextCandidates.length} left to review)`);
      } else {
        smartReviewOpen = false;
        smartReviewCode = null;
        smartReviewDraft = null;
        smartHighlightCode = null;
        toast(
          wasEditing
            ? `Updated learned code "${normalizedKey}" → ${cat.label}`
            : `Learned "${normalizedKey}" as ${cat.label} — Smart Connect updated`
        );
      }
      draw();
    });

    container.querySelectorAll('[data-sm-edit-learned]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const code = btn.getAttribute('data-sm-edit-learned');
        const entry = learnedCodes.find((c) => c.code === code);
        if (!entry) return;
        smartReviewOpen = true;
        smartReviewCode = entry.code;
        smartReviewDraft = createReviewDraftForLearned(entry);
        smartHighlightCode = entry.code;
        draw();
      });
    });

    container.querySelectorAll('[data-sm-forget-learned]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const code = btn.getAttribute('data-sm-forget-learned');
        if (store.forgetLearnedCode(code)) {
          if (smartReviewDraft?.code === code && smartReviewDraft?.isEditingExisting) {
            smartReviewOpen = false;
            smartReviewCode = null;
            smartReviewDraft = null;
            smartHighlightCode = null;
          }
          resetSmartSelections();
          toast(`Forgot learned code "${code}"`);
          draw();
        }
      });
    });

    // --- Smart Auto-Connect Reasoner bindings ---
    container.querySelector('#sm-only-iso')?.addEventListener('change', (e) => {
      smartOnlyIsolated = e.target.checked;
      resetSmartSelections();
      draw();
    });

    container.querySelector('#sm-select-all')?.addEventListener('click', () => {
      smartDisabledProposalIds = new Set();
      draw();
    });

    container.querySelector('#sm-clear-sel')?.addEventListener('click', () => {
      smartDisabledProposalIds = new Set(smartResult.proposals.map((p) => p.id));
      draw();
    });

    const smPromptInput = container.querySelector('#sm-prompt');
    smPromptInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        smartPrompt = e.target.value;
        resetSmartSelections();
        draw();
      }
    });
    smPromptInput?.addEventListener('change', (e) => {
      smartPrompt = e.target.value;
    });

    container.querySelector('#sm-rerun')?.addEventListener('click', () => {
      if (smPromptInput) smartPrompt = smPromptInput.value;
      resetSmartSelections();
      draw();
    });

    container.querySelectorAll('[data-sm-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        smartPrompt = btn.getAttribute('data-sm-preset') || '';
        resetSmartSelections();
        draw();
      });
    });

    container.querySelector('#sm-split-parallel')?.addEventListener('change', (e) => {
      smartSplitParallel = e.target.checked;
      resetSmartSelections();
      draw();
    });

    container.querySelector('#sm-split-gaps')?.addEventListener('change', (e) => {
      smartSplitGaps = e.target.checked;
      resetSmartSelections();
      draw();
    });

    container.querySelector('#sm-gap-sens')?.addEventListener('change', (e) => {
      smartGapSensitivity = e.target.value;
      resetSmartSelections();
      draw();
    });

    container.querySelector('#sm-auto-close')?.addEventListener('change', (e) => {
      smartAutoClose = e.target.checked;
      resetSmartSelections();
      draw();
    });

    container.querySelector('#sm-uncross')?.addEventListener('change', (e) => {
      smartUncrossPolygons = e.target.checked;
      resetSmartSelections();
      draw();
    });

    container.querySelector('#sm-show-cl')?.addEventListener('change', (e) => {
      smartShowCenterlines = e.target.checked;
      draw();
    });

    container.querySelector('#sm-create-cl')?.addEventListener('change', (e) => {
      smartCreateCenterlines = e.target.checked;
      draw();
    });

    container.querySelectorAll('[data-sm-toggle]').forEach((cb) => {
      cb.addEventListener('change', (e) => {
        const id = cb.getAttribute('data-sm-toggle');
        if (e.target.checked) smartDisabledProposalIds.delete(id);
        else smartDisabledProposalIds.add(id);
        draw();
      });
    });

    container.querySelectorAll('[data-sm-name]').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const id = inp.getAttribute('data-sm-name');
        smartNameOverrides[id] = e.target.value;
        const card = container.querySelector(`[data-sm-card="${id}"]`);
        const strong = card?.querySelector('.smart-prop-title strong');
        const prop = smartResult.proposals.find((p) => p.id === id);
        if (strong && prop) {
          strong.textContent = `${prop.categoryIcon} ${e.target.value.trim() || prop.name}`;
        }
      });
    });

    container.querySelectorAll('[data-sm-layer]').forEach((sel) => {
      sel.addEventListener('change', (e) => {
        smartLayerOverrides[sel.getAttribute('data-sm-layer')] = e.target.value;
      });
    });

    container.querySelectorAll('[data-sm-closed]').forEach((cb) => {
      cb.addEventListener('change', (e) => {
        smartClosedOverrides[cb.getAttribute('data-sm-closed')] = e.target.checked;
        draw();
      });
    });

    container.querySelectorAll('[data-sm-force]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-sm-force');
        smartForceCodes.add(key);
        smartExcludeCodes.delete(key);
        resetSmartSelections();
        draw();
        toast(`Included "${key}" in Smart Connect`);
      });
    });

    const smartCanvas = container.querySelector('#sm-preview-canvas');
    if (smartCanvas) {
      const redrawSmPreview = () => renderSmartPreviewCanvas(smartCanvas, project, smartResult);
      requestAnimationFrame(redrawSmPreview);
      bindPreviewCanvasNavigation(smartCanvas, smPreviewCam, redrawSmPreview);

      const smZoomCtrl = container.querySelector('#sm-zoom-controls');
      smZoomCtrl?.addEventListener('pointerdown', (e) => e.stopPropagation());
      container.querySelector('#sm-zoom-in')?.addEventListener('click', (e) => {
        e.stopPropagation();
        smPreviewCam.zoom = Math.min(smPreviewCam.zoom * 1.35, 25);
        redrawSmPreview();
      });
      container.querySelector('#sm-zoom-out')?.addEventListener('click', (e) => {
        e.stopPropagation();
        smPreviewCam.zoom = Math.max(smPreviewCam.zoom / 1.35, 0.25);
        redrawSmPreview();
      });
      container.querySelector('#sm-zoom-fit')?.addEventListener('click', (e) => {
        e.stopPropagation();
        smPreviewCam.zoom = 1;
        smPreviewCam.panE = 0;
        smPreviewCam.panN = 0;
        redrawSmPreview();
      });
    }

    let smartHoverRaf = null;
    const scheduleSmartHoverDraw = () => {
      if (destroyed || !smartCanvas || smartHoverRaf !== null) return;
      smartHoverRaf = requestAnimationFrame(() => {
        smartHoverRaf = null;
        if (!destroyed && smartCanvas.isConnected) {
          renderSmartPreviewCanvas(smartCanvas, project, smartResult);
        }
      });
    };
    container.querySelectorAll('[data-sm-card]').forEach((card) => {
      const id = card.getAttribute('data-sm-card');
      card.addEventListener('mouseenter', () => {
        if (smartHoverProposalId === id) return;
        smartHoverProposalId = id;
        scheduleSmartHoverDraw();
      });
      card.addEventListener('mouseleave', () => {
        if (smartHoverProposalId === id) {
          smartHoverProposalId = null;
          scheduleSmartHoverDraw();
        }
      });
    });

    container.querySelector('#sm-open-cad')?.addEventListener('click', () => {
      const iso = smartOnlyIsolated && isolatedCodes.size > 0 ? Array.from(isolatedCodes) : null;
      openViewer(null, { isolateCodes: iso, codeMode: codeGroupMode, connectMode: true });
    });

    container.querySelector('#sm-create-btn')?.addEventListener('click', () => {
      const chosen = smartResult.proposals.filter((p) => !smartDisabledProposalIds.has(p.id));
      if (chosen.length === 0) return;

      const items = chosen.map((prop) => {
        const name = (smartNameOverrides[prop.id] !== undefined ? smartNameOverrides[prop.id] : prop.name).trim() || prop.name;
        const layer = smartLayerOverrides[prop.id] || prop.layer;
        const closed = smartClosedOverrides[prop.id] !== undefined ? Boolean(smartClosedOverrides[prop.id]) : prop.closed;
        return {
          name,
          layer,
          closed: closed && prop.pointNumbers.length >= 3,
          pointNumbers: prop.pointNumbers
        };
      });

      let clCreated = 0;
      if (smartCreateCenterlines && smartCorridors.length > 0) {
        let nextNum = store.getNextPointNumber();
        const newPts = [];
        const clLinework = [];

        for (const cor of smartCorridors) {
          const clNums = [];
          for (const cp of cor.centerlinePoints) {
            newPts.push({
              number: nextNum,
              northing: Number(cp.northing.toFixed(3)),
              easting: Number(cp.easting.toFixed(3)),
              elevation: Number((cp.elevation || 0).toFixed(3)),
              code: cor.suggestedCode || 'CL',
              layer: cor.layer || 'Road'
            });
            clNums.push(nextNum);
            nextNum++;
          }
          if (clNums.length >= 2) {
            clLinework.push({
              name: `${cor.suggestedCode} (${cor.widthFt.toFixed(1)} ft)`,
              layer: cor.layer || 'Road',
              closed: false,
              pointNumbers: clNums
            });
            clCreated++;
          }
        }

        if (newPts.length > 0) {
          store.bulkImportData({ points: newPts, linework: [...items, ...clLinework] });
        } else {
          store.addLineworkBatch(items);
        }
      } else {
        store.addLineworkBatch(items);
      }

      toast(
        clCreated > 0
          ? `Created ${items.length} linework + ${clCreated} centerline${clCreated === 1 ? '' : 's'}`
          : `Created ${items.length} reasoned linework string${items.length === 1 ? '' : 's'}`
      );
      resetSmartSelections();
      smartCreateCenterlines = false;
      subTab = 'linework';
      draw();
    });

    // --- Linework tab actions ---
    container.querySelector('#lp-goto-smart')?.addEventListener('click', () => {
      subTab = 'smart';
      draw();
    });

    container.querySelector('#lp-goto-by-code')?.addEventListener('click', () => {
      subTab = 'by-code';
      draw();
    });

    container.querySelector('#lp-add-lw-btn')?.addEventListener('click', () => {
      if (lwFormOpen && !editingLwId) lwFormOpen = false;
      else {
        editingLwId = null;
        lwDraftPoints = [];
        lwPickerCodeFilter = '';
        lwFormOpen = true;
      }
      draw();
    });
    container.querySelector('#lp-lw-cancel')?.addEventListener('click', () => {
      lwFormOpen = false;
      editingLwId = null;
      lwDraftPoints = [];
      lwPickerCodeFilter = '';
      draw();
    });
    container.querySelector('#lw-clear-seq')?.addEventListener('click', () => {
      lwDraftPoints = [];
      draw();
    });
    container.querySelector('#lw-add-shown')?.addEventListener('click', () => {
      for (const p of lwPickerPts) {
        const num = Number(p.number);
        if (!lwDraftPoints.includes(num)) lwDraftPoints.push(num);
      }
      draw();
    });
    container.querySelectorAll('[data-lw-code-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        lwPickerCodeFilter = btn.getAttribute('data-lw-code-filter') || '';
        draw();
      });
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
      lwPickerCodeFilter = '';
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
        lwPickerCodeFilter = '';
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

  const clearCanvasSizes = () => {
    const c1 = container.querySelector('#cb-preview-canvas');
    const c2 = container.querySelector('#sm-preview-canvas');
    if (c1) c1._cachedSize = null;
    if (c2) c2._cachedSize = null;
  };
  window.addEventListener('resize', clearCanvasSizes);

  draw();

  return () => {
    destroyed = true;
    window.removeEventListener('resize', clearCanvasSizes);
    if (searchDebounceTimer) {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
  };
}
