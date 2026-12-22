/**
 * Browser-side lazy WebAssembly bridge for binary AutoCAD .DWG files.
 * Uses @mlightcad/libredwg-web (GNU LibreDWG compiled to WASM) loaded on demand
 * from jsDelivr CDN, with graceful fallback to binary header inspection and
 * embedded BMP thumbnail extraction when offline or when a file cannot be decoded.
 */

import {
  convertLibreDwgDatabase,
  inspectDwgBinary,
  serializeDxf
} from './cadFormats.js';

const LIBREDWG_CDN = 'https://cdn.jsdelivr.net/npm/@mlightcad/libredwg-web/+esm';

let cachedModule = null;
let cachedInstance = null;

async function loadLibreDwg(timeoutMs = 15000) {
  if (cachedInstance && cachedModule) {
    return { libredwg: cachedInstance, mod: cachedModule };
  }
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('LibreDWG WASM loader timed out')), timeoutMs);
  });
  const mod = await Promise.race([import(/* @vite-ignore */ LIBREDWG_CDN), timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
  if (!mod || !mod.LibreDwg) {
    throw new Error('LibreDWG module did not expose LibreDwg class');
  }
  const libredwg = await mod.LibreDwg.create();
  cachedModule = mod;
  cachedInstance = libredwg;
  return { libredwg, mod };
}

/**
 * Decodes a binary AutoCAD .DWG ArrayBuffer.
 * Always returns a unified FieldOps CAD result object (never throws on corrupt/offline files).
 */
export async function parseDwgFile(arrayBuffer, filename = 'drawing.dwg') {
  const bytes = arrayBuffer instanceof Uint8Array
    ? arrayBuffer
    : new Uint8Array(arrayBuffer || 0);

  const info = inspectDwgBinary(bytes);

  if (!info.isValidDwg) {
    return {
      kind: 'cad',
      points: [],
      linework: [],
      cadEntities: [],
      cadLayers: [],
      thumbnailDataUrl: null,
      metadata: {
        format: 'AutoCAD DWG',
        version: info.versionCode || 'Invalid',
        units: 'Unknown',
        fileSize: info.fileSize
      },
      errors: ['File header is not a valid AutoCAD DWG signature (expected AC10xx).']
    };
  }

  let dwgPtr = null;
  try {
    const { libredwg, mod } = await loadLibreDwg();
    const fileType = mod.Dwg_File_Type?.DWG ?? 0;
    dwgPtr = libredwg.dwg_read_data(bytes, fileType);
    if (!dwgPtr) {
      throw new Error('LibreDWG returned an empty drawing database.');
    }
    const db = libredwg.convert(dwgPtr);
    const normalized = convertLibreDwgDatabase(db, filename);

    normalized.thumbnailDataUrl = info.thumbnailDataUrl;
    normalized.metadata = {
      ...normalized.metadata,
      format: 'AutoCAD DWG',
      version: `${info.versionCode} (${info.versionName})`,
      fileSize: info.fileSize
    };

    if (normalized.points.length === 0 && normalized.cadEntities.length === 0) {
      normalized.errors.push(
        'DWG decoded cleanly, but no basic vector entities were found (Civil 3D proxy objects may require exporting as DXF or LandXML from Civil 3D).'
      );
    }

    return normalized;
  } catch (err) {
    return {
      kind: 'cad',
      points: [],
      linework: [],
      cadEntities: [],
      cadLayers: [],
      thumbnailDataUrl: info.thumbnailDataUrl,
      metadata: {
        format: 'AutoCAD DWG',
        version: `${info.versionCode} (${info.versionName})`,
        units: 'Unknown',
        fileSize: info.fileSize
      },
      errors: [
        `Live WASM DWG decoder unavailable (${err?.message || 'offline/network blocked'}).`,
        info.thumbnailDataUrl
          ? 'Extracted embedded AutoCAD BMP preview thumbnail — open in Viewer to inspect it, or export DXF/LandXML from AutoCAD/Civil 3D for full vector geometry.'
          : 'Export DXF or LandXML from AutoCAD / Civil 3D for full offline vector import.'
      ]
    };
  } finally {
    if (dwgPtr && cachedInstance && typeof cachedInstance.dwg_free === 'function') {
      try {
        cachedInstance.dwg_free(dwgPtr);
      } catch {
        // Ignore WASM free errors
      }
    }
  }
}

/**
 * Exports the active project as binary AutoCAD .DWG if LibreDWG WASM write support
 * is available in the current browser environment; otherwise returns a lossless .DXF fallback.
 * Never produces a fake or corrupted .dwg file.
 */
export async function exportDwgFile(project, baseSlug = 'project') {
  const dxfText = serializeDxf(project);

  try {
    const { libredwg, mod } = await loadLibreDwg();
    const dxfType = mod.Dwg_File_Type?.DXF;
    const canReadDxf = typeof libredwg.dwg_read_data === 'function' && dxfType !== undefined;
    const canWriteDwg =
      typeof libredwg.dwg_write_data === 'function' ||
      typeof libredwg.dwg_write_file === 'function';

    if (!canReadDxf || !canWriteDwg) {
      return {
        kind: 'dxf-fallback',
        text: dxfText,
        filename: `${baseSlug}.dxf`,
        reason: 'Browser LibreDWG build is read-only for DWG; downloaded lossless AutoCAD .DXF instead (opens directly in AutoCAD & Civil 3D).'
      };
    }

    const enc = new TextEncoder().encode(dxfText);
    const ptr = libredwg.dwg_read_data(enc, dxfType);
    if (!ptr) {
      throw new Error('Could not load DXF into WASM writer');
    }

    try {
      const out = typeof libredwg.dwg_write_data === 'function'
        ? libredwg.dwg_write_data(ptr)
        : null;
      const bytes = out instanceof Uint8Array ? out : null;
      if (bytes && bytes.length > 6) {
        const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
        if (magic === 'AC10') {
          return {
            kind: 'dwg',
            bytes,
            filename: `${baseSlug}.dwg`
          };
        }
      }
      throw new Error('WASM writer did not emit valid AC10xx DWG binary');
    } finally {
      if (typeof libredwg.dwg_free === 'function') {
        try { libredwg.dwg_free(ptr); } catch { /* ignore */ }
      }
    }
  } catch (err) {
    return {
      kind: 'dxf-fallback',
      text: dxfText,
      filename: `${baseSlug}.dxf`,
      reason: `Binary DWG export unavailable (${err?.message || 'offline'}); downloaded lossless AutoCAD .DXF instead.`
    };
  }
}
