/**
 * probe-parametric.mjs
 * 遍历 Template JSON 中所有 ResId，调用 getGoodsDetailById，
 * 统计哪些支持参数化（有 parameterizedJsonUrl 字段）
 */

import fs from 'fs';
import http from 'http';

const TEMPLATE_PATH = 'C:\\Users\\User\\Desktop\\Template_MT769664768907206656_cd3fd62dd91c8f0b72c047fa22a432cb(1).json';
const API_HOST = 'i.bim-zeus.home.ke.com';
const CONCURRENCY = 10;
const TIMEOUT_MS = 8000;

// ── Load template ─────────────────────────────────────────────────────────────
const template = JSON.parse(fs.readFileSync(TEMPLATE_PATH, 'utf8'));
const allItems = template.AllItemInfo ?? [];

// Collect all unique ResIds (with their TypeId context)
const resIdMap = new Map(); // resId → { typeId, typeName }
for (const item of allItems) {
  for (const res of item.ResList ?? []) {
    const id = String(res.ResId);
    if (id && !resIdMap.has(id)) {
      resIdMap.set(id, { typeId: item.TypeId, typeName: item.TypeName });
    }
  }
}

const allResIds = [...resIdMap.keys()];
console.log(`Template: ${allItems.length} TypeIds, ${allResIds.length} unique ResIds`);
console.log('开始查询...\n');

// ── HTTP GET helper ───────────────────────────────────────────────────────────
function getGoodsDetail(id) {
  return new Promise((resolve) => {
    const path = `/api/resGoods/getGoodsDetailById?id=${id}`;
    const req = http.get({ host: API_HOST, path, timeout: TIMEOUT_MS }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try {
          resolve({ id, data: JSON.parse(Buffer.concat(chunks).toString('utf8')), err: null });
        } catch (e) {
          resolve({ id, data: null, err: `JSON parse error: ${e.message}` });
        }
      });
    });
    req.on('error', e => resolve({ id, data: null, err: e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ id, data: null, err: 'timeout' }); });
  });
}

function findParameterizedJsonUrl(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 6) return null;
  if (typeof obj.parameterizedJsonUrl === 'string' && obj.parameterizedJsonUrl) return obj.parameterizedJsonUrl;
  for (const v of Object.values(obj)) {
    const found = findParameterizedJsonUrl(v, depth + 1);
    if (found) return found;
  }
  return null;
}

// ── Run ───────────────────────────────────────────────────────────────────────
const parametric = [];
const errors = [];
let done = 0;

for (let i = 0; i < allResIds.length; i += CONCURRENCY) {
  const batch = allResIds.slice(i, i + CONCURRENCY);
  const results = await Promise.all(batch.map(id => getGoodsDetail(id)));

  for (const { id, data, err } of results) {
    done++;
    const ctx = resIdMap.get(id);

    if (err) {
      errors.push({ id, err });
      process.stdout.write(`\r[${done}/${allResIds.length}] ❌ ${id}: ${err}                    \n`);
      continue;
    }

    const url = findParameterizedJsonUrl(data);
    if (url) {
      const modelDTO = data?.data?.modelDTO ?? {};
      parametric.push({ id, typeId: ctx.typeId, typeName: ctx.typeName, name: modelDTO.name ?? '', url });
      process.stdout.write(`\r[${done}/${allResIds.length}] ✓ ${id} (${ctx.typeName}) → ${url.substring(0, 60)}...\n`);
    } else {
      process.stdout.write(`\r[${done}/${allResIds.length}] · ${id} (${ctx.typeName}) 无参数化  \r`);
    }
  }
}

// ── Report ────────────────────────────────────────────────────────────────────
console.log('\n\n══════════════════════════════════════════════════════');
console.log(`扫描完成: ${allResIds.length} 个 ResId`);
console.log(`  ✓ 支持参数化: ${parametric.length} 个`);
console.log(`  ❌ 请求失败:  ${errors.length} 个`);
console.log(`  · 无参数化:   ${allResIds.length - parametric.length - errors.length} 个`);
console.log('══════════════════════════════════════════════════════\n');

if (parametric.length > 0) {
  console.log('── 参数化模型列表 ──────────────────────────────────────');
  for (const p of parametric) {
    console.log(`ResId: ${p.id}  TypeId: ${p.typeId}  TypeName: ${p.typeName}`);
    console.log(`  名称: ${p.name}`);
    console.log(`  URL:  ${p.url}`);
    console.log();
  }
}

// Save results to JSON for reference
const outPath = 'C:\\Users\\User\\Desktop\\parametric-lab\\probe-results.json';
fs.writeFileSync(outPath, JSON.stringify({ parametric, errors, total: allResIds.length }, null, 2), 'utf8');
console.log(`结果已保存到: ${outPath}`);
