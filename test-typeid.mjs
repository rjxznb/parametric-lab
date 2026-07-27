/**
 * test-typeid.mjs
 * End-to-end test: ResId → getGoodsDetail → modelUrlToObj → parse OBJ
 * Run with: node test-typeid.mjs
 */

const BACKEND = 'http://localhost:3100';
const RES_ID  = '1778174'; // TypeId 203a (L型卡座)

async function main() {
  console.log(`\n=== Step 1: getGoodsDetail (ResId=${RES_ID}) ===`);
  const detailRes = await fetch(`${BACKEND}/api/getGoodsDetail?id=${RES_ID}`);
  if (!detailRes.ok) throw new Error(`HTTP ${detailRes.status}`);
  const detail = await detailRes.json();

  // Recursively search for parameterizedJsonUrl
  function findUrl(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 10) return null;
    if (typeof obj.parameterizedJsonUrl === 'string') return obj.parameterizedJsonUrl;
    for (const v of Object.values(obj)) {
      const found = findUrl(v, depth + 1);
      if (found) return found;
    }
    return null;
  }

  const paramUrl = findUrl(detail);
  if (!paramUrl) {
    console.error('❌ No parameterizedJsonUrl found in response');
    console.log('Top-level keys:', Object.keys(detail));
    if (detail.data) console.log('data keys:', Object.keys(detail.data));
    process.exit(1);
  }
  console.log(`✅ parameterizedJsonUrl: ${paramUrl.substring(0, 100)}...`);

  console.log(`\n=== Step 2: modelUrlToObj ===`);
  const objRes = await fetch(`${BACKEND}/api/modelUrlToObj`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: paramUrl }),
  });
  if (!objRes.ok) throw new Error(`HTTP ${objRes.status}: ${await objRes.text()}`);
  const raw = await objRes.json();

  console.log('Raw response top-level keys:', Object.keys(raw));
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') {
      console.log(`  [string] ${k}: ${v.length} chars  preview: ${JSON.stringify(v.substring(0, 60))}`);
    } else if (Array.isArray(v)) {
      console.log(`  [array]  ${k}: length=${v.length}`);
    } else if (v === null) {
      console.log(`  [null]   ${k}`);
    } else if (typeof v === 'object') {
      console.log(`  [object] ${k}: { ${Object.keys(v).join(', ')} }`);
    } else {
      console.log(`  [${typeof v}]  ${k}: ${v}`);
    }
  }

  console.log(`\n=== Step 3: Parse OBJ ===`);
  const result = parseApiResponse(raw);
  console.log(`files found: ${Object.keys(result.files).length}`);
  for (const [name, content] of Object.entries(result.files)) {
    console.log(`  📄 ${name}  ${(content.length / 1024).toFixed(1)} KB`);
  }
  console.log(`objs: ${result.objs.length}  mtls: ${result.mtls.length}`);

  if (result.objs.length > 0) {
    const obj = result.objs[0];
    const lines = obj.content.split('\n');
    const vCount = lines.filter(l => l.startsWith('v ')).length;
    const fCount = lines.filter(l => l.startsWith('f ')).length;
    console.log(`✅ OBJ "${obj.filename}": ${vCount} vertices, ${fCount} faces, ${(obj.content.length/1024).toFixed(1)} KB`);
  } else {
    console.error('❌ No OBJ found after parsing');
  }
}

// ── Parser (mirrors frontend/src/api.ts) ──────────────────────────────────────

function parseApiResponse(data) {
  const files = {};
  const objs = [];
  const mtls = [];

  function tryExtractFromObject(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    if (obj.files && typeof obj.files === 'object' && !Array.isArray(obj.files)) {
      for (const [name, content] of Object.entries(obj.files)) {
        if (typeof content !== 'string' || files[name]) continue;
        files[name] = content;
        if (name.endsWith('.obj')) objs.push({ filename: name, content });
        if (name.endsWith('.mtl')) mtls.push({ filename: name, content });
      }
    }
    for (const [key, val] of Object.entries(obj)) {
      if (typeof val === 'string' && !files[key]) {
        if (key.endsWith('.obj')) { objs.push({ filename: key, content: val }); files[key] = val; }
        else if (key.endsWith('.mtl')) { mtls.push({ filename: key, content: val }); files[key] = val; }
      }
    }
    // Also handle: obj field directly containing OBJ data
    if (typeof obj.obj === 'string' && obj.obj.length > 0 && !files['model.obj']) {
      files['model.obj'] = obj.obj;
      objs.push({ filename: 'model.obj', content: obj.obj });
    }
  }

  function tryExtractFromArray(arr) {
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
    tryExtractFromArray(data);
  } else if (data && typeof data === 'object') {
    tryExtractFromObject(data);
    if (objs.length === 0 && data.data != null) {
      if (Array.isArray(data.data)) tryExtractFromArray(data.data);
      else tryExtractFromObject(data.data);
    }
  }

  return { raw: data, objs, mtls, files };
}

main().catch(err => { console.error('Fatal:', err); process.exit(1); });
