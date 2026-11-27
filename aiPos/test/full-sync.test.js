import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { collectPages, fetchTencent, fetchNetease, fetchBytedance, normalizeDomestic } from '../lib/domestic.js';
import { companyById } from '../lib/catalog.js';
import { createApp, SYNC_INTERVAL_MS, nextSyncDelay } from '../server.js';
import { createStore } from '../lib/store.js';
import { applySnapshot } from '../lib/sources.js';

const reply = data => new Response(JSON.stringify({ code: 200, status: 0, data }), { headers: { 'content-type': 'application/json' } });
const description = '参与人工智能平台开发，负责模型接入、服务部署和应用工程化。';
const requirement = '本科及以上学历，具备 Python 编程经验。';
const progress = () => {};
async function temporary(t) {
  const root = fileURLToPath(new URL('../data/', import.meta.url));
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'test-full-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return join(directory, 'store.json');
}

test('分页读取超过原50条上限，完整去重且使用服务端实际页大小', async () => {
  const all = Array.from({ length: 251 }, (_, index) => ({ id: index + 1 }));
  const calls = [];
  const result = await collectPages(async (page, size) => {
    calls.push([page, size]);
    const actual = Math.min(size, 50);
    return { items: all.slice((page - 1) * actual, page * actual), total: all.length };
  }, item => item.id, { pauseMs: 0, onProgress: progress });
  assert.equal(result.records.size, 251);
  assert.equal(result.pages, 6);
  assert.equal(result.complete, true);
  assert.deepEqual(calls[1], [2, 50]);
});

test('官网重复页或中途空页报错，总量变化只能标记部分读取', async () => {
  await assert.rejects(() => collectPages(async () => ({ items: [{ id: 1 }], total: 3 }), item => item.id, { pauseMs: 0 }), /未前进/);
  await assert.rejects(() => collectPages(async page => ({ items: page === 1 ? [{ id: 1 }] : [], total: 3 }), item => item.id, { pauseMs: 0 }), /未前进/);
  const result = await collectPages(async page => ({ items: [{ id: page }], total: page === 1 ? 3 : 2 }), item => item.id, { pauseMs: 0 });
  assert.equal(result.complete, false);
});

test('腾讯全量遍历多页多项目，包含100条之后的AI实习岗位', async () => {
  const items = Array.from({ length: 205 }, (_, index) => ({ postId: String(index + 1), projectId: index === 204 ? 2 : 1, positionTitle: index === 204 ? 'AI Agent开发工程师' : '普通后台开发', workCities: '深圳' }));
  let lists = 0;
  const fetcher = async (url, options) => {
    if (url.includes('getProjectMapping')) return reply([{ subProjectList: [{ status: 1, mappingId: 1, projectId: '1', projectName: '2027校园招聘' }, { status: 1, mappingId: 2, projectId: '2', projectName: '日常实习' }] }]);
    if (url.includes('searchPosition')) {
      const body = JSON.parse(options.body); lists++;
      assert.equal(body.keyword, ''); assert.deepEqual(body.projectMappingIdList, [1, 2]);
      return reply({ count: items.length, positionList: items.slice((body.pageIndex - 1) * body.pageSize, body.pageIndex * body.pageSize) });
    }
    if (url.includes('getJobDetailsByPostId')) return reply({ postId: '205', desc: description, request: requirement, workCityList: ['深圳'] });
    throw new Error('unexpected request');
  };
  const snapshot = await fetchTencent(companyById.get('tencent'), fetcher, { pauseMs: 0 });
  assert.equal(lists, 3); assert.equal(snapshot.total, 205); assert.equal(snapshot.complete, true);
  assert.equal(snapshot.jobs[0].type, 'internship'); assert.equal(snapshot.jobs[0].sourceJobId, '205');
});

test('腾讯未知校招项目停止写入而不是伪装全量完成', async () => {
  const fetcher = async url => url.includes('getProjectMapping')
    ? reply([{ subProjectList: [{ status: 1, mappingId: 1, projectId: '1', projectName: '2027校园招聘' }] }])
    : reply({ count: 1, positionList: [{ postId: '1', projectId: 999, positionTitle: 'AI工程师' }] });
  await assert.rejects(() => fetchTencent(companyById.get('tencent'), fetcher, { pauseMs: 0 }), /未识别/);
});

test('网易覆盖互联网、互娱、雷火、AI专项与日常实习， closed项目不查询岗位', async () => {
  const queried = [];
  const fetcher = async (value, options) => {
    const url = new URL(value);
    if (url.pathname.includes('navigation/list')) return reply([
      { title: '应届生', children: [{ title: '校园招聘', link: 'https://campus.163.com/app/job/position?id=103' }, { title: '互娱校招', link: 'https://campus.game.163.com/app/job/position?id=102' }, { title: '雷火校园招聘', link: 'https://leihuo.163.com/campus/#/full' }] },
      { title: '实习生', children: [{ title: 'AI实习专项', link: 'https://campus.game.163.com/app/job/position?id=75' }, { title: '日常实习', link: 'https://hr.163.com/job-list.html?workType=1' }] }
    ]);
    const id = url.searchParams.get('projectId');
    if (url.pathname.includes('/banner')) return reply({ projectStatus: id === '73' ? 0 : 1, projectName: id === '75' ? 'AI实习专项' : `2027届校园招聘项目${id}` });
    if (url.pathname.includes('getJobList')) {
      queried.push(id);
      return reply({ total: 1, list: [{ id: Number(id), projectId: Number(id), positionName: 'AI工程师', positionDescription: description, positionRequirement: requirement, workPlaceName: '杭州' }] });
    }
    if (url.pathname.includes('queryPage')) {
      assert.equal(JSON.parse(options.body).workType, '1');
      return reply({ total: 1, list: [{ id: 103, name: 'AI开发实习生', workType: '1', description, requirement, workPlaceNameList: ['杭州市'] }] });
    }
    throw new Error('unexpected request');
  };
  const snapshot = await fetchNetease(companyById.get('netease'), fetcher, { pauseMs: 0, discoverLeihuo: async () => [{ host: 'campus.163.com', id: '77', type: 'graduate' }, { host: 'campus.163.com', id: '73', type: 'internship' }] });
  assert.equal(snapshot.complete, true); assert.equal(snapshot.jobs.length, 5);
  assert.equal(queried.includes('73'), false);
  assert.equal(snapshot.jobs.find(job => job.sourceJobId === '75').type, 'internship');
  assert.equal(snapshot.jobs.find(job => job.sourceJobId === 'hr-103').type, 'internship');
  assert.equal(snapshot.ids.size, 5); assert.equal(snapshot.queries.length, 6);
});

test('字节无关键词读取所有页，并在结束后关闭浏览器', async () => {
  const items = Array.from({ length: 205 }, (_, index) => ({ id: String(index + 1), title: index === 204 ? 'AI Agent开发工程师' : '普通后台开发', description, requirement, city_list: [{ name: '北京' }], recruit_type: { name: '正式', parent: { name: '校招' } }, job_subject: { name: { i18n: '2027校园招聘' } } }));
  let closed = false;
  let current = 0;
  let responseResolve;
  const page = {
    waitForResponse: () => new Promise(resolve => { responseResolve = resolve; }),
    async goto(value) {
      const url = new URL(value); assert.equal(url.searchParams.has('keywords'), false);
      const number = Number(url.searchParams.get('current')); const size = Number(url.searchParams.get('limit')); current++;
      responseResolve({ ok: () => true, json: async () => ({ code: 0, data: { count: items.length, job_post_list: items.slice((number - 1) * size, number * size) } }) });
    }
  };
  const snapshot = await fetchBytedance(companyById.get('bytedance'), fetch, { pauseMs: 0, launchBrowser: async () => ({ newPage: async () => page, close: async () => { closed = true; } }) });
  assert.equal(closed, true); assert.equal(current, 3); assert.equal(snapshot.total, 205); assert.equal(snapshot.complete, true);
  assert.equal(snapshot.jobs[0].sourceJobId, '205'); assert.equal(snapshot.queries[0].keyword, '');
});

test('字节等待响应失败能够被捕获并关闭浏览器，不会未处理拒绝', async () => {
  let closed = false;
  await assert.rejects(() => fetchBytedance(companyById.get('bytedance'), fetch, { launchBrowser: async () => ({
    newPage: async () => ({ waitForResponse: () => Promise.reject(new Error('response timeout')), goto: async () => { await new Promise(resolve => setTimeout(resolve, 10)); } }),
    close: async () => { closed = true; }
  }) }), /response timeout/);
  assert.equal(closed, true);
});

test('空详情仍保留官网岗位但标为待核实，不编造资格', () => {
  const job = normalizeDomestic({ company: companyById.get('tencent'), id: 'empty', title: 'AI工程师', type: 'graduate', description: '', requirement: '', locations: ['深圳'], applyUrl: 'https://join.qq.com/', sourceUrl: 'https://join.qq.com/', projectName: '校园招聘', raw: {} });
  assert.equal(job.status, 'unverified'); assert.equal(job.contentComplete, false); assert.equal(job.degree, null);
});

test('同步HTTP立即202，鉴权和冷却有效，任务完成可轮询；频率48小时', async t => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const app = await createApp({ storePath: await temporary(t), adminToken: 'test-secret', autoSync: false, adapters: { tencent: async () => { await pending; return { jobs: [], ids: new Set(), total: 0, complete: true }; } } });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => app.server.close(resolve)));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const post = (ids = ['tencent'], token = 'test-secret') => fetch(`${base}/api/sync`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-token': token }, body: JSON.stringify({ companyIds: ids }), signal: AbortSignal.timeout(2000) });
  assert.equal((await post(['tencent'], 'wrong')).status, 401);
  assert.equal((await post(['unknown'])).status, 400);
  const response = await post(); assert.equal(response.status, 202);
  const task = await response.json(); assert.equal(task.sync.running, true);
  const duplicate = await (await post()).json(); assert.equal(duplicate.runId, task.runId); assert.equal(duplicate.existing, true);
  finish();
  for (let attempt = 0; attempt < 50 && app.sync.status().running; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
  const meta = await (await fetch(`${base}/api/meta`)).json();
  assert.equal(meta.sync.running, false); assert.equal(meta.sync.results[0].complete, true);
  assert.equal(meta.lastSyncRun.runId, task.runId); assert.equal(meta.syncIntervalMs, 48 * 3600000); assert.equal(SYNC_INTERVAL_MS, meta.syncIntervalMs);
  assert.equal((await post()).status, 429);
});

test('重启不重置48小时周期，47小时后重启仅再等1小时', () => {
  const now = Date.parse('2026-11-24T12:00:00Z');
  assert.equal(nextSyncDelay(new Date(now - 47 * 3600000).toISOString(), now), 3600000);
  assert.equal(nextSyncDelay(new Date(now - 49 * 3600000).toISOString(), now), 0);
  assert.equal(nextSyncDelay(null, now), 0);
});

test('新学生招聘入口或未识别的有效项目不能静默跳过并称全量', async () => {
  await assert.rejects(() => fetchTencent(companyById.get('tencent'), async () => reply([{ subProjectList: [{ status: 1, mappingId: 100, projectId: '100', projectName: '未来之星专项' }] }])), /无法识别类型/);
  await assert.rejects(() => fetchNetease(companyById.get('netease'), async () => reply([{ title: '实习生', children: [{ title: 'AI实习新项目', link: 'https://new.netease.com/campus/' }] }])), /未接入/);
});

test('官方页间重复岗位会去重，但不把差异误报完整快照', async () => {
  const first = Array.from({ length: 100 }, (_, index) => ({ id: index + 1 }));
  const result = await collectPages(async page => ({ items: page === 1 ? first : [{ id: 100 }, { id: 101 }], total: 102 }), item => item.id, { pauseMs: 0 });
  assert.equal(result.pages, 2); assert.equal(result.records.size, 101); assert.equal(result.complete, false);
});

test('腾讯详情明确下架不影响整批完成，最多两请求在途且非下架错误仍失败', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const calls = [];
  let genericFailure = false;
  const fetcher = async url => {
    if (url.includes('getProjectMapping')) return reply([{ subProjectList: [{ status: 1, mappingId: 1, projectId: '1', projectName: '2027校园招聘' }] }]);
    if (url.includes('searchPosition')) return reply({ count: 4, positionList: [1, 2, 3, 4].map(id => ({ postId: String(id), projectId: 1, positionTitle: 'AI工程师', workCities: '深圳' })) });
    const id = new URL(url).searchParams.get('postId');
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight); calls.push(Date.now());
    await new Promise(resolve => setTimeout(resolve, 40)); inFlight--;
    if (id === '2') return new Response(JSON.stringify({ status: 1, message: genericFailure ? '请求被限制' : '岗位已下架' }), { headers: { 'content-type': 'application/json' } });
    return reply({ postId: id, desc: description, request: requirement, workCityList: ['深圳'] });
  };
  const snapshot = await fetchTencent(companyById.get('tencent'), fetcher, { pauseMs: 20 });
  assert.equal(snapshot.complete, true); assert.equal(snapshot.jobs.length, 3);
  assert.equal(snapshot.closedIds.has('tencent:2'), true); assert.ok(maxInFlight <= 2);
  assert.ok(calls.every((time, index) => index === 0 || time - calls[index - 1] >= 15));
  genericFailure = true;
  await assert.rejects(() => fetchTencent(companyById.get('tencent'), fetcher, { pauseMs: 0 }), /被限制/);
});

test('明确已下架旧岗位持久化为closed，不被当作非AI归档', async t => {
  const company = companyById.get('tencent');
  const store = await createStore(await temporary(t));
  const job = normalizeDomestic({ company, id: '2', title: 'AI工程师', type: 'graduate', description, requirement, locations: ['深圳'], applyUrl: 'https://join.qq.com/', sourceUrl: 'https://join.qq.com/', projectName: '2027校园招聘', raw: {} });
  await applySnapshot(store, company, { jobs: [job], ids: new Set([job.id]), total: 1, complete: true });
  await applySnapshot(store, company, { jobs: [], ids: new Set([job.id]), closedIds: new Set([job.id]), total: 1, complete: true });
  assert.equal(store.get().jobs[0].status, 'closed');
  assert.equal(store.get().excludedJobs.length, 0);
});
