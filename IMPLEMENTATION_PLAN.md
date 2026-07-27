# 参数化验证平台 - 重构计划

## 当前问题
前端直接接受 solution JSON URL，这是错误的。正确流程应该是：

**CAD JSON → 提取 TypeId → 模板查找 ResId → getGoodsDetailById → 提取 parameterizedJsonUrl → modelUrlToObj → 渲染 OBJ**

## 正确的数据流

```
┌─────────────────────┐
│  CAD JSON 文件      │  (Drawing2.json)
│  soft_list[].TypeId │
└──────────┬──────────┘
           │
           ▼
┌─────────────────────────────┐
│  Template JSON 文件          │  (606 items)
│  AllItemInfo[]               │
│    .TypeId → .ResList[].ResId│
└──────────┬──────────────────┘
           │
           ▼  (for each ResId)
┌────────────────────────────────────────────┐
│  GET /api/getGoodsDetail?id={ResId}        │
│  → i.bim-zeus.home.ke.com                  │
│  ← { data: { modelDTO: { ...              │
│         parameterizedJsonUrl: "https://..." │
│       }}}                                   │
└──────────┬─────────────────────────────────┘
           │
           ▼  (仅对有 parameterizedJsonUrl 的项)
┌────────────────────────────────────────┐
│  POST /api/modelUrlToObj               │
│  → beinuan.ke.com (已实现)             │
│  ← zstd compressed OBJ files           │
└──────────┬─────────────────────────────┘
           │
           ▼
┌─────────────────────┐
│  Three.js 渲染      │
└─────────────────────┘
```

## 需要修改的文件

### 1. `backend/server.js`
**新增端点:**
```javascript
// 代理 getGoodsDetailById
app.get('/api/getGoodsDetail', async (req, res) => {
  const { id } = req.query;
  // HTTP (非 HTTPS) - 内网地址
  const apiUrl = `http://i.bim-zeus.home.ke.com/api/resGoods/getGoodsDetailById?id=${id}`;
  // 请求并返回 JSON
});
```

**保留现有端点:**
- `POST /api/modelUrlToObj` (已实现，无需修改)

### 2. `frontend/src/api.ts`
**新增函数:**
```typescript
export interface GoodsDetail {
  data?: {
    modelDTO?: {
      name?: string;
      parameterizedJsonName?: string;
      parameterizedJsonUrl?: string;
      // ... 其他字段
    };
  };
}

export async function getGoodsDetail(resId: string): Promise<GoodsDetail> {
  const res = await fetch(`${BACKEND}/api/getGoodsDetail?id=${resId}`);
  if (!res.ok) throw new Error(`getGoodsDetail failed: ${res.status}`);
  return res.json();
}
```

**保留现有:**
- `fetchModelObj()` (已实现，无需修改)

### 3. `frontend/index.html`
**UI 修改:**

替换当前的 URL textarea 为两个文件上传区:

```html
<div class="section">
  <div class="section-title">CAD JSON 文件</div>
  <input type="file" id="cadFile" accept=".json" class="file-input" />
  <div class="file-info" id="cadFileInfo">未选择文件</div>
</div>

<div class="section">
  <div class="section-title">Template JSON 文件</div>
  <input type="file" id="templateFile" accept=".json" class="file-input" />
  <div class="file-info" id="templateFileInfo">未选择文件</div>
</div>

<div class="section">
  <button class="btn btn-primary" id="btnParse">开始解析</button>
  <div class="progress-bar" id="progress">
    <div class="progress-fill"></div>
    <div class="progress-text">0 / 0</div>
  </div>
  <div class="status-bar" id="status">就绪</div>
</div>
```

**保留:**
- 模型列表区
- 日志区
- Canvas 区
- Toolbar

### 4. `frontend/src/main.ts`
**完全重写解析管道:**

```typescript
// 全局状态
let cadData: any = null;
let templateData: any = null;
let typeIdToResMap: Map<string, string[]> = new Map();

// 文件加载
cadFileInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  cadData = JSON.parse(await file.text());
  log(`CAD JSON 已加载: ${Object.keys(cadData).join(', ')}`);
});

templateFileInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  templateData = JSON.parse(await file.text());
  buildTypeIdMap(templateData);
  log(`Template JSON 已加载: ${templateData.AllItemInfo.length} 项`);
});

// 构建 TypeId → ResId[] 映射
function buildTypeIdMap(template: any) {
  typeIdToResMap.clear();
  for (const item of template.AllItemInfo || []) {
    const typeId = String(item.TypeId);
    const resIds = (item.ResList || []).map(r => String(r.ResId));
    if (resIds.length > 0) {
      typeIdToResMap.set(typeId, resIds);
    }
  }
}

// 主解析按钮
btnParse.addEventListener('click', async () => {
  if (!cadData || !templateData) {
    setStatus('请先上传 CAD 和 Template JSON', 'error');
    return;
  }

  // 1. 提取 soft_list 中的所有 TypeId
  const softList = cadData.soft_list || [];
  const typeIds = [...new Set(softList.map(item => String(item.TypeId)))];
  log(`soft_list 中找到 ${typeIds.length} 个唯一 TypeId`);

  // 2. 查找对应的 ResId 列表
  const resIds: string[] = [];
  for (const typeId of typeIds) {
    const ids = typeIdToResMap.get(typeId) || [];
    resIds.push(...ids);
  }
  log(`映射到 ${resIds.length} 个 ResId`);

  // 3. 并发请求 getGoodsDetailById (限制并发数)
  const parametricItems = await fetchParametricItems(resIds);
  log(`找到 ${parametricItems.length} 个参数化模型`);

  // 4. 显示模型列表
  renderItemList(parametricItems);
});

// 并发获取 goods detail (限制并发数为 5)
async function fetchParametricItems(resIds: string[]) {
  const items = [];
  const CONCURRENCY = 5;
  
  for (let i = 0; i < resIds.length; i += CONCURRENCY) {
    const batch = resIds.slice(i, i + CONCURRENCY);
    const results = await Promise.allSettled(
      batch.map(id => getGoodsDetail(id))
    );
    
    for (let j = 0; j < results.length; j++) {
      if (results[j].status === 'fulfilled') {
        const detail = results[j].value;
        const url = detail?.data?.modelDTO?.parameterizedJsonUrl;
        if (url) {
          items.push({
            resId: batch[j],
            name: detail?.data?.modelDTO?.name || `ResId-${batch[j]}`,
            parameterizedJsonUrl: url
          });
        }
      }
    }
    
    updateProgress(i + batch.length, resIds.length);
  }
  
  return items;
}
```

**保留:**
- `renderParametricUrl()` - 渲染单个模型的逻辑
- `loadAndShow()` - OBJ 加载和 Three.js 渲染
- Toolbar 按钮处理 (重置视角、线框模式)

## 实施步骤

1. **backend/server.js** - 添加 `/api/getGoodsDetail` 端点
2. **frontend/src/api.ts** - 添加 `getGoodsDetail()` 函数
3. **frontend/index.html** - 修改 UI (文件上传 + 进度条)
4. **frontend/src/main.ts** - 重写解析管道
5. **测试** - 使用 Drawing2.json + Template JSON

## 并发控制策略

由于可能有几十个 ResId 需要查询，使用批次处理:
- 每批 5 个并发请求
- 使用 `Promise.allSettled` 避免单个失败导致全部失败
- 实时更新进度条

## 注意事项

1. **CORS**: `i.bim-zeus.home.ke.com` 是内网地址，必须通过后端代理
2. **HTTP vs HTTPS**: getGoodsDetail 是 HTTP 而非 HTTPS
3. **错误处理**: 某些 ResId 可能不存在或没有 parameterizedJsonUrl，需要优雅降级
4. **性能**: 避免同时发起几十个请求，使用批次 + 并发限制
