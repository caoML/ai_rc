import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { companies, companyById } from '../lib/catalog.js';
import { classify, extractQualifications, normalizeGreenhouse, validateManual, effectiveStatus, filterJobs, publicJob, plainText, safeUrl, toCsv } from '../lib/jobs.js';
import { createStore } from '../lib/store.js';
import { applySnapshot, createSyncService, fetchGreenhouse } from '../lib/sources.js';
import { createApp } from '../server.js';

const root = fileURLToPath(new URL('../data/', import.meta.url));
const now = '2026-11-24T12:00:00.000Z';
const example = overrides => ({ companyId: 'tencent', sourceJobId: 'test-1', title: 'AI 应用开发工程师（校招）', description: '岗位职责：参与 AI 应用开发与工程化。任职要求：本科及以上学历，具备 Python 编程经验。', locations: ['深圳'], category: 'application', type: 'graduate', applyUrl: 'https://join.qq.com/', status: 'open', ...overrides });
const raw = overrides => ({ id: 123, title: "Master's Machine Learning Engineer, Intern", content: '<p>Currently pursuing a Master’s degree.</p><p>Graduating in 2027.</p><p>Python experience preferred.</p>', location: { name: 'Toronto' }, offices: [], absolute_url: 'https://stripe.com/jobs/search?gh_jid=123', updated_at: now, ...overrides });
async function temporary(testContext) {
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'test-'));
  testContext.after(() => rm(directory, { recursive: true, force: true }));
  return join(directory, 'store.json');
}

test('30 家企业，3 个公开接口，海外与国内明确区分', () => {
  assert.equal(companies.length, 30);
  assert.equal(new Set(companies.map(company => company.id)).size, 30);
  assert.equal(companies.filter(company => company.adapter === 'greenhouse').length, 3);
  assert.equal(companies.filter(company => company.region === 'china').length, 27);
});

test('AI 与校招分类使用明确名称信号，不误收社招、Internal 或 International', () => {
  assert.equal(classify('Senior Machine Learning Engineer'), null);
  assert.equal(classify('AI Engineer, Internal Tools'), null);
  assert.equal(classify('Backend Engineer, Internationalisation'), null);
  assert.equal(classify('Software Engineer Intern', 'We use AI to work faster'), null);
  assert.equal(classify('High School Internship, AI'), null);
  assert.equal(classify('PhD GenAI Research Scientist Intern').category, 'research');
  assert.equal(classify('AI Agent 开发工程师（校招）').category, 'application');
  assert.equal(classify('AI Infra 推理优化工程师（实习）').category, 'infrastructure');
});

test('资格保留证据，不把入职年份或加分学历作为硬性条件', () => {
  const unknown = extractQualifications('Machine Learning Intern (2027 Start)', 'A PhD is preferred.\nYou will start in summer 2027.');
  assert.equal(unknown.degree, null);
  assert.deepEqual(unknown.gradYears, []);
  const result = extractQualifications('Machine Learning Intern', 'Currently pursuing a Master’s degree.\nGraduating in 2027.\nPython experience preferred.');
  assert.equal(result.degree, '硕士');
  assert.deepEqual(result.gradYears, [2027]);
  assert.equal(result.bonus.length, 1);
  assert.equal(extractQualifications('AI Intern', "A Master's degree is required; a Bachelor's degree alone is not sufficient.").degree, '硕士');
  assert.equal(extractQualifications('AI Intern', "Bachelor's degree required; Master's preferred.").degree, '本科');
  assert.equal(extractQualifications('PhD AI Intern', "A Bachelor's degree and current enrollment in a PhD program.").degree, '博士');
  assert.deepEqual(extractQualifications('AI Intern', 'Graduating in 2028; internship starts in 2027.').gradYears, [2028]);
  assert.deepEqual(extractQualifications('AI Intern', 'Graduating between 2026 and 2028.').gradYears, [2026, 2027, 2028]);
});

test('清理 HTML 且保持段落，不执行脚本', () => {
  assert.equal(plainText('&lt;p&gt;hello&lt;/p&gt;<script>alert(1)</script>&#x4e2d;'), 'hello\n中');
  assert.throws(() => safeUrl('javascript:alert(1)'));
  assert.throws(() => safeUrl('https://secret@example.com/'));
});

test('公开接口规范化保留原始数据但只读 API 不泄漏 raw', () => {
  const job = normalizeGreenhouse(raw(), companyById.get('stripe'), now);
  assert.equal(job.id, 'stripe:123');
  assert.equal(job.degree, '硕士');
  assert.equal(job.status, 'open');
  assert.equal(job.deadline, null);
  assert.equal(publicJob(job, Date.parse(now)).raw, undefined);
  assert.equal(publicJob(job, Date.parse(now)).description, undefined);
  assert.match(publicJob(job, Date.parse(now), true).description, /Graduating/);
});

test('人工导入拒绝无证据资格、无效日期与不安全链接', () => {
  assert.throws(() => validateManual(example({ degree: '本科' }), now), /学历原文/);
  assert.throws(() => validateManual(example({ gradYears: [2027] }), now), /资格原文/);
  assert.throws(() => validateManual(example({ deadline: '2027-02-30' }), now), /截止时间/);
  assert.throws(() => validateManual(example({ companyId: 'missing' }), now), /目录/);
  assert.throws(() => validateManual(example({ applyUrl: 'javascript:alert(1)' }), now));
  assert.equal(validateManual(example(), now).reviewStatus, 'human-reviewed');
  assert.throws(() => validateManual(example({ degree: 'constructor', degreeEvidence: 'constructor' }), now), /学历值/);
  assert.throws(() => validateManual(example({ description: '<script>this is not a valid job description</script>' }), now), /原文长度/);
  assert.throws(() => validateManual(example({ degree: '本科', degreeEvidence: '<b></b>' }), now), /学历原文/);
  assert.throws(() => validateManual(example({ locations: ['<script>ignored</script>'] }), now), /地点/);
});

test('失联、陈旧岗位待核实；明确截止按北京时间当日结束判断', () => {
  const job = validateManual(example(), now);
  assert.equal(effectiveStatus(job, Date.parse(now)), 'open');
  assert.equal(effectiveStatus({ ...job, missingCount: 1 }, Date.parse(now)), 'unverified');
  assert.equal(effectiveStatus(job, Date.parse(now) + 8 * 86400000), 'unverified');
  assert.equal(effectiveStatus({ ...job, deadline: '2026-11-24' }, Date.parse('2026-11-24T15:59:59Z')), 'open');
  assert.equal(effectiveStatus({ ...job, deadline: '2026-11-24' }, Date.parse('2026-11-24T16:00:00Z')), 'closed');
});

test('筛选按学历门槛、未知资格开关、毕业年份及收藏 ID 生效', () => {
  const a = validateManual(example(), now);
  const b = validateManual(example({ sourceJobId: 'test-2', degree: '硕士', degreeEvidence: '硕士及以上', gradYears: [2027], graduationEvidence: '面向2027届毕业生' }), now);
  assert.equal(filterJobs([a, b], new URLSearchParams('degree=本科&includeUnknown=false'), Date.parse(now)).length, 0);
  assert.equal(filterJobs([a, b], new URLSearchParams('degree=本科'), Date.parse(now)).length, 1);
  assert.equal(filterJobs([a, b], new URLSearchParams('year=2028&includeUnknown=false'), Date.parse(now)).length, 0);
  assert.equal(filterJobs([a, b], new URLSearchParams('ids='), Date.parse(now)).length, 0);
  assert.equal(filterJobs([a, b], new URLSearchParams('ids=tencent:test-2'), Date.parse(now))[0].id, b.id);
});

test('CSV 转义引号，并阻止表格公式注入', () => {
  const job = validateManual(example({ title: '=HYPERLINK("https://example.com")' }), now);
  assert.match(toCsv([job]), /'=HYPERLINK\(""https:\/\/example.com""\)/);
});

test('数据原子写入、重启恢复、并发更新不互相覆盖', async t => {
  const path = await temporary(t);
  const store = await createStore(path);
  await Promise.all([store.update(state => { state.jobs.push(validateManual(example(), now)); }), store.update(state => { state.jobs.push(validateManual(example({ sourceJobId: 'test-2' }), now)); })]);
  assert.equal(store.get().jobs.length, 2);
  assert.equal((await createStore(path)).get().jobs.length, 2);
  assert.equal(JSON.parse(await readFile(path)).jobs.length, 2);
});

test('完整快照缺少岗位标记待核实，再出现恢复并保留首次收录', async t => {
  const store = await createStore(await temporary(t));
  const company = companyById.get('stripe');
  const job = normalizeGreenhouse(raw(), company, now);
  await applySnapshot(store, company, { jobs: [job], ids: new Set([job.id]), total: 1 }, now);
  await applySnapshot(store, company, { jobs: [], ids: new Set(), total: 0 }, now);
  assert.equal(store.get().jobs[0].status, 'unverified');
  await applySnapshot(store, company, { jobs: [{ ...job, firstSeenAt: '2026-11-25T12:00:00Z' }], ids: new Set([job.id]), total: 1 }, now);
  assert.equal(store.get().jobs[0].status, 'open');
  assert.equal(store.get().jobs[0].firstSeenAt, now);
});

test('接口故障保留岗位与上次成功时间，公开接口不重试绕过', async t => {
  const store = await createStore(await temporary(t));
  await store.update(state => { state.jobs = [normalizeGreenhouse(raw(), companyById.get('stripe'), now)]; state.sources.stripe = { status: 'success', lastSuccessAt: now }; });
  let calls = 0;
  const sync = createSyncService(store, { fetcher: async () => { calls++; return new Response('blocked', { status: 403 }); }, cooldownMs: 60000 });
  const results = await sync.run({ companyIds: ['stripe', 'figma', 'databricks'] });
  assert.equal(results.filter(result => result.success).length, 0);
  assert.equal(calls, 3);
  assert.equal(store.get().jobs.length, 1);
  assert.equal(store.get().sources.stripe.lastSuccessAt, now);
  await assert.rejects(() => sync.run(), /稍后/);
});

test('错误接口结构不会被当作空列表覆盖，正确 JSON 可读取', async () => {
  const company = companyById.get('stripe');
  await assert.rejects(() => fetchGreenhouse(company, async () => new Response('{}', { headers: { 'content-type': 'application/json' } })), /结构变化/);
  const result = await fetchGreenhouse(company, async () => new Response(JSON.stringify({ jobs: [raw()] }), { headers: { 'content-type': 'application/json' } }));
  assert.equal(result.jobs.length, 1);
});

test('官网同ID改为社招后退出校招列表并保留归档', async t => {
  const store = await createStore(await temporary(t));
  const company = companyById.get('stripe');
  const job = normalizeGreenhouse(raw(), company, now);
  await applySnapshot(store, company, { jobs: [job], ids: new Set([job.id]), total: 1 }, now);
  await applySnapshot(store, company, { jobs: [], ids: new Set([job.id]), total: 1 }, now);
  assert.equal(store.get().jobs.length, 0);
  assert.equal(store.get().excludedJobs.length, 1);
  assert.match(store.get().excludedJobs[0].exclusionReason, /不符合/);
});

test('HTTP API：写入鉴权、跨站保护、原子批量导入、筛选、详情、导出', async t => {
  const app = await createApp({ storePath: await temporary(t), adminToken: 'test-secret', autoSync: false });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => app.server.close(resolve)));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const headers = { 'content-type': 'application/json', 'x-admin-token': 'test-secret' };
  const post = (body, extra = {}) => fetch(`${base}/api/import`, { method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(body) });
  assert.equal((await post([example()], { 'x-admin-token': '' })).status, 401);
  assert.equal((await post([example()], { origin: 'https://untrusted.example' })).status, 403);
  assert.equal((await post([example(), example({ companyId: 'invalid' })])).status, 400);
  assert.equal(app.store.get().jobs.length, 0);
  assert.equal((await post([example()])).status, 200);
  const list = await (await fetch(`${base}/api/jobs?company=tencent&ids=tencent:test-1`)).json();
  assert.equal(list.total, 1);
  assert.equal(list.jobs[0].raw, undefined);
  assert.equal((await (await fetch(`${base}/api/jobs?ids=`)).json()).total, 0);
  const detail = await (await fetch(`${base}/api/jobs/tencent%3Atest-1`)).json();
  assert.match(detail.description, /AI 应用/);
  assert.equal(detail.raw, undefined);
  assert.equal((await fetch(`${base}/api/export`)).headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.equal((await (await fetch(`${base}/api/meta`)).json()).stats.companies, 30);
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.equal((await fetch(`${base}/../server.js`)).status, 404);
  const ids = Array.from({ length: 300 }, (_, index) => `tencent:${String(index).padStart(100, 'a')}`);
  const longQuery = new URLSearchParams({ ids: ids.join(',') });
  assert.equal((await fetch(`${base}/api/jobs?${longQuery}`)).status, 200);
  assert.equal((await fetch(`${base}/api/export?${longQuery}`)).status, 200);
});
