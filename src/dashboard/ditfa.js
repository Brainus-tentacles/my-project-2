/**
 * Ditfa AI integration utilities for JSI FieldOps.
 * Supports:
 * 1. Embedded Ditfa AI Workspace (chat.ditfa.com / ditfa.com) in-app without leaving the app
 * 2. Direct OpenAI-compatible Ditfa Gateway API (https://gateway.ditfa.com/v1) with streaming chat,
 *    model discovery, and live JSI survey project context injection.
 */

import {
  escapeHtml,
  computeDistance2D,
  computeAzimuthDeg,
  formatBearing,
  computePolylineLength,
  computePolygonArea,
  formatNumber
} from './geo.js';

export const DITFA_CHAT_URL = 'https://chat.ditfa.com/';
export const DITFA_HOME_URL = 'https://ditfa.com/';
export const DITFA_PLATFORM_URL = 'https://platform.ditfa.com/';
export const DITFA_GATEWAY_BASE = 'https://gateway.ditfa.com/v1';

export const DITFA_WORKSPACE_PRESETS = [
  { id: 'chat', label: 'Ditfa Chat & Studio', url: DITFA_CHAT_URL },
  { id: 'home', label: 'Ditfa Home & Tools', url: DITFA_HOME_URL },
  { id: 'platform', label: 'Ditfa Platform & Keys', url: DITFA_PLATFORM_URL, desktopOnly: true }
];

export const SURVEY_SYSTEM_PROMPT = `You are Ditfa AI integrated inside JSI FieldOps (Johnstons Surveying Inc), a professional land surveying & CAD field dashboard.
Help field crews and office CAD technicians with:
- Land surveying calculations (bearings, azimuths, inverse distances, traverse closure, parcel areas, level loop checks, setbacks, staking offsets)
- Metes-and-bounds legal descriptions and boundary monument analysis
- Topcon MAGNET Field (.MJF, .RW5, .MXL) and Autodesk Civil 3D (.DWG, .DXF, .FBK, LandXML) workflows
- Field book note summaries, QA/QC checks, and crew coordination

Always preserve exact point numbers, coordinates, units, and datums from the attached project context when provided. Clearly flag any assumptions or missing field measurements.`;

export const DITFA_SURVEY_PROMPTS = [
  {
    id: 'metes-bounds',
    label: 'Metes & Bounds',
    prompt:
      'Draft a formal metes-and-bounds legal description for the active project\'s closed parcel boundary using the bearings, horizontal distances, monument descriptions, and computed area from the project context. Note any missing callouts.'
  },
  {
    id: 'traverse-qa',
    label: 'Traverse & Closure QA',
    prompt:
      'Review the active project\'s boundary corners, bearings, segment distances, and elevation range. Provide a concise bearing-and-distance course table and flag any potential field QA checks or anomalies.'
  },
  {
    id: 'field-summary',
    label: 'Field Book Summary',
    prompt:
      'Summarize the active project\'s field notes, control points, monuments, and linework into a clean end-of-day crew handoff memo for the office CAD team, highlighting open items.'
  },
  {
    id: 'staking-setback',
    label: 'Setbacks & Staking',
    prompt:
      'Based on the active project\'s parcel boundary dimensions and point coordinates, explain how to lay out typical building setbacks (front 25 ft, side 10 ft, rear 20 ft) and compute key offset staking checks.'
  }
];

export function normalizeGatewayUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return DITFA_GATEWAY_BASE;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return DITFA_GATEWAY_BASE;
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return DITFA_GATEWAY_BASE;
  }
}

export function normalizeWorkspaceUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return DITFA_CHAT_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return DITFA_CHAT_URL;
    const host = parsed.hostname.toLowerCase();
    if (host === 'ditfa.com' || host.endsWith('.ditfa.com')) {
      return parsed.toString();
    }
    return DITFA_CHAT_URL;
  } catch {
    return DITFA_CHAT_URL;
  }
}

/**
 * Builds a structured survey context packet for the active JSI project so users
 * can either inject it directly into Ditfa Gateway API calls or copy it in 1 click
 * into the embedded Ditfa Chat / CAD Studio workspace.
 */
export function buildProjectContextSummary(project, options = {}) {
  if (!project) {
    return 'No active JSI FieldOps project selected.';
  }

  const maxPoints =
    options.unlimited || options.maxPoints === Infinity
      ? Infinity
      : Number.isFinite(options.maxPoints)
        ? options.maxPoints
        : Infinity;
  const maxNotes =
    options.unlimited || options.maxNotes === Infinity
      ? Infinity
      : Number.isFinite(options.maxNotes)
        ? options.maxNotes
        : Infinity;
  const maxCourseSegments =
    options.unlimited || options.maxPoints === Infinity ? Infinity : 200;
  const maxMonuments =
    options.unlimited || options.maxNotes === Infinity ? Infinity : Infinity;

  const points = Array.isArray(project.points) ? project.points : [];
  const linework = Array.isArray(project.linework) ? project.linework : [];
  const notes = Array.isArray(project.notes) ? project.notes : [];
  const cadEntities = Array.isArray(project.cadEntities) ? project.cadEntities : [];
  const byNum = new Map(points.map((p) => [Number(p.number), p]));

  const lines = [
    `=== JSI FieldOps Active Survey Project ===`,
    `Project: ${project.name || 'Untitled'} (${project.jobNumber || 'No Job #'})`,
    `Client: ${project.client || 'N/A'}`,
    `Location: ${project.location || 'N/A'}`,
    `Datum / CRS: ${project.datum || 'NAD83 / State Plane (US ft)'}`,
    `Crew: ${project.crew || 'N/A'} | Status: ${project.status || 'Active'}`,
    `Totals: ${points.length} survey points, ${linework.length} linework figures, ${notes.length} field notes, ${cadEntities.length} CAD entities`
  ];

  // Linework + computed bearings/distances/area
  if (linework.length > 0) {
    lines.push('', '--- Linework Figures & Courses ---');
    for (const lw of linework) {
      const resolved = (lw.pointNumbers || []).map((n) => byNum.get(Number(n))).filter(Boolean);
      const length = computePolylineLength(resolved, lw.closed);
      const area = lw.closed && resolved.length >= 3 ? computePolygonArea(resolved) : null;
      const areaStr = area
        ? ` | Area: ${formatNumber(area.sqFt, 1)} sq ft (${formatNumber(area.acres, 4)} acres)`
        : '';
      lines.push(
        `* ${lw.name} [${lw.layer || 'Boundary'}, ${lw.closed ? 'Closed' : 'Open'}]: Pts ${(lw.pointNumbers || []).join(' -> ')} | Length: ${formatNumber(length, 2)} ft${areaStr}`
      );

      if (resolved.length >= 2 && resolved.length <= maxCourseSegments) {
        const segCount = lw.closed ? resolved.length : resolved.length - 1;
        for (let i = 0; i < segCount; i++) {
          const a = resolved[i];
          const b = resolved[(i + 1) % resolved.length];
          const dist = computeDistance2D(a, b);
          const brg = formatBearing(computeAzimuthDeg(a, b));
          lines.push(`    Pt ${a.number} -> Pt ${b.number}: ${brg}, ${formatNumber(dist, 2)} ft`);
        }
      }
    }
  }

  // Points table
  if (points.length > 0) {
    lines.push('', '--- Survey Points (P, N, E, Z, Code, Layer) ---');
    const slice = points.slice(0, maxPoints);
    for (const p of slice) {
      lines.push(
        `Pt ${p.number}: N=${formatNumber(p.northing, 3)}, E=${formatNumber(p.easting, 3)}, Z=${formatNumber(p.elevation, 3)}, Code="${p.code || ''}", Layer=${p.layer || 'General'}`
      );
    }
    if (points.length > maxPoints) {
      lines.push(`... (${points.length - maxPoints} additional points omitted)`);
    }
  }

  // Recent field notes
  if (notes.length > 0) {
    lines.push('', '--- Recent Field Notes ---');
    for (const n of notes.slice(0, maxNotes)) {
      const ptSuffix = n.pointRef !== null && n.pointRef !== undefined ? ` [Pt ${n.pointRef}]` : '';
      lines.push(`- [${n.category || 'General'}] ${n.title || 'Note'}${ptSuffix} (${n.crew || 'Crew'}): ${String(n.body || '').trim()}`);
    }
  }

  // Structured Field Book highlights (if filled)
  const fb = project.fieldBook;
  if (fb?.header) {
    const h = fb.header;
    const fbBits = [
      h.jobFile ? `Job File: ${h.jobFile}` : '',
      h.instRover ? `Inst/Rover: ${h.instRover}` : '',
      h.geoid ? `Geoid: ${h.geoid}` : '',
      h.units ? `Units: ${h.units}` : ''
    ].filter(Boolean);
    if (fbBits.length > 0) {
      lines.push('', `--- Field Book Setup ---`, fbBits.join(' | '));
    }
    const populatedMons = (fb.boundary?.monuments || []).filter((m) => m.pt || m.sizeType || m.note);
    if (populatedMons.length > 0) {
      lines.push('Monuments:');
      for (const m of populatedMons.slice(0, maxMonuments)) {
        lines.push(`- Pt ${m.pt || '?'}: ${m.action || 'FND'} ${m.sizeType || ''} ${m.cap ? `Cap: ${m.cap}` : ''} ${m.note || ''}`.trim());
      }
    }
  }

  return lines.join('\n');
}

/**
 * Filters and annotates Ditfa Gateway /v1/models entries.
 * By default filters to text-chat-capable non-batch models; pass
 * `{ includeAll: true }` to expose the entire Ditfa model catalog
 * (including audio, vision, and batch endpoints).
 */
export function filterChatModels(rawModels = [], options = {}) {
  if (!Array.isArray(rawModels)) return [];
  const includeAll = Boolean(options.includeAll);
  const excludedIds = new Set(['ditfa/fa-live-v1', 'ditfa/fa-stt-v1', 'ditfa/fa-tts-v1']);

  return rawModels
    .filter((m) => {
      if (!m || !m.id) return false;
      if (includeAll) return true;
      if (excludedIds.has(m.id)) return false;
      if (String(m.id).includes(':batch')) return false;
      const inMods = m.architecture?.input_modalities;
      const outMods = m.architecture?.output_modalities;
      if (Array.isArray(inMods) && !inMods.includes('text')) return false;
      if (Array.isArray(outMods) && !outMods.includes('text')) return false;
      return true;
    })
    .map((m) => {
      const promptPrice = Number(m.pricing?.prompt);
      const isFree =
        String(m.id).endsWith(':free') ||
        (Number.isFinite(promptPrice) && promptPrice === 0);
      return {
        id: String(m.id),
        name: String(m.name || m.id),
        author: String(m.author || String(m.id).split('/')[0] || 'ditfa'),
        isFree,
        contextLength: Number(m.context_length || m.top_provider?.context_length || 0) || null
      };
    })
    .sort((a, b) => {
      if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}

export async function fetchDitfaModels({
  gatewayUrl = DITFA_GATEWAY_BASE,
  apiKey = '',
  includeAll = false,
  fetchImpl = globalThis.fetch
} = {}) {
  const base = normalizeGatewayUrl(gatewayUrl);
  const headers = { Accept: 'application/json' };
  const cleanKey = String(apiKey || '').trim();
  if (cleanKey) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }

  const res = await fetchImpl(`${base}/models`, { method: 'GET', headers });
  if (!res.ok) {
    throw new Error(`Could not load Ditfa models (HTTP ${res.status})`);
  }
  const payload = await res.json();
  return filterChatModels(payload?.data || payload?.models || [], { includeAll });
}

function buildFriendlyApiError(status, detail) {
  const msg = String(detail || '').trim();
  if (status === 401) {
    return 'Ditfa API key is required or invalid (HTTP 401). Add your Ditfa Platform key (sk-dp-...) in API Settings, or use the built-in Ditfa Workspace tab with your Ditfa login.';
  }
  if (status === 402) {
    return `Ditfa API account needs credits for this model (HTTP 402). Try selecting a :free model or top up credits on platform.ditfa.com.${msg ? ` (${msg})` : ''}`;
  }
  if (status === 429) {
    return `Ditfa API rate limit reached (HTTP 429). Wait a moment and retry.${msg ? ` (${msg})` : ''}`;
  }
  return `Ditfa API error (HTTP ${status})${msg ? `: ${msg}` : ''}`;
}

/**
 * Calls Ditfa's OpenAI-compatible /chat/completions endpoint with SSE streaming
 * (and automatic fallback to standard JSON if the server responds non-streamed).
 */
export async function streamDitfaChat({
  gatewayUrl = DITFA_GATEWAY_BASE,
  apiKey = '',
  model,
  messages,
  temperature = null,
  maxTokens = null,
  signal,
  onDelta,
  fetchImpl = globalThis.fetch
}) {
  const base = normalizeGatewayUrl(gatewayUrl);
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw new Error(
      'Enter your Ditfa API key (sk-dp-...) to chat via the native API assistant, or switch to the Ditfa Workspace tab to sign in and use Ditfa directly inside the app.'
    );
  }
  if (!model) {
    throw new Error('Select a Ditfa model before sending a message.');
  }

  const payload = {
    model,
    messages,
    stream: true
  };
  if (temperature !== null && temperature !== undefined && temperature !== '' && Number.isFinite(Number(temperature))) {
    payload.temperature = Number(temperature);
  }
  if (maxTokens !== null && maxTokens !== undefined && maxTokens !== '' && Number(maxTokens) > 0) {
    payload.max_tokens = Math.floor(Number(maxTokens));
  }

  const res = await fetchImpl(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
      Authorization: `Bearer ${cleanKey}`
    },
    body: JSON.stringify(payload),
    signal
  });

  if (!res.ok) {
    let detail = '';
    try {
      const errBody = await res.json();
      detail = errBody?.error?.message || errBody?.message || '';
    } catch {
      try {
        detail = await res.text();
      } catch {
        detail = '';
      }
    }
    throw new Error(buildFriendlyApiError(res.status, detail));
  }

  const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();

  // Non-streaming JSON fallback
  if (contentType.includes('application/json') || !res.body || typeof res.body.getReader !== 'function') {
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || '';
    if (content && typeof onDelta === 'function') {
      onDelta(content, content);
    }
    return {
      content,
      model: data?.model || model,
      usage: data?.usage || null
    };
  }

  // Streaming SSE parser
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullContent = '';
  let resolvedModel = model;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith(':') || !line.startsWith('data:')) continue;
      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') continue;

      try {
        const parsed = JSON.parse(dataStr);
        if (parsed.model) resolvedModel = parsed.model;
        const delta = parsed?.choices?.[0]?.delta?.content ?? parsed?.choices?.[0]?.message?.content ?? '';
        if (delta) {
          fullContent += delta;
          if (typeof onDelta === 'function') {
            onDelta(delta, fullContent);
          }
        }
      } catch {
        // Ignore partial/keepalive JSON lines
      }
    }
  }

  return {
    content: fullContent,
    model: resolvedModel,
    usage: null
  };
}

/**
 * Safe lightweight Markdown renderer (escapes all raw HTML first to prevent XSS).
 */
export function renderMarkdownSafe(text) {
  const raw = String(text || '');
  if (!raw.trim()) return '';

  // Extract fenced code blocks before inline formatting
  const codeBlocks = [];
  const withPlaceholders = raw.replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(
      `<pre class="ditfa-code-block"><code${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`
    );
    return `\u0000CODEBLOCK_${idx}\u0000`;
  });

  const blocks = withPlaceholders.split(/\n{2,}/);
  const renderedBlocks = blocks.map((block) => {
    const trimmed = block.trim();
    if (!trimmed) return '';
    if (/^\u0000CODEBLOCK_\d+\u0000$/.test(trimmed)) {
      return trimmed;
    }

    const lines = trimmed.split('\n');

    // Unordered list
    if (lines.every((l) => /^\s*[-*•]\s+/.test(l))) {
      const items = lines
        .map((l) => `<li>${formatInlineMarkdown(l.replace(/^\s*[-*•]\s+/, ''))}</li>`)
        .join('');
      return `<ul class="ditfa-md-list">${items}</ul>`;
    }

    // Ordered list
    if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) {
      const items = lines
        .map((l) => `<li>${formatInlineMarkdown(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>`)
        .join('');
      return `<ol class="ditfa-md-list">${items}</ol>`;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch && lines.length === 1) {
      const level = Math.min(headingMatch[1].length + 2, 6);
      return `<h${level} class="ditfa-md-heading">${formatInlineMarkdown(headingMatch[2])}</h${level}>`;
    }

    return `<p>${lines.map((l) => formatInlineMarkdown(l)).join('<br>')}</p>`;
  });

  let html = renderedBlocks.join('');
  html = html.replace(/\u0000CODEBLOCK_(\d+)\u0000/g, (_, idx) => codeBlocks[Number(idx)] || '');
  return html;
}

function formatInlineMarkdown(line) {
  let s = escapeHtml(line);
  // Inline code
  s = s.replace(/`([^`]+)`/g, '<code class="ditfa-inline-code">$1</code>');
  // Bold
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italic
  s = s.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
  return s;
}
