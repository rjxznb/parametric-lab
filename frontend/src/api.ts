const BACKEND = 'http://localhost:3100';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ObjEntry {
  filename: string;
  content: string;
}

export interface ModelUrlToObjResult {
  raw: any;
  objs: ObjEntry[];
  mtls: ObjEntry[];
  files: Record<string, string>;
}

export interface GoodsModelDTO {
  name?: string;
  parameterizedJsonName?: string;
  parameterizedJsonUrl?: string;
  [key: string]: any;
}

export interface GoodsDetailResponse {
  data?: {
    modelDTO?: GoodsModelDTO;
    [key: string]: any;
  };
  [key: string]: any;
}

export interface RecommendedOption {
  id: string;
  value: any;
  displayName?: string;
  visible?: string;
  valueInputMode?: string;
}

export interface SolutionParameter {
  id: string;
  name: string;
  type: string;          // "NUMBER" | "STRING" | etc.
  value: any;
  visible?: string;
  valueType?: string;
  valueInputMode?: string;
  explain?: string;
  recommendedOptions?: RecommendedOption[];
}

// ── API functions ─────────────────────────────────────────────────────────────

/**
 * GET /api/getGoodsDetail?id=<resId>
 * Proxies to i.bim-zeus.home.ke.com/api/resGoods/getGoodsDetailById
 */
export async function getGoodsDetail(resId: string): Promise<GoodsDetailResponse> {
  const res = await fetch(`${BACKEND}/api/getGoodsDetail?id=${encodeURIComponent(resId)}`);
  if (!res.ok) throw new Error(`getGoodsDetail(${resId}) failed: HTTP ${res.status}`);
  return res.json();
}

/**
 * GET /api/fetchJson?url=<url>
 * Fetches an external JSON file (e.g. solution.json) via the backend proxy.
 * Returns the parsed parameters array, filtering out invisible ones.
 */
export async function fetchSolutionParams(parameterizedJsonUrl: string): Promise<SolutionParameter[]> {
  const res = await fetch(
    `${BACKEND}/api/fetchJson?url=${encodeURIComponent(parameterizedJsonUrl)}`
  );
  if (!res.ok) throw new Error(`fetchJson failed: HTTP ${res.status}`);
  const data = await res.json();
  const params: SolutionParameter[] = data.parameters ?? [];
  return params.filter(p => p.visible !== 'false');
}

/**
 * POST /api/modelUrlToObj
 * Proxies to beinuan.ke.com, handles zstd decompression on the backend.
 * @param parameters  Optional override values — array of { name, value }
 */
export async function fetchModelObj(
  parameterizedJsonUrl: string,
  parameters?: Array<{ name: string; value: any }>
): Promise<ModelUrlToObjResult> {
  const res = await fetch(`${BACKEND}/api/modelUrlToObj`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: parameterizedJsonUrl,
      ...(parameters && parameters.length > 0 ? { parameters } : {}),
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Backend error ${res.status}: ${text}`);
  }

  const data = await res.json();
  return parseApiResponse(data);
}

// ── Response parser ───────────────────────────────────────────────────────────

function parseApiResponse(data: any): ModelUrlToObjResult {
  const files: Record<string, string> = {};
  const objs: ObjEntry[] = [];
  const mtls: ObjEntry[] = [];

  // Helper: extract from an object that might contain files
  function tryExtractFromObject(obj: any) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;

    // Try obj.files first (nested files key)
    if (obj.files && typeof obj.files === 'object' && !Array.isArray(obj.files)) {
      for (const [name, content] of Object.entries(obj.files)) {
        if (typeof content !== 'string') continue;
        if (!files[name]) {
          files[name] = content;
          if (name.endsWith('.obj')) objs.push({ filename: name, content });
          if (name.endsWith('.mtl')) mtls.push({ filename: name, content });
        }
      }
    }

    // Try top-level keys that end with .obj/.mtl
    for (const [key, val] of Object.entries(obj)) {
      if (typeof val === 'string' && !files[key]) {
        if (key.endsWith('.obj')) {
          objs.push({ filename: key, content: val });
          files[key] = val;
        } else if (key.endsWith('.mtl')) {
          mtls.push({ filename: key, content: val });
          files[key] = val;
        }
      }
    }

    // Shape: { obj: "<OBJ content>", material: {...}, ... }
    // The beinuan API returns OBJ data directly in an "obj" field (not a filename)
    if (typeof obj.obj === 'string' && obj.obj.length > 0 && !files['model.obj']) {
      files['model.obj'] = obj.obj;
      objs.push({ filename: 'model.obj', content: obj.obj });
    }
  }

  // Helper: extract from array of file entries
  function tryExtractFromArray(arr: any[]) {
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const name = item.name ?? item.fileName ?? item.filename;
      const content = item.content ?? item.fileContent ?? item.data;
      if (name && typeof content === 'string' && !files[name]) {
        files[name] = content;
        if (name.endsWith('.obj')) objs.push({ filename: name, content });
        if (name.endsWith('.mtl')) mtls.push({ filename: name, content });
      }
    }
  }

  if (Array.isArray(data)) {
    // Top-level array: [{ name, content }, ...]
    tryExtractFromArray(data);
  } else if (data && typeof data === 'object') {
    // Try top-level object first
    tryExtractFromObject(data);

    // If nothing found, try data.data (common API wrapper: { code, message, data: {...} })
    if (objs.length === 0 && data.data != null) {
      if (Array.isArray(data.data)) {
        tryExtractFromArray(data.data);
      } else if (typeof data.data === 'object') {
        tryExtractFromObject(data.data);
      }
    }
  }

  return { raw: data, objs, mtls, files };
}
