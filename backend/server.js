import express from 'express';
import cors from 'cors';
import http from 'http';
import https from 'https';
import { decompress } from 'fzstd';

const app = express();
app.use(cors());
app.use(express.json());

// ── Health check ─────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// ── Proxy: GET /api/getGoodsDetail?id=<resId> ─────────────────────────────────
// Proxies to: http://i.bim-zeus.home.ke.com/api/resGoods/getGoodsDetailById?id=<resId>
app.get('/api/getGoodsDetail', async (req, res) => {
  const { id } = req.query;
  if (!id) {
    return res.status(400).json({ error: 'id is required' });
  }

  console.log('[getGoodsDetail] id:', id);

  try {
    const data = await httpGet(
      `http://i.bim-zeus.home.ke.com/api/resGoods/getGoodsDetailById?id=${encodeURIComponent(id)}`
    );
    res.json(data);
  } catch (err) {
    console.error('[getGoodsDetail] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── Proxy: GET /api/fetchJson?url=<url> ───────────────────────────────────────
// Fetches any external JSON (used to read solution.json for parameters)
app.get('/api/fetchJson', async (req, res) => {
  const { url } = req.query;
  if (!url) return res.status(400).json({ error: 'url is required' });
  console.log('[fetchJson] url:', String(url).substring(0, 100));
  try {
    const data = await httpGet(String(url));
    res.json(data);
  } catch (err) {
    console.error('[fetchJson] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── Proxy: POST /api/modelUrlToObj ────────────────────────────────────────────
// Body: { url: string, parameters?: Array<{name, value}> }
app.post('/api/modelUrlToObj', async (req, res) => {
  const { url, parameters } = req.body;
  if (!url) {
    return res.status(400).json({ error: 'url is required' });
  }

  const payload = {
    url,
    materialIdDedup: true,
    mergeGeometry: true,
    useCache: true,
    generateWireframe: false,
    checkSize: false,
  };
  // Only include parameters when the caller sends a non-empty array
  if (Array.isArray(parameters) && parameters.length > 0) {
    payload.parameters = parameters;
  }
  const body = JSON.stringify(payload);

  if (parameters?.length) {
    console.log('[modelUrlToObj] with parameters:', JSON.stringify(parameters).substring(0, 200));
  }

  console.log('[modelUrlToObj] url:', url.substring(0, 100));

  try {
    const apiRes = await new Promise((resolve, reject) => {
      const req = https.request(
        {
          hostname: 'beinuan.ke.com',
          path: '/mortise-api/parameter/modelUrlToObj',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
          },
        },
        resolve
      );
      req.on('error', reject);
      req.write(body);
      req.end();
    });

    const chunks = [];
    apiRes.on('data', (c) => chunks.push(c));
    await new Promise((resolve, reject) => {
      apiRes.on('end', resolve);
      apiRes.on('error', reject);
    });

    const raw = Buffer.concat(chunks);
    console.log('[modelUrlToObj] Received', raw.length, 'bytes, HTTP', apiRes.statusCode);

    if (apiRes.statusCode !== 200) {
      const preview = raw.toString('utf8', 0, 200);
      console.error('[modelUrlToObj] Non-200:', preview);
      return res.status(apiRes.statusCode).json({ error: 'upstream error', status: apiRes.statusCode, preview });
    }

    // Detect zstd (magic: 28 B5 2F FD) and decompress
    let payload = raw;
    const isZstd =
      raw.length >= 4 &&
      raw[0] === 0x28 &&
      raw[1] === 0xb5 &&
      raw[2] === 0x2f &&
      raw[3] === 0xfd;

    if (isZstd) {
      console.log('[modelUrlToObj] Detected zstd, decompressing...');
      payload = Buffer.from(decompress(raw));
      console.log('[modelUrlToObj] Decompressed:', raw.length, '->', payload.length, 'bytes');
    } else {
      console.log('[modelUrlToObj] Not zstd (first 4 bytes:', raw.slice(0, 4).toString('hex'), ')');
    }

    // Robust JSON parse
    let text = payload.toString('utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // strip BOM

    console.log('[modelUrlToObj] Content preview:', JSON.stringify(text.substring(0, 120)));

    let data;
    try {
      data = JSON.parse(text);
    } catch (parseErr) {
      const firstBrace = text.search(/[{[]/);
      if (firstBrace > 0) {
        console.warn('[modelUrlToObj] JSON.parse failed, retrying from pos', firstBrace);
        try {
          data = JSON.parse(text.slice(firstBrace));
        } catch {
          return res.status(200).json({
            __parseError: parseErr.message,
            __rawPreview: text.substring(0, 500),
            __totalBytes: text.length,
          });
        }
      } else {
        return res.status(200).json({
          __parseError: parseErr.message,
          __rawPreview: text.substring(0, 500),
          __totalBytes: text.length,
        });
      }
    }

    console.log('[modelUrlToObj] Parsed OK, keys:', Object.keys(data ?? {}).join(', '));
    res.json(data);
  } catch (err) {
    console.error('[modelUrlToObj] Error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Simple HTTP GET helper, returns parsed JSON */
function httpGet(url) {
  return new Promise((resolve, reject) => {
    const proto = url.startsWith('https') ? https : http;
    const req = proto.get(url, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        try {
          resolve(JSON.parse(text));
        } catch {
          reject(new Error(`JSON.parse failed (status ${res.statusCode}): ${text.substring(0, 200)}`));
        }
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(10000, () => {
      req.destroy(new Error('Request timeout'));
    });
  });
}

const PORT = process.env.PORT || 3100;
app.listen(PORT, () => {
  console.log(`Backend running on http://localhost:${PORT}`);
});
