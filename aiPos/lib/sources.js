import { companies } from './catalog.js';
import { normalizeGreenhouse } from './jobs.js';
import { fetchTencent, fetchNetease, fetchBytedance } from './domestic.js';

export async function fetchGreenhouse(company, fetcher = fetch) {
  const response = await fetcher(company.endpoint, {
    headers: { accept: 'application/json', 'user-agent': 'aiPos-MVP/0.1 (public job board reader)' },
    signal: AbortSignal.timeout(25000), redirect: 'error'
  });
  if (!response.ok) throw new Error(`公开 API 返回 HTTP ${response.status}；未尝试绕过访问限制`);
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('接口未返回 JSON；保留旧数据');
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > 15 * 1024 * 1024) throw new Error('接口响应过大，已停止同步');
    chunks.push(chunk);
  }
  const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!Array.isArray(result.jobs) || result.jobs.length > 20000) throw new Error('岗位列表结构变化；保留旧数据');
  const now = new Date().toISOString();
  const ids = new Set();
  const jobs = [];
  for (const raw of result.jobs) {
    if (!Number.isSafeInteger(raw.id) || typeof raw.title !== 'string' || typeof raw.content !== 'string' || !raw.absolute_url) throw new Error('岗位关键字段缺失；保留旧数据');
    ids.add(`${company.id}:${raw.id}`);
    const job = normalizeGreenhouse(raw, company, now);
    if (job) jobs.push(job);
  }
  return { jobs, ids, total: result.jobs.length, complete: true, scope: 'Greenhouse 公开岗位列表全量' };
}

export async function applySnapshot(store, company, snapshot, now = new Date().toISOString()) {
  await store.update(state => {
    const existing = new Map(state.jobs.map(job => [job.id, job]));
    for (const incoming of snapshot.jobs) {
      const previous = existing.get(incoming.id);
      if (previous?.sourceType === 'manual') continue;
      existing.set(incoming.id, { ...incoming, firstSeenAt: previous?.firstSeenAt || incoming.firstSeenAt });
    }
    const matchedIds = new Set(snapshot.jobs.map(job => job.id));
    state.excludedJobs ||= [];
    for (const job of existing.values()) {
      if (job.companyId !== company.id || job.sourceType !== 'api') continue;
      if (snapshot.closedIds?.has(job.id)) {
        job.status = 'closed';
        job.lastVerifiedAt = now;
        job.missingCount = 0;
        continue;
      }
      if (snapshot.ids.has(job.id) && !matchedIds.has(job.id)) {
        state.excludedJobs.push({ ...job, excludedAt: now, exclusionReason: '官网岗位已不符合 AI 校招 / 学生实习收录规则' });
        existing.delete(job.id);
      } else if (snapshot.complete !== false && !snapshot.ids.has(job.id)) {
        job.missingCount = (job.missingCount || 0) + 1;
        job.status = 'unverified';
      }
    }
    state.jobs = [...existing.values()];
    state.sources[company.id] = {
      status: 'success', lastAttemptAt: now, lastSuccessAt: now, error: null,
      totalFetched: snapshot.total, matchedJobs: snapshot.jobs.length,
      complete: snapshot.complete !== false, availableTotal: snapshot.availableTotal ?? null,
      scope: snapshot.scope || null, queries: snapshot.queries || null
    };
  });
}

export function createSyncService(store, { fetcher = fetch, cooldownMs = 60000, adapters = {} } = {}) {
  const readers = { greenhouse: fetchGreenhouse, tencent: fetchTencent, netease: fetchNetease, bytedance: fetchBytedance, ...adapters };
  let active = null;
  let lastStarted = 0;
  let progress = { running: false, runId: null, currentCompany: null, completed: 0, total: companies.filter(company => company.adapter !== 'manual').length, results: [], error: null, detail: null };
  const service = {
    status: () => structuredClone(progress),
    start({ force = false, companyIds = null } = {}) {
      if (companyIds && (!Array.isArray(companyIds) || !companyIds.length || companyIds.some(id => !companies.some(company => company.id === id && company.adapter !== 'manual')))) {
        const error = new Error('请选择已接入的企业 ID'); error.statusCode = 400; throw error;
      }
      if (active) return { runId: progress.runId, promise: active, existing: true };
      if (!force && Date.now() - lastStarted < cooldownMs) {
        const error = new Error('请稍后再同步；公开接口至少间隔一分钟访问'); error.statusCode = 429; throw error;
      }
      lastStarted = Date.now();
      const sources = companies.filter(company => company.adapter !== 'manual' && (!companyIds || companyIds.includes(company.id)));
      progress = { running: true, runId: `${lastStarted}-${Math.random().toString(36).slice(2, 10)}`, startedAt: new Date().toISOString(), finishedAt: null, currentCompany: null, completed: 0, total: sources.length, results: [], error: null, detail: null };
      active = (async () => {
        const results = [];
        try {
          for (const company of sources) {
            progress.currentCompany = company.name;
            progress.detail = null;
            try {
              const snapshot = await readers[company.adapter](company, fetcher, { onProgress: detail => { progress.detail = detail; } });
              await applySnapshot(store, company, snapshot);
              results.push({ companyId: company.id, success: true, complete: snapshot.complete !== false, jobs: snapshot.jobs.length, fetched: snapshot.total });
            } catch (error) {
              await store.update(state => {
                state.sources[company.id] = { ...state.sources[company.id], status: 'error', lastAttemptAt: new Date().toISOString(), error: error.message.slice(0, 300) };
              });
              results.push({ companyId: company.id, success: false, error: error.message });
            }
            progress.completed++;
            progress.results = [...results];
          }
          await store.update(state => { state.lastSyncAt = new Date().toISOString(); state.lastSyncRun = { runId: progress.runId, results, finishedAt: state.lastSyncAt }; });
          return results;
        } catch (error) {
          progress.error = error.message;
          throw error;
        } finally {
          progress.running = false;
          progress.currentCompany = null;
          progress.finishedAt = new Date().toISOString();
          active = null;
        }
      })();
      active.catch(() => {});
      return { runId: progress.runId, promise: active, existing: false };
    },
    async run(options) { return service.start(options).promise; }
  };
  return service;
}
