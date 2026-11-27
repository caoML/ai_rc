import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { companies, categories } from './lib/catalog.js';
import { createStore } from './lib/store.js';
import { createSyncService } from './lib/sources.js';
import { filterJobs, publicJob, effectiveStatus, validateManual, toCsv } from './lib/jobs.js';
import { networkInterfaces } from 'node:os';
import { loadModelConfig, createModelProvider } from './lib/llm.js';
import { createModelMatching } from './lib/model-matching.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const distDir = join(root, 'web', 'dist');

// 旧版原生单页保留在 /legacy.html，新版 React 产物由 dist 目录托管
const assets = new Map([
  ['/legacy.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/matching.js', ['matching.js', 'text/javascript; charset=utf-8']],
  ['/matching-engine.js', ['matching-engine.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']]
]);

const distTypes = new Map([
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.map', 'application/json; charset=utf-8'],
  ['.woff2', 'font/woff2'],
  ['.png', 'image/png']
]);

/** 读 dist/index.html 并把 nonce 占位符换成本次请求的一次性值 */
async function renderIndex(nonce) {
  const html = await readFile(join(distDir, 'index.html'), 'utf8');
  return html.replaceAll('__CSP_NONCE__', nonce);
}

function json(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}

async function readJson(request, maxBytes = 1024 * 1024) {
  if (!request.headers['content-type']?.includes('application/json')) {
    const error = new Error('请使用 application/json 请求'); error.statusCode = 415; throw error;
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > maxBytes) { const error = new Error(`请求不能超过 ${maxBytes / 1024} KB`); error.statusCode = 413; throw error; }
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(body || '{}'); } catch { const error = new Error('JSON 格式无效'); error.statusCode = 400; throw error; }
}

export const SYNC_INTERVAL_MS = 48 * 60 * 60 * 1000;

export function nextSyncDelay(lastSyncAt, now = Date.now()) {
  const last = Date.parse(lastSyncAt);
  return Number.isFinite(last) ? Math.max(0, last + SYNC_INTERVAL_MS - now) : 0;
}

export async function createApp({ storePath = join(root, 'data', 'store.json'), adminToken = randomBytes(24).toString('hex'), fetcher = fetch, autoSync = true, adapters = {}, modelProvider = null } = {}) {
  const store = await createStore(storePath);
  const sync = createSyncService(store, { fetcher, adapters });
  const matching = createModelMatching(modelProvider);
  const modelHosts = new Set(['localhost', '127.0.0.1', '[::1]', ...Object.values(networkInterfaces()).flat().filter(Boolean).map(item => item.address)]);
  const server = http.createServer({ maxHeaderSize: 65536 }, async (request, response) => {
    // antd 运行时注入 <style>，用一次性 nonce 放行，避免放开 'unsafe-inline'
    const nonce = randomBytes(16).toString('base64');
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
    response.setHeader('content-security-policy', `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'nonce-${nonce}'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`);
    try {
      const url = new URL(request.url, 'http://localhost');
      const path = url.pathname;
      if (path === '/api/matching/model/status' || path === '/api/matching/model') {
        const host = new URL(`http://${request.headers.host}`).hostname;
        if (!modelHosts.has(host)) return json(response, 403, { error: '模型入口只供本机或可信局域网试用' });
        if (request.method === 'GET' && path.endsWith('/status')) {
          const accessToken = randomBytes(24).toString('hex');
          matching.issueToken(accessToken);
          return json(response, 200, { ...matching.status(), accessToken });
        }
        if (request.method === 'POST' && path === '/api/matching/model') {
          const origin = request.headers.origin;
          if (!origin || ![`http://${request.headers.host}`, `https://${request.headers.host}`].includes(origin) || request.headers['sec-fetch-site'] === 'cross-site') return json(response, 403, { error: '拒绝跨站模型分析请求' });
          const body = await readJson(request, 65536);
          const cancellation = new AbortController();
          response.on('close', () => { if (!response.writableEnded) cancellation.abort(); });
          const result = await matching.run(body, store.get().jobs, { token: String(request.headers['x-model-access'] || ''), signal: cancellation.signal });
          result.results = result.results.filter(item => {
            const current = store.get().jobs.find(job => job.id === item.job.id);
            if (!current || effectiveStatus(current) === 'closed') return false;
            item.job.status = effectiveStatus(current);
            if (item.job.status !== 'open' && item.group === 'priority') {
              item.group = 'confirm';
              item.eligibility.state = 'unknown';
              item.eligibility.checks.push({ label: '岗位状态已变化，请重新确认', state: 'unknown', evidence: '' });
            }
            return true;
          });
          for (const group of ['priority', 'confirm', 'explore']) result.counts[group] = result.results.filter(item => item.group === group).length;
          result.results.sort((a, b) => ({ priority: 0, confirm: 1, explore: 2 }[a.group] - { priority: 0, confirm: 1, explore: 2 }[b.group]) || (b.score?.value || 0) - (a.score?.value || 0));
          return json(response, 200, result);
        }
        return json(response, 405, { error: '请求方法不支持' });
      }
      if (request.method === 'POST' || request.method === 'PUT' || request.method === 'DELETE') {
        const provided = Buffer.from(String(request.headers['x-admin-token'] || ''));
        const expected = Buffer.from(adminToken);
        if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return json(response, 401, { error: '维护密钥不正确；在服务启动终端查看 ADMIN_TOKEN' });
        const origin = request.headers.origin;
        if (origin && origin !== `http://${request.headers.host}` && origin !== `https://${request.headers.host}`) return json(response, 403, { error: '拒绝跨站写入请求' });
      }
      if (request.method === 'GET' && path === '/api/meta') {
        const state = store.get();
        const counts = { open: 0, unverified: 0, closed: 0 };
        for (const job of state.jobs) counts[effectiveStatus(job)]++;
        const activeCompanies = new Set(state.jobs.filter(job => effectiveStatus(job) === 'open').map(job => job.companyId));
        return json(response, 200, {
          version: '0.1.0', categories,
          companies: companies.map(company => ({
            ...company,
            sync: state.sources[company.id] || { status: company.adapter === 'manual' ? 'manual' : 'pending' },
            jobCount: state.jobs.filter(job => job.companyId === company.id && effectiveStatus(job) !== 'closed').length
          })),
          stats: { jobs: state.jobs.length, ...counts, companies: companies.length, activeCompanies: activeCompanies.size, connectedSources: companies.filter(company => company.adapter !== 'manual').length, successfulSources: Object.values(state.sources).filter(source => source.status === 'success').length },
          cities: [...new Set(state.jobs.flatMap(job => job.locations))].sort(),
          years: [...new Set(state.jobs.flatMap(job => job.gradYears))].sort(),
          lastSyncAt: state.lastSyncAt, sync: sync.status(), autoSync,
          lastSyncRun: state.lastSyncRun || null, syncIntervalMs: SYNC_INTERVAL_MS,
          nextSyncNote: autoSync ? '服务运行期间每 48 小时全量同步一次；网络异常保留旧数据' : '自动同步已关闭，可使用维护密钥手动同步'
        });
      }
      if (request.method === 'GET' && path === '/api/matching/catalog') {
        const fields = ['id', 'companyId', 'title', 'locations', 'region', 'sourceType', 'category', 'type', 'degree', 'degreeEvidence', 'gradYears', 'graduationEvidence', 'description', 'tags', 'status', 'lastVerifiedAt', 'deadline'];
        const jobs = store.get().jobs.filter(job => effectiveStatus(job) !== 'closed').map(job => {
          const item = { ...job, status: effectiveStatus(job) };
          return Object.fromEntries(fields.map(field => [field, item[field]]));
        });
        return json(response, 200, { jobs, updatedAt: store.get().lastSyncAt });
      }
      if (request.method === 'GET' && path === '/api/jobs') {
        const jobs = filterJobs(store.get().jobs, url.searchParams);
        const page = Math.max(1, Math.min(100000, Number.parseInt(url.searchParams.get('page'), 10) || 1));
        const pageSize = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get('pageSize'), 10) || 12));
        return json(response, 200, { total: jobs.length, page, pageSize, jobs: jobs.slice((page - 1) * pageSize, page * pageSize).map(job => publicJob(job)) });
      }
      if (request.method === 'GET' && path.startsWith('/api/jobs/')) {
        const id = decodeURIComponent(path.slice('/api/jobs/'.length));
        const job = store.get().jobs.find(item => item.id === id);
        return job ? json(response, 200, publicJob(job, Date.now(), true)) : json(response, 404, { error: '未找到该岗位' });
      }
      if (request.method === 'GET' && path === '/api/export') {
        response.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="aipos-jobs.csv"', 'cache-control': 'no-store' });
        return response.end(toCsv(filterJobs(store.get().jobs, url.searchParams)));
      }
      if (request.method === 'POST' && path === '/api/sync') {
        const body = await readJson(request);
        const task = sync.start({ companyIds: body.companyIds || null });
        return json(response, 202, { runId: task.runId, existing: task.existing, sync: sync.status() });
      }
      if (request.method === 'POST' && path === '/api/import') {
        const body = await readJson(request);
        const items = Array.isArray(body) ? body : body.jobs;
        if (!Array.isArray(items) || !items.length || items.length > 100) return json(response, 400, { error: '每次导入 1～100 个岗位，格式为 JSON 数组或 { jobs: [] }' });
        let jobs;
        try { jobs = items.map((item, index) => { try { return validateManual(item); } catch (error) { throw new Error(`第 ${index + 1} 条：${error.message}`); } }); }
        catch (error) { return json(response, 400, { error: error.message }); }
        if (new Set(jobs.map(job => job.id)).size !== jobs.length) return json(response, 400, { error: '同一批导入中存在重复的公司 / 岗位 ID' });
        await store.update(state => {
          const map = new Map(state.jobs.map(job => [job.id, job]));
          for (const job of jobs) map.set(job.id, { ...job, firstSeenAt: map.get(job.id)?.firstSeenAt || job.firstSeenAt });
          state.jobs = [...map.values()];
        });
        return json(response, 200, { imported: jobs.length });
      }
      if (request.method === 'GET' && assets.has(path)) {
        const [file, type] = assets.get(path);
        response.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' });
        return response.end(await readFile(join(root, 'public', file)));
      }
      if (request.method === 'GET' && path === '/') {
        try {
          const html = await renderIndex(nonce);
          response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
          return response.end(html);
        } catch {
          response.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
          return response.end('<meta charset="utf-8"><p>前端产物不存在。请先执行 <code>cd web &amp;&amp; npm install &amp;&amp; npm run build</code>，或访问 <a href="/legacy.html">/legacy.html</a> 使用旧版页面。</p>');
        }
      }
      if (request.method === 'GET' && path.startsWith('/assets/')) {
        const name = path.slice('/assets/'.length);
        // 只允许构建产物的扁平文件名，挡掉 ../ 之类的路径穿越
        if (!/^[\w.-]+$/.test(name)) return json(response, 404, { error: '未找到该页面或接口' });
        const type = distTypes.get(name.slice(name.lastIndexOf('.')));
        if (!type) return json(response, 404, { error: '未找到该页面或接口' });
        try {
          const file = await readFile(join(distDir, 'assets', name));
          // 文件名自带内容 hash，可长期缓存
          response.writeHead(200, { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' });
          return response.end(file);
        } catch { return json(response, 404, { error: '未找到该资源' }); }
      }
      if (path === '/favicon.ico') { response.writeHead(204); return response.end(); }
      json(response, 404, { error: '未找到该页面或接口' });
    } catch (error) {
      if (!response.headersSent) json(response, error.statusCode || 500, { error: error.statusCode ? error.message : '服务暂时不可用，请查看终端日志' });
      else response.end();
      if (!error.statusCode) console.error(error);
    }
  });
  server.requestTimeout = 110000;
  server.headersTimeout = 10000;
  return { server, store, sync, adminToken };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT || 3180);
  const host = process.env.HOST || '127.0.0.1';
  const autoSync = process.env.AUTO_SYNC !== 'false';
  const modelProvider = createModelProvider(await loadModelConfig(join(root, '..', '.env')));
  const app = await createApp({ adminToken: process.env.ADMIN_TOKEN || undefined, autoSync, modelProvider });
  let timer = null;
  let stopping = false;
  const schedule = () => {
    if (!autoSync || stopping) return;
    const dueAt = Date.now() + nextSyncDelay(app.store.get().lastSyncAt);
    timer = setTimeout(async () => {
      const remaining = nextSyncDelay(app.store.get().lastSyncAt);
      if (remaining > 0) { schedule(); return; }
      try { console.log('全量同步完成：', await app.sync.run()); }
      catch (error) { console.error(error.message); }
      if (stopping) return;
      const delay = nextSyncDelay(app.store.get().lastSyncAt);
      if (delay === 0) {
        timer = setTimeout(schedule, 60000);
        timer.unref();
      } else schedule();
    }, Math.max(0, dueAt - Date.now()));
    timer.unref();
  };
  app.server.on('error', error => { console.error(`无法启动服务：${error.message}`); process.exitCode = 1; });
  app.server.listen(port, host, () => {
    console.log(`AI POS 已启动：http://${host}:${port}`);
    console.log(`维护密钥 ADMIN_TOKEN=${app.adminToken}`);
    console.log('在页面“数据维护”中填写密钥即可同步或补录；不要公开此密钥。');
    schedule();
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopping = true; if (timer) clearTimeout(timer); app.server.close(() => process.exit(0)); });
}
