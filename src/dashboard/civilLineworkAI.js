/**
 * Civil Engineering & Land Surveying AI integration for Smart Connect linework.
 *
 * Works in two seamless modes:
 *  1. Offline PE/PLS Reasoning Engine (default, 100% offline, zero API key):
 *     Audits Smart Connect proposals, skipped codes, design associations, and
 *     engineering warnings to answer natural-language questions and emit
 *     validated, one-click applyable linework actions.
 *  2. Connected LLM Gateway (optional, OpenAI-compatible / Ollama / LM Studio /
 *     local or remote HTTPS endpoint using store.getDitfaConfig()):
 *     Sends a compact, grounded engineering packet with strict JSON action
 *     schema and automatically falls back to the offline engine if unreachable.
 *
 * Pure ESM with zero DOM dependencies.
 */

import { FEATURE_CATEGORIES } from './lineworkReasoner.js';
import { CIVIL_DESIGN_STANDARDS } from './civilDesignRules.js';

export const ALLOWED_LAYERS = ['Road', 'Boundary', 'Utility', 'Topo', 'Control'];
export const ALLOWED_GAP_SENSITIVITIES = ['tight', 'balanced', 'loose'];
export const ALLOWED_OPTION_KEYS = new Set([
  'splitParallel',
  'splitGaps',
  'gapSensitivity',
  'autoClose',
  'uncrossPolygons',
  'createCenterlines',
  'showCenterlines'
]);

export const CIVIL_AI_QUICK_PROMPTS = [
  { id: 'audit', label: 'Audit & Recommend', prompt: 'Audit all proposed linework and recommend the best civil/survey improvements.' },
  { id: 'roads-curbs', label: 'Curbs & Roads', prompt: 'Check road widths, crown, intersections, and curb & gutter reveal assemblies.' },
  { id: 'sidewalks-ada', label: 'Sidewalks & ADA', prompt: 'Check sidewalk design (attached vs detached) and ADA cross/running slopes.' },
  { id: 'crosswalks', label: 'Crosswalks', prompt: 'Check crosswalk widths, road perpendicularity, and curb ramp tie-ins.' },
  { id: 'fences-gates', label: 'Fences & Gates', prompt: 'Check fences, gate breaks, property line offsets, building tie-ins, and walls.' },
  { id: 'unknowns', label: 'Suggest Unknown Codes', prompt: 'Analyze all unfamiliar codes and suggest what each one means to learn.' }
];

export const CIVIL_SURVEY_SYSTEM_PROMPT = `You are a licensed Professional Land Surveyor (PLS) and Civil Engineer (PE) embedded inside JSI FieldOps Smart Connect.
Your job is to review surveyed point codes, proposed linework, skipped codes, and civil design associations (AASHTO roads, municipal curb & gutter, ADA/PROWAG sidewalks & curb ramps, MUTCD crosswalks, fencing/gates/boundaries, utilities, and drainage) and help decide what makes the most engineering sense for creating clean CAD linework.

Rules:
- Only cite point numbers, proposal IDs, code keys, widths, slopes, and elevations present in the provided SITE_CONTEXT JSON. Never invent coordinates or point numbers.
- Explain your reasoning concisely in plain surveying/engineering terms.
- Return a single JSON object (no extra prose outside JSON) with this exact shape:
{
  "summary": "2-4 sentence executive engineering review answering the user's question.",
  "findings": [
    { "severity": "info|warn|good", "title": "Short title", "detail": "Concise explanation referencing exact codes/pts/numbers." }
  ],
  "actions": [
    // Only include actions that genuinely improve the linework. Supported types:
    // { "type": "enable_proposal", "proposalId": "rprop_1", "reason": "..." }
    // { "type": "disable_proposal", "proposalId": "rprop_1", "reason": "..." }
    // { "type": "rename_proposal", "proposalId": "rprop_1", "name": "New Name", "reason": "..." }
    // { "type": "set_layer", "proposalId": "rprop_1", "layer": "Road|Boundary|Utility|Topo|Control", "reason": "..." }
    // { "type": "set_closed", "proposalId": "rprop_1", "closed": true|false, "reason": "..." }
    // { "type": "force_code", "codeKey": "CODE", "reason": "..." }
    // { "type": "exclude_code", "codeKey": "CODE", "reason": "..." }
    // { "type": "learn_code", "code": "BASE", "categoryId": "road|sidewalk|crosswalk|building|boundary|fence|utility|drainage|point-only|generic", "label": "Friendly meaning", "layer": "Road|Boundary|Utility|Topo|Control", "closed": null|true|false, "splitParallel": null|true|false, "reason": "..." }
    // { "type": "set_option", "option": "splitParallel|splitGaps|gapSensitivity|autoClose|uncrossPolygons|createCenterlines|showCenterlines", "value": true|false|"tight"|"balanced"|"loose", "reason": "..." }
    // { "type": "set_prompt", "prompt": "plain English Smart Connect goal", "reason": "..." }
  ]
}`;

// =========================================================
// Context Serialization (Grounded Site Packet)
// =========================================================

export function buildLineworkAIContext(points = [], smartResult = {}, options = {}) {
  const pts = Array.isArray(points) ? points : [];
  const proposals = Array.isArray(smartResult?.proposals) ? smartResult.proposals : [];
  const skipped = Array.isArray(smartResult?.skipped) ? smartResult.skipped : [];
  const designAssociations = Array.isArray(smartResult?.designAssociations)
    ? smartResult.designAssociations
    : (smartResult?.insights || []).filter((i) => !['corridor', 'context', 'junction'].includes(i.type));
  const unfamiliarCodes = Array.isArray(smartResult?.unfamiliarCodes) ? smartResult.unfamiliarCodes : [];
  const learnedCodes = Array.isArray(options.learnedCodes) ? options.learnedCodes : [];

  let bounds = null;
  if (pts.length > 0) {
    const ns = pts.map((p) => Number(p.northing)).filter(Number.isFinite);
    const es = pts.map((p) => Number(p.easting)).filter(Number.isFinite);
    const zs = pts.map((p) => Number(p.elevation || 0)).filter(Number.isFinite);
    if (ns.length && es.length) {
      bounds = {
        minN: round(Math.min(...ns), 2),
        maxN: round(Math.max(...ns), 2),
        minE: round(Math.min(...es), 2),
        maxE: round(Math.max(...es), 2),
        minZ: zs.length ? round(Math.min(...zs), 2) : null,
        maxZ: zs.length ? round(Math.max(...zs), 2) : null
      };
    }
  }

  return {
    pointCount: pts.length,
    bounds,
    activeOptions: {
      prompt: options.prompt || smartResult?.intent?.raw || '',
      splitParallel: options.splitParallel !== false,
      splitGaps: options.splitGaps !== false,
      gapSensitivity: options.gapSensitivity || 'balanced',
      autoClose: options.autoClose !== false,
      uncrossPolygons: options.uncrossPolygons !== false,
      createCenterlines: Boolean(options.createCenterlines)
    },
    summary: smartResult?.summary || {},
    proposals: proposals.slice(0, 60).map((p) => ({
      id: p.id,
      codeKey: p.codeKey,
      baseCode: p.baseCode,
      name: p.name,
      categoryId: p.categoryId,
      civilDomain: p.civilDomain || null,
      civilRole: p.civilRole || null,
      layer: p.layer,
      closed: Boolean(p.closed),
      pointNumbers: p.pointNumbers,
      lengthFt: round(p.length, 2),
      areaSqFt: p.area ? round(p.area.sqFt, 1) : null,
      widthFt: Number.isFinite(p.widthFt) ? round(p.widthFt, 2) : null,
      confidence: p.confidence,
      hasWarning: Boolean(p.hasWarning),
      designProfile: p.designProfile || null,
      engineeringNotes: p.engineeringNotes || [],
      engineeringWarnings: p.engineeringWarnings || [],
      reasons: p.reasons || []
    })),
    skipped: skipped.slice(0, 40).map((s) => ({
      codeKey: s.codeKey,
      baseCode: s.baseCode,
      count: s.count,
      categoryId: s.categoryId,
      categoryLabel: s.categoryLabel,
      isGateMarker: Boolean(s.isGateMarker),
      isSearchTie: Boolean(s.isSearchTie),
      isUtilityPoint: Boolean(s.isUtilityPoint),
      canForce: Boolean(s.canForce),
      reason: s.reason
    })),
    corridors: (smartResult?.insights || [])
      .filter((i) => i.type === 'corridor')
      .slice(0, 20)
      .map((i) => ({
        title: i.title,
        detail: i.detail,
        widthFt: Number.isFinite(i.widthFt) ? round(i.widthFt, 2) : null,
        suggestedCode: i.suggestedCode || null,
        sourceIds: i.sourceIds || []
      })),
    designAssociations: designAssociations.slice(0, 35).map((d) => ({
      type: d.type,
      categoryId: d.categoryId,
      title: d.title,
      detail: d.detail,
      widthFt: Number.isFinite(d.widthFt) ? round(d.widthFt, 2) : null,
      sourceIds: d.sourceIds || []
    })),
    unfamiliarCodes: unfamiliarCodes.slice(0, 25).map((u) => ({
      baseCode: u.baseCode,
      count: u.count,
      layerHint: u.layerHint || '',
      sampleDescriptions: u.sampleDescriptions || [],
      guessedCategoryId: u.guessedCategoryId,
      guessReason: u.guessReason
    })),
    learnedCodeCount: learnedCodes.length,
    standardsSummary: {
      roadCrownPct: `${CIVIL_DESIGN_STANDARDS.road.normalCrownMinPct}–${CIVIL_DESIGN_STANDARDS.road.normalCrownMaxPct}%`,
      curbBarrierRevealFt: `${CIVIL_DESIGN_STANDARDS.curb.barrierRevealMinFt}–${CIVIL_DESIGN_STANDARDS.curb.barrierRevealMaxFt} ft`,
      sidewalkAdaMaxCrossSlopePct: `${CIVIL_DESIGN_STANDARDS.sidewalk.adaMaxCrossSlopePct}%`,
      sidewalkAdaMaxRunningSlopePct: `${CIVIL_DESIGN_STANDARDS.sidewalk.adaMaxRunningSlopePct}%`,
      crosswalkMinWidthFt: '6 ft (MUTCD)'
    }
  };
}

export function formatContextPacketMarkdown(context = {}) {
  const lines = [
    '# JSI FieldOps — Smart Connect Civil/Survey AI Context',
    `- Points: ${context.pointCount || 0}`,
    `- Proposed Linework: ${(context.proposals || []).length}`,
    `- Design Associations: ${(context.designAssociations || []).length}`,
    `- Unfamiliar Codes: ${(context.unfamiliarCodes || []).length}`,
    '',
    '```json',
    JSON.stringify(context, null, 2),
    '```'
  ];
  return lines.join('\n');
}

// =========================================================
// Action Validation & LLM Response Parsing
// =========================================================

export function validateAIActions(rawActions = [], smartResult = {}) {
  if (!Array.isArray(rawActions)) return [];
  const proposalsById = new Map((smartResult?.proposals || []).map((p) => [p.id, p]));
  const skippedByKey = new Map((smartResult?.skipped || []).map((s) => [String(s.codeKey).toUpperCase(), s]));
  const validCatIds = new Set(Object.keys(FEATURE_CATEGORIES));

  const out = [];
  const seen = new Set();

  for (const a of rawActions) {
    if (!a || typeof a !== 'object') continue;
    const type = String(a.type || '').trim();
    const reason = String(a.reason || '').trim().slice(0, 260);

    if (type === 'enable_proposal' || type === 'disable_proposal') {
      const pid = String(a.proposalId || '').trim();
      if (!proposalsById.has(pid)) continue;
      const dedupeKey = `${type}|${pid}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push({
        id: `aiact_${out.length + 1}`,
        type,
        proposalId: pid,
        targetLabel: proposalsById.get(pid).name,
        label: type === 'enable_proposal' ? `Enable "${proposalsById.get(pid).name}"` : `Uncheck "${proposalsById.get(pid).name}"`,
        reason
      });
    } else if (type === 'rename_proposal') {
      const pid = String(a.proposalId || '').trim();
      const name = String(a.name || '').trim().slice(0, 80);
      if (!proposalsById.has(pid) || !name) continue;
      const cur = proposalsById.get(pid);
      if (cur.name === name) continue;
      const dedupeKey = `${type}|${pid}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push({
        id: `aiact_${out.length + 1}`,
        type,
        proposalId: pid,
        name,
        targetLabel: cur.name,
        label: `Rename "${cur.name}" → "${name}"`,
        reason
      });
    } else if (type === 'set_layer') {
      const pid = String(a.proposalId || '').trim();
      const layer = String(a.layer || '').trim();
      if (!proposalsById.has(pid) || !ALLOWED_LAYERS.includes(layer)) continue;
      const cur = proposalsById.get(pid);
      if (cur.layer === layer) continue;
      const dedupeKey = `${type}|${pid}|${layer}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push({
        id: `aiact_${out.length + 1}`,
        type,
        proposalId: pid,
        layer,
        targetLabel: cur.name,
        label: `Move "${cur.name}" to layer ${layer}`,
        reason
      });
    } else if (type === 'set_closed') {
      const pid = String(a.proposalId || '').trim();
      if (!proposalsById.has(pid) || typeof a.closed !== 'boolean') continue;
      const cur = proposalsById.get(pid);
      if (cur.closed === a.closed || (a.closed && (cur.points?.length || 0) < 3)) continue;
      const dedupeKey = `${type}|${pid}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push({
        id: `aiact_${out.length + 1}`,
        type,
        proposalId: pid,
        closed: a.closed,
        targetLabel: cur.name,
        label: a.closed ? `Close loop on "${cur.name}"` : `Keep "${cur.name}" open`,
        reason
      });
    } else if (type === 'force_code') {
      const codeKey = String(a.codeKey || '').trim().toUpperCase();
      const sk = skippedByKey.get(codeKey);
      if (!codeKey || (sk && !sk.canForce)) continue;
      const dedupeKey = `${type}|${codeKey}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push({
        id: `aiact_${out.length + 1}`,
        type,
        codeKey,
        label: `Force connect "${codeKey}"`,
        reason
      });
    } else if (type === 'exclude_code') {
      const codeKey = String(a.codeKey || '').trim().toUpperCase();
      if (!codeKey) continue;
      const dedupeKey = `${type}|${codeKey}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push({
        id: `aiact_${out.length + 1}`,
        type,
        codeKey,
        label: `Exclude "${codeKey}" from linework`,
        reason
      });
    } else if (type === 'learn_code') {
      const code = String(a.code || '').trim().toUpperCase().replace(/\s+/g, '');
      const categoryId = String(a.categoryId || '').trim();
      if (!code || !validCatIds.has(categoryId)) continue;
      const cat = FEATURE_CATEGORIES[categoryId];
      const layer = ALLOWED_LAYERS.includes(a.layer) ? a.layer : cat.layer;
      const labelText = String(a.label || '').trim().slice(0, 80);
      const closed = typeof a.closed === 'boolean' ? a.closed : null;
      const splitParallel = typeof a.splitParallel === 'boolean' ? a.splitParallel : null;
      const dedupeKey = `${type}|${code}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push({
        id: `aiact_${out.length + 1}`,
        type,
        code,
        categoryId,
        codeLabel: labelText,
        layer,
        closed,
        splitParallel,
        label: `Learn "${code}" as ${cat.label} (${layer})`,
        reason
      });
    } else if (type === 'set_option') {
      const option = String(a.option || '').trim();
      if (!ALLOWED_OPTION_KEYS.has(option)) continue;
      let val = a.value;
      if (option === 'gapSensitivity') {
        if (!ALLOWED_GAP_SENSITIVITIES.includes(val)) continue;
      } else if (typeof val !== 'boolean') {
        continue;
      }
      const dedupeKey = `${type}|${option}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const prettyName = {
        splitParallel: 'Split parallel edges',
        splitGaps: 'Split large gaps',
        gapSensitivity: 'Gap sensitivity',
        autoClose: 'Auto-close buildings & boundary',
        uncrossPolygons: 'Uncross bowties (2-opt)',
        createCenterlines: 'Create synthesized centerlines',
        showCenterlines: 'Show corridor centerlines'
      }[option] || option;
      out.push({
        id: `aiact_${out.length + 1}`,
        type,
        option,
        value: val,
        label: `${prettyName}: ${typeof val === 'boolean' ? (val ? 'ON' : 'OFF') : val}`,
        reason
      });
    } else if (type === 'set_prompt') {
      const prompt = String(a.prompt || '').trim().slice(0, 200);
      const dedupeKey = `${type}|${prompt.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push({
        id: `aiact_${out.length + 1}`,
        type,
        prompt,
        label: prompt ? `Set reasoning goal: "${prompt}"` : 'Reset reasoning goal to All Features',
        reason
      });
    }
  }

  return out;
}

export function parseAIResponseText(rawText = '', smartResult = {}) {
  const text = String(rawText || '').trim();
  if (!text) {
    return { summary: 'The AI returned an empty response.', findings: [], actions: [] };
  }

  const candidates = [];
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) candidates.push(fenceMatch[1].trim());
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(text.slice(firstBrace, lastBrace + 1));
  }
  candidates.push(text);

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand);
      if (parsed && typeof parsed === 'object') {
        const summary = String(parsed.summary || '').trim() || 'Engineering review complete.';
        const findings = Array.isArray(parsed.findings)
          ? parsed.findings
              .filter((f) => f && (f.title || f.detail))
              .slice(0, 14)
              .map((f) => ({
                severity: ['good', 'warn', 'info'].includes(f.severity) ? f.severity : 'info',
                title: String(f.title || 'Observation').trim().slice(0, 90),
                detail: String(f.detail || '').trim().slice(0, 320)
              }))
          : [];
        const actions = validateAIActions(parsed.actions || [], smartResult);
        return { summary, findings, actions };
      }
    } catch {
      // try next candidate
    }
  }

  return {
    summary: text.slice(0, 1200),
    findings: [],
    actions: []
  };
}

// =========================================================
// Built-In 100% Offline Civil / Survey AI Engine
// =========================================================

export function runOfflineCivilAI({ question = '', points = [], smartResult = {}, options = {} } = {}) {
  const q = String(question || '').trim().toLowerCase();
  const proposals = smartResult?.proposals || [];
  const skipped = smartResult?.skipped || [];
  const insights = smartResult?.insights || [];
  const designAssocs = smartResult?.designAssociations || insights.filter((i) => !['corridor', 'context', 'junction'].includes(i.type));
  const unfamiliar = smartResult?.unfamiliarCodes || [];
  const corridors = insights.filter((i) => i.type === 'corridor' && i.centerlinePoints?.length >= 2);

  const findings = [];
  const rawActions = [];

  if ((points || []).length === 0) {
    return {
      source: 'offline',
      engineLabel: 'Offline PE/PLS Engine',
      summary: 'No survey points are loaded in the active project yet. Import a PNEZD CSV, DXF, LandXML, or RW5 file (or add points) and I will audit road cross-sections, curbs, sidewalks, crosswalks, fencing, and unfamiliar codes.',
      findings: [],
      actions: []
    };
  }

  // Detect topic focus
  const isPointLookup = q.match(/\b(?:pt|point)\s*#?\s*(\d+)\b/);
  const askUnknowns = /\b(unknowns?|unfamiliar|teach|learn|mystery|unrecognized)\b/.test(q);
  const askCurbRoad = /\b(curbs?|curbing|boc|tc|fc|fl|gutters?|reveals?|lip|rolled|barrier|roads?|streets?|eop|asphalt|crowns?|shoulders?|intersections?|driveways?|dwy|aprons?|centerlines?|cl)\b/.test(q);
  const askSidewalk = /\b(sidewalks?|sdwk|sw|walks?|walkways?|ada|prowag|ramps?|dws|parkways?|detached|attached|monolithic|cross[- ]?slopes?|running[- ]?slopes?)\b/.test(q);
  const askCrosswalk = /\b(crosswalks?|xwalks?|zebras?|crossings?|mutcd|stripes?|striping|pedxing)\b/.test(q);
  const askFence = /\b(fences?|fencing|clf|wf|gates?|gt|boundar(y|ies)|bndry|encroach\w*|retaining|walls?|guardrails?|double[- ]?fences?)\b/.test(q);
  const askUtility = /\b(utilit(y|ies)|pipes?|sewers?|storm|water|gas|rcp|cmp|inverts?|rims?)\b/.test(q);
  const askSpecificCode = proposals.find((p) => {
    const ck = p.codeKey.toLowerCase();
    const nm = p.name.toLowerCase();
    return q.length >= 2 && (q.includes(ck) || q.includes(nm));
  }) || skipped.find((s) => q.length >= 2 && q.includes(s.codeKey.toLowerCase()));

  // Specific Point # lookup
  if (isPointLookup) {
    const ptNum = Number(isPointLookup[1]);
    const pt = points.find((p) => Number(p.number) === ptNum);
    if (!pt) {
      return {
        source: 'offline',
        engineLabel: 'Offline PE/PLS Engine',
        summary: `Point ${ptNum} isn't in the active project (${points.length} total shots).`,
        findings: [],
        actions: []
      };
    }
    const matchingProps = proposals.filter((p) => (p.pointNumbers || []).includes(ptNum));
    findings.push({
      severity: 'info',
      title: `Pt ${pt.number} (${pt.code || 'UNCODED'})`,
      detail: `N ${round(pt.northing, 3)}, E ${round(pt.easting, 3)}, Z ${round(pt.elevation || 0, 3)} • Layer: ${pt.layer || 'Topo'}`
    });
    if (matchingProps.length > 0) {
      for (const mp of matchingProps) {
        findings.push({
          severity: mp.hasWarning ? 'warn' : 'good',
          title: `Connected in "${mp.name}"`,
          detail: `${mp.categoryLabel}${mp.designProfile ? ` • ${mp.designProfile}` : ''} • ${mp.confidence}% confidence`
        });
        for (const w of mp.engineeringWarnings || []) {
          findings.push({ severity: 'warn', title: 'Engineering Check', detail: w });
        }
      }
    } else {
      findings.push({
        severity: 'info',
        title: 'Currently unconnected',
        detail: `Pt ${pt.number} is not part of any active linework proposal (it may be point-only, a gate/ramp marker, a search tie, or an isolated outlier).`
      });
    }
    return {
      source: 'offline',
      engineLabel: 'Offline PE/PLS Engine',
      summary: matchingProps.length > 0
        ? `Pt ${pt.number} (${pt.code}) connects into ${matchingProps.length} proposed string${matchingProps.length === 1 ? '' : 's'}: ${matchingProps.map((m) => m.name).join(', ')}.`
        : `Pt ${pt.number} (${pt.code || 'UNCODED'}) is currently kept unconnected as a standalone shot.`,
      findings,
      actions: []
    };
  }

  // Targeted code explanation if user asks about a specific code and not a broad domain keyword
  if (askSpecificCode && !askCurbRoad && !askSidewalk && !askCrosswalk && !askFence && !askUnknowns && !/\b(audit|review|all|summary|check)\b/.test(q)) {
    const isProp = Boolean(askSpecificCode.pointNumbers);
    if (isProp) {
      const p = askSpecificCode;
      findings.push({
        severity: p.hasWarning ? 'warn' : 'good',
        title: `${p.name} (${p.categoryLabel})`,
        detail: `${p.pointNumbers.length} pts • ${round(p.length, 1)} ft${p.closed ? ' (closed)' : ' (open)'} • Layer: ${p.layer} • Confidence: ${p.confidence}%`
      });
      if (p.designProfile) {
        findings.push({ severity: 'good', title: 'Matched Engineering Profile', detail: p.designProfile });
      }
      for (const n of p.engineeringNotes || []) {
        findings.push({ severity: 'info', title: 'Design Association', detail: n });
      }
      for (const w of p.engineeringWarnings || []) {
        findings.push({ severity: 'warn', title: 'QA Warning', detail: w });
      }
      if (p.categoryId === 'building' && !p.closed && p.points.length >= 3) {
        rawActions.push({ type: 'set_closed', proposalId: p.id, closed: true, reason: 'Building footprints are normally closed polygons.' });
      }
      const expectedLayer = FEATURE_CATEGORIES[p.categoryId]?.layer;
      if (expectedLayer && p.layer !== expectedLayer && p.categoryId !== 'generic') {
        rawActions.push({ type: 'set_layer', proposalId: p.id, layer: expectedLayer, reason: `Standard CAD layer for ${p.categoryLabel} is ${expectedLayer}.` });
      }
      return {
        source: 'offline',
        engineLabel: 'Offline PE/PLS Engine',
        summary: `Here's my engineering read on "${p.name}": ${p.reasons.slice(0, 2).join(' ')}`,
        findings,
        actions: validateAIActions(rawActions, smartResult)
      };
    } else {
      const s = askSpecificCode;
      findings.push({ severity: 'info', title: `${s.codeKey} (${s.count} pt${s.count === 1 ? '' : 's'})`, detail: s.reason });
      if (s.canForce) {
        rawActions.push({ type: 'force_code', codeKey: s.codeKey, reason: `Override default skip rule and connect ${s.codeKey}.` });
      }
      return {
        source: 'offline',
        engineLabel: 'Offline PE/PLS Engine',
        summary: `"${s.codeKey}" is currently kept unconnected (${s.categoryLabel}): ${s.reason}`,
        findings,
        actions: validateAIActions(rawActions, smartResult)
      };
    }
  }

  const runAll = !askUnknowns && !askCurbRoad && !askSidewalk && !askCrosswalk && !askFence && !askUtility;

  // --- Domain Checks ---
  const warnings = [];
  const collectProposalWarnings = (pred) => {
    for (const p of proposals) {
      if (!pred(p)) continue;
      for (const w of p.engineeringWarnings || []) {
        warnings.push({ proposal: p, text: w });
      }
    }
  };

  if (runAll || askCurbRoad) {
    const roadAssocs = designAssocs.filter((d) => d.type === 'road-section' || d.type === 'curb-assembly' || d.type === 'intersection' || d.type === 'driveway-break');
    for (const d of roadAssocs) {
      findings.push({ severity: d.type === 'curb-assembly' || d.type === 'road-section' ? 'good' : 'info', title: d.title, detail: d.detail });
    }
    collectProposalWarnings((p) => p.categoryId === 'road');
    if (corridors.some((c) => c.categoryId === 'road') && !options.createCenterlines) {
      rawActions.push({
        type: 'set_option',
        option: 'createCenterlines',
        value: true,
        reason: 'Synthesizing midpoint road centerlines helps with stationing, crown checks, and staking.'
      });
    }
    // Check road/curb layer alignment
    for (const p of proposals) {
      if (p.categoryId === 'road' && p.layer !== 'Road') {
        rawActions.push({
          type: 'set_layer',
          proposalId: p.id,
          layer: 'Road',
          reason: `${p.civilRoleLabel || 'Road/Curb'} features belong on the Road layer.`
        });
      }
    }
  }

  if (runAll || askSidewalk) {
    const swAssocs = designAssocs.filter((d) => d.type === 'sidewalk-design');
    for (const d of swAssocs) {
      findings.push({ severity: 'good', title: d.title, detail: d.detail });
    }
    collectProposalWarnings((p) => p.categoryId === 'sidewalk');
    for (const p of proposals) {
      if (p.categoryId === 'sidewalk' && p.layer !== 'Road') {
        rawActions.push({
          type: 'set_layer',
          proposalId: p.id,
          layer: 'Road',
          reason: 'Sidewalks and curb ramps sit in the right-of-way corridor on layer Road.'
        });
      }
    }
  }

  if (runAll || askCrosswalk) {
    const xwAssocs = designAssocs.filter((d) => d.type === 'crosswalk-design');
    for (const d of xwAssocs) {
      findings.push({ severity: 'good', title: d.title, detail: d.detail });
    }
    collectProposalWarnings((p) => p.categoryId === 'crosswalk');
    for (const p of proposals) {
      if (p.categoryId === 'crosswalk' && p.layer !== 'Road') {
        rawActions.push({
          type: 'set_layer',
          proposalId: p.id,
          layer: 'Road',
          reason: 'Crosswalk striping belongs on the Road layer.'
        });
      }
    }
  }

  if (runAll || askFence) {
    const fAssocs = designAssocs.filter((d) => d.type === 'fence-design');
    for (const d of fAssocs) {
      findings.push({ severity: /Double Fence/i.test(d.title) ? 'warn' : 'info', title: d.title, detail: d.detail });
    }
    const gateSplits = skipped.filter((s) => s.isGateMarker);
    if (gateSplits.length > 0) {
      findings.push({
        severity: 'good',
        title: `${gateSplits.length} Gate Opening Marker${gateSplits.length === 1 ? '' : 's'} Preserved`,
        detail: `Kept ${gateSplits.map((g) => g.codeKey).join(', ')} unconnected so fence linework breaks cleanly at gate openings.`
      });
    }
    for (const p of proposals) {
      if (p.categoryId === 'fence' && p.layer !== 'Boundary') {
        rawActions.push({
          type: 'set_layer',
          proposalId: p.id,
          layer: 'Boundary',
          reason: `${p.civilRoleLabel || 'Fence/Wall'} features are standard on the Boundary layer.`
        });
      }
    }
  }

  if (runAll || askUtility) {
    for (const p of proposals) {
      if (p.categoryId === 'utility') {
        if (p.hasWarning) {
          const ew = p.reasons.find((r) => /elevation jump/i.test(r));
          if (ew) warnings.push({ proposal: p, text: ew });
        }
        if (p.layer !== 'Utility') {
          rawActions.push({ type: 'set_layer', proposalId: p.id, layer: 'Utility', reason: 'Pipes and utility runs belong on the Utility layer.' });
        }
      }
    }
  }

  if (runAll) {
    // Check building / boundary closure & suggest clean engineering names when generic
    for (const p of proposals) {
      if ((p.categoryId === 'building' || p.categoryId === 'boundary') && !p.closed && p.points.length >= 3) {
        rawActions.push({
          type: 'set_closed',
          proposalId: p.id,
          closed: true,
          reason: `${p.categoryLabel} features normally close into a polygon for area/perimeter calculations.`
        });
      }
      if (p.categoryId === 'building' && p.layer !== 'Boundary') {
        rawActions.push({ type: 'set_layer', proposalId: p.id, layer: 'Boundary', reason: 'Building footprints typically sit on the Boundary layer.' });
      }
    }
  }

  if (runAll || askUnknowns) {
    for (const u of unfamiliar.slice(0, 6)) {
      const cat = FEATURE_CATEGORIES[u.guessedCategoryId] || FEATURE_CATEGORIES.generic;
      findings.push({
        severity: 'warn',
        title: `Unfamiliar code "${u.baseCode}" (${u.count} pt${u.count === 1 ? '' : 's'})`,
        detail: `Best guess: ${cat.label} — ${u.guessReason}`
      });
      if (u.guessedCategoryId && u.guessedCategoryId !== 'generic') {
        rawActions.push({
          type: 'learn_code',
          code: u.baseCode,
          categoryId: u.guessedCategoryId,
          label: `${cat.shortLabel} (${u.baseCode})`,
          layer: u.layerHint && ALLOWED_LAYERS.includes(u.layerHint) ? u.layerHint : cat.layer,
          reason: u.guessReason
        });
      }
    }
  }

  // Promote collected QA warnings to top of findings
  for (const w of warnings.slice(0, 6)) {
    findings.unshift({
      severity: 'warn',
      title: `QA Check: ${w.proposal.name}`,
      detail: w.text
    });
  }

  // Suggest friendly engineering labels for proposals with matched width/profile names
  if (runAll && rawActions.length < 10) {
    for (const p of proposals) {
      if (p.designProfile && p.name === p.codeKey && p.civilRole === 'curb-back' && /Barrier Curb/i.test(p.designProfile)) {
        rawActions.push({
          type: 'rename_proposal',
          proposalId: p.id,
          name: `${p.codeKey} (Barrier Curb)`,
          reason: 'Clarifies curb type directly on the CAD feature name.'
        });
      }
    }
  }

  const actions = validateAIActions(rawActions, smartResult);

  // Build concise, topic-aware summary
  const summaryParts = [];
  if (askCurbRoad && !runAll) {
    const rCount = proposals.filter((p) => p.categoryId === 'road').length;
    const cAsm = designAssocs.filter((d) => d.type === 'curb-assembly').length;
    summaryParts.push(`Reviewed ${rCount} road/curb string${rCount === 1 ? '' : 's'} and ${cAsm} curb & gutter assembl${cAsm === 1 ? 'y' : 'ies'}.`);
  } else if (askSidewalk && !runAll) {
    const swCount = proposals.filter((p) => p.categoryId === 'sidewalk').length;
    summaryParts.push(`Reviewed ${swCount} sidewalk/ramp string${swCount === 1 ? '' : 's'} against ADA/PROWAG standards (2.0% cross-slope, 8.33% max ramp slope).`);
  } else if (askCrosswalk && !runAll) {
    const xwCount = proposals.filter((p) => p.categoryId === 'crosswalk').length;
    summaryParts.push(`Reviewed ${xwCount} crosswalk string${xwCount === 1 ? '' : 's'} against MUTCD 6 ft minimum width, perpendicularity, and curb-ramp tie-ins.`);
  } else if (askFence && !runAll) {
    const fCount = proposals.filter((p) => p.categoryId === 'fence').length;
    summaryParts.push(`Reviewed ${fCount} fence/wall/guardrail string${fCount === 1 ? '' : 's'} for gate openings, boundary offsets, and building tie-ins.`);
  } else if (askUnknowns && !runAll) {
    summaryParts.push(
      unfamiliar.length > 0
        ? `Found ${unfamiliar.length} unfamiliar code${unfamiliar.length === 1 ? '' : 's'} with contextual engineering guesses ready to teach.`
        : 'Every survey code in this project is already recognized or learned!'
    );
  } else {
    summaryParts.push(
      `Audited ${proposals.length} proposed string${proposals.length === 1 ? '' : 's'} across ${points.length} shots (${designAssocs.length} civil design link${designAssocs.length === 1 ? '' : 's'}, ${corridors.length} corridor${corridors.length === 1 ? '' : 's'}).`
    );
  }

  if (warnings.length > 0) {
    summaryParts.push(`${warnings.length} engineering QA warning${warnings.length === 1 ? '' : 's'} need field/office verification.`);
  } else if (proposals.length > 0) {
    summaryParts.push('No major civil/ADA/curb QA conflicts flagged.');
  }

  if (actions.length > 0) {
    summaryParts.push(`I prepared ${actions.length} one-click action${actions.length === 1 ? '' : 's'} below.`);
  }

  return {
    source: 'offline',
    engineLabel: 'Offline PE/PLS Engine',
    summary: summaryParts.join(' '),
    findings: findings.slice(0, 12),
    actions
  };
}

// =========================================================
// Live LLM Gateway Caller (with automatic offline fallback)
// =========================================================

function normalizeChatEndpoint(gatewayUrl = '') {
  const clean = String(gatewayUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (/\/chat\/completions$/i.test(clean)) return clean;
  if (/\/v1$/i.test(clean)) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

export async function requestCivilLineworkAI({
  question = '',
  points = [],
  smartResult = {},
  options = {},
  config = {},
  history = [],
  forceOffline = false,
  fetchImpl = typeof fetch === 'function' ? fetch : null
} = {}) {
  const endpoint = normalizeChatEndpoint(config?.gatewayUrl || '');

  // Default to instant 100% offline PE/PLS engine when no endpoint is configured or forced offline
  if (forceOffline || !endpoint || !fetchImpl) {
    return runOfflineCivilAI({ question, points, smartResult, options });
  }

  const context = buildLineworkAIContext(points, smartResult, options);
  const messages = [
    { role: 'system', content: CIVIL_SURVEY_SYSTEM_PROMPT },
    ...history.slice(-6).map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || '').slice(0, 800)
    })),
    {
      role: 'user',
      content: `USER_QUESTION:\n${question || 'Audit all linework and recommend improvements.'}\n\nSITE_CONTEXT:\n${JSON.stringify(context)}`
    }
  ];

  const payload = {
    model: String(config?.model || 'gpt-4o-mini').trim() || 'gpt-4o-mini',
    messages,
    temperature: config?.temperature !== '' && Number.isFinite(Number(config?.temperature))
      ? Number(config.temperature)
      : 0.2
  };
  if (config?.maxTokens !== '' && Number.isFinite(Number(config?.maxTokens)) && Number(config?.maxTokens) > 0) {
    payload.max_tokens = Math.floor(Number(config.maxTokens));
  }

  const headers = { 'Content-Type': 'application/json' };
  const apiKey = String(config?.apiKey || '').trim();
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 45000) : null;

  try {
    const resp = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller ? controller.signal : undefined
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const data = await resp.json();
    const content =
      data?.choices?.[0]?.message?.content ||
      data?.message?.content ||
      data?.output_text ||
      '';
    const parsed = parseAIResponseText(content, smartResult);
    return {
      source: 'gateway',
      engineLabel: `AI: ${payload.model}`,
      ...parsed
    };
  } catch (err) {
    const offline = runOfflineCivilAI({ question, points, smartResult, options });
    return {
      ...offline,
      fallbackNotice: `Gateway unavailable (${err?.message || 'network error'}) — answered with Offline PE/PLS Engine.`
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function round(val, decimals = 2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}
