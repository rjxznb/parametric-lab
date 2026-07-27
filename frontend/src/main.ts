import * as THREE from 'three';
import { Viewer } from './viewer';
import { getGoodsDetail, fetchModelObj, fetchSolutionParams, SolutionParameter } from './api';

// ── DOM refs ──────────────────────────────────────────────────────────────────
const canvas           = document.getElementById('canvas')             as HTMLCanvasElement;
const overlay          = document.getElementById('overlay')            as HTMLDivElement;
const cadFileInput     = document.getElementById('cadFile')            as HTMLInputElement;
const templateInput    = document.getElementById('templateFile')       as HTMLInputElement;
const cadDropTarget    = document.getElementById('cadDropTarget')      as HTMLDivElement;
const tplDropTarget    = document.getElementById('templateDropTarget') as HTMLDivElement;
const cadFileName      = document.getElementById('cadFileName')        as HTMLDivElement;
const tplFileName      = document.getElementById('templateFileName')   as HTMLDivElement;
const btnParse         = document.getElementById('btnParse')           as HTMLButtonElement;
const btnReset         = document.getElementById('btnResetCamera')     as HTMLButtonElement;
const btnWire          = document.getElementById('btnWireframe')       as HTMLButtonElement;
const statusEl         = document.getElementById('status')             as HTMLDivElement;
const modelList        = document.getElementById('modelList')          as HTMLDivElement;
const logEl            = document.getElementById('log')                as HTMLDivElement;
const progressWrap     = document.getElementById('progressWrap')       as HTMLDivElement;
const progressFill     = document.getElementById('progressFill')       as HTMLDivElement;
const progressText     = document.getElementById('progressText')       as HTMLDivElement;
// Quick TypeId entry
const typeIdInput      = document.getElementById('typeIdInput')        as HTMLInputElement;
const btnRenderTypeId  = document.getElementById('btnRenderTypeId')    as HTMLButtonElement;
const statusTypeId     = document.getElementById('statusTypeId')       as HTMLDivElement;
// Parameter editor panel
const paramPanel       = document.getElementById('paramPanel')         as HTMLDivElement;
const paramList        = document.getElementById('paramList')          as HTMLDivElement;
const paramPanelSubtitle = document.getElementById('paramPanelSubtitle') as HTMLDivElement;
const btnConfirmParams = document.getElementById('btnConfirmParams')   as HTMLButtonElement;
const btnSkipParams    = document.getElementById('btnSkipParams')      as HTMLButtonElement;
const btnClosePanel    = document.getElementById('btnClosePanel')      as HTMLButtonElement;

// ── Viewer ────────────────────────────────────────────────────────────────────
const viewer = new Viewer(canvas);

// ── State ─────────────────────────────────────────────────────────────────────
let cadData: any = null;
let templateData: any = null;
/** TypeId → ResId[] lookup built from template AllItemInfo */
const typeIdToResIds = new Map<string, string[]>();

// ── Logging ───────────────────────────────────────────────────────────────────
function log(msg: string, type: 'info' | 'success' | 'error' | 'warn' = 'info') {
  const p = document.createElement('p');
  p.className = type;
  p.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  logEl.appendChild(p);
  logEl.scrollTop = logEl.scrollHeight;
  while (logEl.children.length > 300) logEl.removeChild(logEl.firstChild!);
}

function setStatus(msg: string, cls: 'loading' | 'error' | 'success' | '' = '') {
  statusEl.textContent = msg;
  statusEl.className   = `status-bar ${cls}`;
}

function setProgress(done: number, total: number) {
  progressWrap.classList.add('visible');
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  progressFill.style.width = `${pct}%`;
  progressText.textContent = `${done} / ${total}`;
}

// ── File loading ──────────────────────────────────────────────────────────────
cadFileInput.addEventListener('change', async () => {
  const file = cadFileInput.files?.[0];
  if (!file) return;
  try {
    cadData = JSON.parse(await file.text());
    cadDropTarget.classList.add('loaded');
    cadFileName.innerHTML = `<span class="filename">${file.name}</span>`;
    const softCount = (cadData.soft_list ?? []).length;
    log(`CAD JSON 已加载: ${file.name}，soft_list 共 ${softCount} 项`, 'success');
    checkReady();
  } catch (e: any) {
    log(`CAD JSON 解析失败: ${e.message}`, 'error');
  }
});

templateInput.addEventListener('change', async () => {
  const file = templateInput.files?.[0];
  if (!file) return;
  try {
    templateData = JSON.parse(await file.text());
    buildTypeIdMap(templateData);
    tplDropTarget.classList.add('loaded');
    tplFileName.innerHTML = `<span class="filename">${file.name}</span>`;
    log(`Template JSON 已加载: ${file.name}，AllItemInfo ${templateData.AllItemInfo?.length ?? 0} 项`, 'success');
    checkReady();
    // Enable quick TypeId entry
    btnRenderTypeId.disabled = false;
    statusTypeId.textContent = '输入 TypeId 后点击渲染';
    statusTypeId.className   = 'status-bar';
  } catch (e: any) {
    log(`Template JSON 解析失败: ${e.message}`, 'error');
  }
});

function checkReady() {
  if (cadData && templateData) {
    btnParse.disabled = false;
    setStatus('就绪，点击「开始解析」', '');
  }
}

// ── Template index ────────────────────────────────────────────────────────────
function buildTypeIdMap(template: any) {
  typeIdToResIds.clear();
  for (const item of template.AllItemInfo ?? []) {
    const typeId = String(item.TypeId);
    const resIds = (item.ResList ?? [])
      .map((r: any) => String(r.ResId))
      .filter((id: string) => !!id);
    if (resIds.length > 0) {
      typeIdToResIds.set(typeId, resIds);
    }
  }
  log(`TypeId 索引构建完成: ${typeIdToResIds.size} 个 TypeId 有对应 ResId`);
}

// ── Main pipeline ─────────────────────────────────────────────────────────────
btnParse.addEventListener('click', async () => {
  if (!cadData || !templateData) {
    setStatus('请先上传两个文件', 'error');
    return;
  }

  btnParse.disabled = true;
  modelList.innerHTML = '';
  logEl.innerHTML    = '';
  progressWrap.classList.remove('visible');

  // Step 1: extract TypeIds from soft_list
  const softList: any[] = cadData.soft_list ?? [];
  if (softList.length === 0) {
    setStatus('CAD JSON 中未找到 soft_list 或列表为空', 'error');
    log('提示: soft_list 为空。已知的顶层 keys: ' + Object.keys(cadData).join(', '), 'warn');
    btnParse.disabled = false;
    return;
  }

  const uniqueTypeIds = [...new Set(softList.map((item: any) => String(item.TypeId)).filter(Boolean))];
  log(`soft_list: ${softList.length} 项，唯一 TypeId: ${uniqueTypeIds.length} 个`);

  // Step 2: map TypeId → ResId
  const allResIds: string[] = [];
  let unmappedCount = 0;
  for (const typeId of uniqueTypeIds) {
    const resIds = typeIdToResIds.get(typeId);
    if (resIds && resIds.length > 0) {
      allResIds.push(...resIds);
    } else {
      unmappedCount++;
    }
  }
  // Deduplicate
  const resIds = [...new Set(allResIds)];
  log(`TypeId 映射: ${resIds.length} 个 ResId（${unmappedCount} 个 TypeId 在模板中未找到）`);

  if (resIds.length === 0) {
    setStatus('没有 TypeId 能在 Template 中找到对应 ResId', 'error');
    btnParse.disabled = false;
    return;
  }

  // Step 3: fetch goods detail for each ResId (batched, 5 concurrent)
  setStatus(`查询中 (0 / ${resIds.length})...`, 'loading');
  setProgress(0, resIds.length);

  const parametricItems = await fetchParametricItems(resIds);

  // Step 4: render list
  if (parametricItems.length === 0) {
    setStatus('没有找到带 parameterizedJsonUrl 的模型', 'error');
    log('所有查询的 ResId 都没有 parameterizedJsonUrl 字段', 'warn');
  } else {
    setStatus(`找到 ${parametricItems.length} 个参数化模型`, 'success');
    log(`✓ ${parametricItems.length} 个参数化模型可渲染`, 'success');
    renderItemList(parametricItems);
  }

  btnParse.disabled = false;
});

// ── Batch-fetch goods details ─────────────────────────────────────────────────
interface ParametricItem {
  resId: string;
  name: string;
  parameterizedJsonUrl: string;
}

async function fetchParametricItems(resIds: string[]): Promise<ParametricItem[]> {
  const CONCURRENCY = 5;
  const items: ParametricItem[] = [];
  let done = 0;

  for (let i = 0; i < resIds.length; i += CONCURRENCY) {
    const batch = resIds.slice(i, i + CONCURRENCY);

    const results = await Promise.allSettled(
      batch.map(id => getGoodsDetail(id))
    );

    for (let j = 0; j < results.length; j++) {
      const r = results[j];
      const id = batch[j];

      if (r.status === 'rejected') {
        log(`ResId ${id}: 请求失败 — ${r.reason?.message ?? r.reason}`, 'warn');
        continue;
      }

      const detail = r.value;
      // Drill into data.modelDTO first; if not there, scan the whole response
      const modelDTO = detail?.data?.modelDTO ?? {};
      const url = findParameterizedJsonUrl(modelDTO) ?? findParameterizedJsonUrl(detail);

      if (url) {
        const name = modelDTO.name ?? detail?.data?.name ?? `ResId-${id}`;
        items.push({ resId: id, name, parameterizedJsonUrl: url });
        log(`✓ ResId ${id}: ${name}`, 'success');
      } else {
        log(`ResId ${id}: 无 parameterizedJsonUrl`);
      }
    }

    done += batch.length;
    setProgress(done, resIds.length);
    setStatus(`查询中 (${done} / ${resIds.length})...`, 'loading');
  }

  return items;
}

/** Recursively search for parameterizedJsonUrl in any object */
function findParameterizedJsonUrl(obj: any, depth = 0): string | null {
  if (!obj || typeof obj !== 'object' || depth > 5) return null;
  if (typeof obj.parameterizedJsonUrl === 'string' && obj.parameterizedJsonUrl) {
    return obj.parameterizedJsonUrl;
  }
  for (const val of Object.values(obj)) {
    const found = findParameterizedJsonUrl(val, depth + 1);
    if (found) return found;
  }
  return null;
}

// ── Render sidebar list ───────────────────────────────────────────────────────
function renderItemList(items: ParametricItem[]) {
  modelList.innerHTML = '';
  items.forEach((item, i) => {
    const el = document.createElement('div');
    el.className = 'model-item';
    el.innerHTML = `
      <div class="name">${item.name}</div>
      <div class="info">ResId: ${item.resId}</div>
      <div class="badges">
        <span class="badge badge-parametric">参数化</span>
        <span class="badge badge-res">${item.resId}</span>
      </div>
    `;
    el.addEventListener('click', () => {
      document.querySelectorAll('.model-item').forEach(e => e.classList.remove('active'));
      el.classList.add('active');
      renderParametricUrl(item.parameterizedJsonUrl, item.name);
    });
    modelList.appendChild(el);

    if (i === 0) {
      el.classList.add('active');
      renderParametricUrl(item.parameterizedJsonUrl, item.name);
    }
  });
}

// ── Parameter editor panel ────────────────────────────────────────────────────

/** Current resolve callback while the panel is open */
let _paramResolve: ((params: Array<{name: string; value: any}> | null) => void) | null = null;

// Persistent state for the current parametric model (survives across renders)
let _currentParamUrl: string | null = null;
let _currentParamLabel: string | null = null;
let _currentSolutionParams: SolutionParameter[] = [];
let _currentValues: Map<string, any> = new Map();

/**
 * Shows the parameter editor and returns a Promise.
 * Resolves with the edited [{name, value}] array on first "渲染",
 * or null on "默认值" / close.
 * Panel stays open after rendering so the user can tweak and re-render.
 */
function openParamEditor(
  params: SolutionParameter[],
  label: string
): Promise<Array<{name: string; value: any}> | null> {
  // Cancel any previous pending editor
  _paramResolve?.(null);

  _currentSolutionParams = params;
  _currentParamLabel = label;
  _currentValues = new Map<string, any>(params.map(p => [p.name, p.value]));

  paramPanelSubtitle.textContent = label;
  paramList.innerHTML = '';

  for (const param of params) {
    const item = document.createElement('div');
    item.className = 'param-item';

    const labelRow = document.createElement('div');
    labelRow.className = 'param-label';
    labelRow.innerHTML = `<span>${param.name}</span><span class="param-default">默认: ${param.value}</span>`;

    const input = document.createElement('input');
    input.className = 'param-input';
    input.type = param.type === 'NUMBER' ? 'number' : 'text';
    input.value = String(param.value);
    input.dataset.paramName = param.name;
    input.dataset.defaultValue = String(param.value);

    input.addEventListener('input', () => {
      const raw = input.value.trim();
      const v = param.type === 'NUMBER' ? Number(raw) : raw;
      _currentValues.set(param.name, v);
      input.classList.toggle('modified', raw !== input.dataset.defaultValue);
      // Sync active chip
      chips.querySelectorAll('.param-chip').forEach(c => {
        (c as HTMLElement).classList.toggle('active', (c as HTMLElement).dataset.val === raw);
      });
    });

    const chips = document.createElement('div');
    chips.className = 'param-chips';

    const opts = param.recommendedOptions ?? [];
    for (const opt of opts) {
      const chip = document.createElement('button');
      chip.className = 'param-chip';
      chip.textContent = opt.displayName || String(opt.value);
      chip.dataset.val = String(opt.value);
      if (String(opt.value) === String(param.value)) chip.classList.add('active');
      chip.addEventListener('click', () => {
        const v = param.type === 'NUMBER' ? Number(opt.value) : String(opt.value);
        input.value = String(opt.value);
        _currentValues.set(param.name, v);
        input.classList.toggle('modified', String(opt.value) !== input.dataset.defaultValue);
        chips.querySelectorAll('.param-chip').forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
      });
      chips.appendChild(chip);
    }

    item.appendChild(labelRow);
    item.appendChild(input);
    if (opts.length > 0) item.appendChild(chips);
    paramList.appendChild(item);
  }

  paramPanel.classList.add('open');
  // Ensure the confirm button shows "渲染" for the first render
  btnConfirmParams.textContent = '渲染';
  updateConfirmButtonState();

  return new Promise(resolve => {
    const closePanel = () => {
      btnConfirmParams.onclick = null;
      btnSkipParams.onclick    = null;
      btnClosePanel.onclick    = null;
      _paramResolve = null;
      _currentParamUrl = null;
      _currentParamLabel = null;
      _currentSolutionParams = [];
      _currentValues.clear();
      paramPanel.classList.remove('open');
    };

    _paramResolve = resolve;

    btnConfirmParams.onclick = () => {
      const edited = _currentSolutionParams.map(p => ({
        name: p.name,
        value: _currentValues.get(p.name) ?? p.value,
      }));
      // First render: resolve the promise so renderParametricUrl proceeds
      resolve(edited);
      // After first render, switch the button to re-render mode
      btnConfirmParams.textContent = '重新渲染';
      btnConfirmParams.className = 'btn btn-confirm';
      btnConfirmParams.onclick = () => {
        // Subsequent renders: directly trigger re-render
        if (_currentParamUrl) {
          const params = _currentSolutionParams.map(p => ({
            name: p.name,
            value: _currentValues.get(p.name) ?? p.value,
          }));
          log('重新渲染...', 'info');
          doRenderModel(_currentParamUrl, _currentParamLabel!, params);
        }
      };
      updateConfirmButtonState();
    };

    btnSkipParams.onclick = () => { closePanel(); resolve(null); };
    btnClosePanel.onclick = () => { closePanel(); resolve(null); };
  });
}

/** Enable/disable the confirm button based on whether there are any params to render */
function updateConfirmButtonState() {
  btnConfirmParams.disabled = _currentSolutionParams.length === 0;
}

// ── Fetch OBJ and render ──────────────────────────────────────────────────────

/** Core render function: fetches model with (optional) parameters and loads into viewer */
async function doRenderModel(
  url: string,
  label: string,
  editedParams?: Array<{name: string; value: any}>
) {
  setStatus(`调用 modelUrlToObj: ${label}...`, 'loading');
  log(`  URL: ${url.substring(0, 80)}...`);

  try {
    const result = await fetchModelObj(url, editedParams);

    // ── 解压后文件列表（始终输出）──────────────────────────────────────────
    const allFiles = Object.entries(result.files);
    if (allFiles.length > 0) {
      log(`解压后文件列表 (${allFiles.length} 个):`, 'info');
      for (const [name, content] of allFiles) {
        const sizeKB = (content.length / 1024).toFixed(1);
        const ext = name.split('.').pop()?.toUpperCase() ?? '?';
        log(`  📄 ${name}  [${ext}]  ${sizeKB} KB`, 'info');
      }
    } else {
      log(`响应 keys: ${Object.keys(result.raw ?? {}).join(', ')}`, 'warn');
      console.log('[modelUrlToObj raw response]', result.raw);
      for (const [k, v] of Object.entries(result.raw ?? {})) {
        if (typeof v === 'string')       log(`  ${k}: "${(v as string).substring(0, 80)}"`, 'info');
        else if (Array.isArray(v))       log(`  ${k}: Array[${(v as any[]).length}]`, 'info');
        else if (v && typeof v === 'object') log(`  ${k}: { ${Object.keys(v as object).join(', ')} }`, 'info');
      }
    }

    if (result.objs.length === 0) {
      log('未找到 .obj 文件', 'warn');
      setStatus('未找到 OBJ 文件', 'error');
      return;
    }

    log(`OBJ: ${result.objs.length} 个  MTL: ${result.mtls.length} 个`, 'success');
    await loadAndShow(result.objs[0].content, result.objs[0].filename);

    if (result.objs.length > 1) {
      log(`其他 OBJ: ${result.objs.slice(1).map(o => o.filename).join(', ')}`, 'info');
    }
  } catch (err: any) {
    setStatus('modelUrlToObj 失败: ' + err.message, 'error');
    log('错误: ' + err.message, 'error');
    console.error(err);
  }
}

async function renderParametricUrl(url: string, label: string) {
  setStatus(`加载参数: ${label}...`, 'loading');
  log(`▶ ${label}`);

  // Store for re-render via panel button
  _currentParamUrl = url;
  _currentParamLabel = label;

  // Step 1: fetch solution.json parameters and let user edit them
  let editedParams: Array<{name: string; value: any}> | undefined = undefined;
  try {
    const solutionParams = await fetchSolutionParams(url);
    if (solutionParams.length > 0) {
      log(`参数 ${solutionParams.length} 个，等待确认...`, 'info');
      const result = await openParamEditor(solutionParams, label);
      if (result) {
        editedParams = result;
        const changed = result.filter((p, i) => p.value !== solutionParams[i]?.value);
        log(changed.length > 0
          ? `参数已修改: ${changed.map(p => `${p.name}=${p.value}`).join(', ')}`
          : '参数未修改，使用默认值',
          'info');
      } else {
        // User clicked "默认值" or closed → render with defaults, close panel
        log('使用默认参数渲染', 'info');
        editedParams = undefined;
      }
    } else {
      log('此模型无可编辑参数，直接渲染', 'info');
      // Close panel if it was open from a previous model
      paramPanel.classList.remove('open');
    }
  } catch (err: any) {
    log(`获取参数失败 (${err.message})，直接渲染`, 'warn');
  }

  // Step 2: POST to modelUrlToObj (with or without modified parameters)
  await doRenderModel(url, label, editedParams);
}

async function loadAndShow(objContent: string, name: string) {
  setStatus(`渲染 ${name}...`, 'loading');
  log(`加载 OBJ: ${name} (${(objContent.length / 1024).toFixed(1)} KB)`);
  try {
    const model = await viewer.loadObjFromString(objContent, name);

    let meshCount = 0, vertexCount = 0;
    model.traverse(child => {
      if (child instanceof THREE.Mesh) {
        meshCount++;
        const pos = child.geometry.attributes.position;
        if (pos) vertexCount += pos.count;
      }
    });

    viewer.addModel(model);
    overlay.style.display = 'none';
    setStatus(`✓ ${name} — ${meshCount} 网格, ${vertexCount.toLocaleString()} 顶点`, 'success');
    log(`渲染完成: ${meshCount} 网格, ${vertexCount.toLocaleString()} 顶点`, 'success');
  } catch (err: any) {
    setStatus('渲染失败: ' + err.message, 'error');
    log('渲染失败: ' + err.message, 'error');
  }
}

// ── Toolbar ───────────────────────────────────────────────────────────────────
btnReset.addEventListener('click', () => { viewer.resetCamera(); log('重置视角'); });
btnWire.addEventListener('click', () => {
  const on = viewer.toggleWireframe();
  btnWire.textContent = on ? '实体' : '线框';
  log(`线框模式: ${on ? '开' : '关'}`);
});

// ── Quick TypeId Entry ────────────────────────────────────────────────────────
btnRenderTypeId.addEventListener('click', async () => {
  const raw = typeIdInput.value.trim();
  if (!raw || !templateData) return;

  // Support comma- or whitespace-separated list of TypeIds
  const typeIds = raw.split(/[,\s]+/).map(s => s.trim().toLowerCase()).filter(Boolean);

  // Collect all matching ResIds (de-duped)
  const resIds: string[] = [];
  for (const tid of typeIds) {
    const ids = typeIdToResIds.get(tid) ?? typeIdToResIds.get(tid.toUpperCase()) ?? [];
    resIds.push(...ids);
  }
  const uniqueResIds = [...new Set(resIds)];

  if (uniqueResIds.length === 0) {
    statusTypeId.textContent = `未在模板中找到 TypeId: "${raw}"`;
    statusTypeId.className   = 'status-bar error';
    return;
  }

  statusTypeId.textContent = `找到 ${uniqueResIds.length} 个 ResId，正在获取模型…`;
  statusTypeId.className   = 'status-bar';
  btnRenderTypeId.disabled = true;

  try {
    const items = await fetchParametricItems(uniqueResIds);
    if (items.length === 0) {
      statusTypeId.textContent = `TypeId "${raw}" 没有参数化模型`;
      statusTypeId.className   = 'status-bar error';
    } else {
      statusTypeId.textContent = `找到 ${items.length} 个参数化模型`;
      statusTypeId.className   = 'status-bar success';
      renderItemList(items);
      // Auto-render the first item
      const first = items[0];
      if (first.parameterizedJsonUrl) {
        await renderParametricUrl(first.parameterizedJsonUrl, first.name ?? first.resId);
      }
    }
  } catch (err: any) {
    statusTypeId.textContent = `错误: ${err.message}`;
    statusTypeId.className   = 'status-bar error';
    log(`TypeId 渲染失败: ${err.message}`, 'error');
  } finally {
    btnRenderTypeId.disabled = false;
  }
});

log('平台就绪 — 后端: http://localhost:3100', 'success');
