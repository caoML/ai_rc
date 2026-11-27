import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createApp } from '../server.js';
import { createModelProvider } from '../lib/llm.js';
import { createModelMatching, validateAnalysis, applyAssessment } from '../lib/model-matching.js';
import { validateProfile, evaluateEligibility } from '../public/matching-engine.js';

const text = '虚构经历：使用 Python 开发数据处理程序，使用 SQL 分析用户数据，负责结果整理和项目交付。';
const input = { experiences: text, degree: '本科', year: 2028, type: 'internship', months: 3, consent: true };
const job = overrides => ({ id: 'tencent:semantic-test', companyId: 'tencent', title: 'AI 实习工程师', category: 'application', type: 'internship', locations: ['北京'], region: 'china', sourceType: 'api', degree: '本科', degreeEvidence: '本科及以上学历', gradYears: [2028], graduationEvidence: '2028届毕业生', description: '使用 Python 开发数据处理程序。使用 SQL 分析用户数据。实习至少3个月。负责业务项目的交付。', tags: ['Python'], status: 'open', lastVerifiedAt: new Date().toISOString(), ...overrides });
const analysis = { skills: [{ name: 'Python', evidence: '使用 Python 开发数据处理程序' }, { name: 'SQL', evidence: '使用 SQL 分析用户数据' }], experiences: [{ task: '数据开发', evidence: '使用 Python 开发数据处理程序' }] };
const requirements = [
  { name: '数据开发', priority: 'core', fit: 'direct', jobEvidence: '使用 Python 开发数据处理程序', studentEvidence: '使用 Python 开发数据处理程序' },
  { name: '数据分析', priority: 'core', fit: 'transferable', jobEvidence: '使用 SQL 分析用户数据', studentEvidence: '使用 SQL 分析用户数据' },
  { name: '业务交付', priority: 'core', fit: 'none', jobEvidence: '负责业务项目的交付', studentEvidence: '' }
];
const provider = () => ({ name: 'fake-model', complete: async (prompt, data) => data.jobs ? { items: data.jobs.map(item => ({ id: item.id, requirements })) } : analysis });

function candidate(value = job()) {
  return { job: value, eligibility: evaluateEligibility(validateProfile(input), value), description: value.description };
}

test('模型适配只向固定HTTPS地址发送凭据，禁重定向与结构化响应', async () => {
  let received;
  const fake = createModelProvider({ baseUrl: 'https://example.com/v1', apiKey: 'test-secret', model: 'test-model', disableThinking: true }, { fetcher: async (url, options) => {
    received = { url: String(url), ...options };
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }] }));
  } });
  assert.deepEqual(await fake.complete('format', { test: true }), { ok: true });
  assert.equal(received.url, 'https://example.com/v1/chat/completions');
  assert.equal(received.redirect, 'error');
  assert.equal(received.headers.authorization, 'Bearer test-secret');
  assert.equal(JSON.parse(received.body).thinking.type, 'disabled');
  assert.equal(createModelProvider({}), null);
  assert.throws(() => createModelProvider({ baseUrl: 'http://example.com/v1', apiKey: 'test', model: 'm' }), /HTTPS/);
});

test('GLM5.3低思考强度与流式输出，仅提取最终JSON内容', async () => {
  let body;
  const events = [
    { choices: [{ delta: { reasoning_content: 'do-not-return-this' } }] },
    { choices: [{ delta: { content: '{"task":"' } }] },
    { choices: [{ delta: { content: '数据开发"}' }, finish_reason: 'stop' }] }
  ].map(event => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n';
  const bytes = new TextEncoder().encode(events);
  const stream = new ReadableStream({ start(controller) { for (let index = 0; index < bytes.length; index += 7) controller.enqueue(bytes.slice(index, index + 7)); controller.close(); } });
  const fake = createModelProvider({ baseUrl: 'https://example.com/v1', apiKey: 'fake-key', model: 'glm-5.3', disableThinking: true }, { fetcher: async (url, options) => { body = JSON.parse(options.body); return new Response(stream, { headers: { 'content-type': 'text/event-stream' } }); } });
  assert.deepEqual(await fake.complete('x', {}), { task: '数据开发' });
  assert.equal(body.stream, true);
  assert.equal(body.reasoning_effort, 'low');
  assert.equal('thinking' in body, false);
});

test('流式截断或错误事件不会返回部分评分结果', async () => {
  for (const event of [{ choices: [{ delta: { content: '{"ok":true}' }, finish_reason: 'length' }] }, { error: { message: 'fake-key do-not-return' } }, { choices: [{ delta: { content: '{"ok":true}' } }] }, { choices: [{ delta: { content: '{"ok":true}' }, finish_reason: 'content_filter' }] }]) {
    const fake = createModelProvider({ baseUrl: 'https://example.com/v1', apiKey: 'fake-key', model: 'm' }, { fetcher: async () => new Response(`data: ${JSON.stringify(event)}\n\n`, { headers: { 'content-type': 'text/event-stream' } }) });
    await assert.rejects(fake.complete('x', {}), error => !error.message.includes('fake-key'));
  }
});

test('模型错误不回显上游密钥、响应或无效结果', async () => {
  for (const response of [new Response('test-secret upstream details', { status: 401 }), new Response(JSON.stringify({ choices: [{ message: { content: 'not-json test-secret' } }] }))]) {
    const fake = createModelProvider({ baseUrl: 'https://example.com/v1', apiKey: 'test-secret', model: 'm' }, { fetcher: async () => response });
    await assert.rejects(fake.complete('x', {}), error => !error.message.includes('test-secret'));
  }
});

test('模型经历引用必须来自输入，否定与取消技能不能变成证据', () => {
  const result = validateAnalysis({ skills: [...analysis.skills, { name: 'CUDA', evidence: '不存在的CUDA经历' }, { name: '机器学习', evidence: '从未训练过机器学习模型' }], experiences: analysis.experiences }, `${text}从未训练过机器学习模型`, ['Python']);
  assert.deepEqual(result.skills.map(item => item.name), ['SQL']);
  assert.equal(result.experiences.length, 1);
  assert.throws(() => validateAnalysis({ skills: 'bad', experiences: [] }, text), /校验/);
  assert.equal(validateAnalysis({ skills: [{ name: 'Python', evidence: 'Python' }], experiences: [] }, '我不会Python，主要参与文档整理。').skills.length, 0);
  assert.equal(validateAnalysis({ skills: [{ name: 'Python', evidence: '没用过 Python' }], experiences: [] }, '没用过 Python，主要整理文档。').skills.length, 0);
  assert.equal(result.complete, false);
  assert.equal(applyAssessment({ requirements }, candidate(), { ...validateProfile(input), analysisComplete: result.complete }).score, null);
  const alias = validateAnalysis({ skills: [{ name: '检索增强生成', evidence: '使用 RAG 开发问答应用' }], experiences: [] }, '使用 RAG 开发问答应用', ['RAG']);
  assert.equal(alias.skills.length, 0);
  const value = job({ description: '岗位工作是检索增强生成，实现问答服务并交付。' });
  const assessment = applyAssessment({ requirements: [{ name: '检索增强生成', priority: 'core', fit: 'direct', jobEvidence: '检索增强生成', studentEvidence: '使用 RAG 开发问答应用' }] }, candidate(value), { ...validateProfile(input), experiences: '使用 RAG 开发问答应用', excludedSkills: ['RAG'] });
  assert.equal(assessment.matched.length, 0);
});

test('模型仅提供证据等级，程序固定算分；未知资格不升级', () => {
  const result = applyAssessment({ requirements }, candidate(), validateProfile(input));
  assert.equal(result.score.value, 53);
  assert.equal(result.gaps[0].name, '业务交付');
  assert.equal(result.matched[1].fit, 'transferable');
  const unknown = applyAssessment({ requirements }, candidate(job({ degreeEvidence: '' })), validateProfile(input));
  assert.equal(unknown.group, 'confirm');
  assert.equal('description' in unknown.job, false);
  const excluded = applyAssessment({ requirements }, candidate(), { ...validateProfile(input), excludedSkills: ['Python'] });
  assert.ok(excluded.matched.every(item => !item.jobEvidence.includes('Python')));
});

test('伪造引用不参与评分，原文加分不能被模型变成核心', () => {
  const invalid = applyAssessment({ requirements: [...requirements, { ...requirements[0], jobEvidence: '原文没有这句话' }] }, candidate(), validateProfile(input));
  assert.equal(invalid.score, null);
  const value = job({ description: '岗位职责：开发数据服务并参与团队协作。\n加分项：\n使用 Python 开发数据处理程序。\n使用 SQL 分析用户数据。' });
  const bonus = applyAssessment({ requirements: requirements.slice(0, 2) }, candidate(value), validateProfile(input));
  assert.ok(bonus.matched.every(item => item.bonus));
  assert.equal(bonus.score, null);
});

test('模型请求必须同意并使用一次性授权，资格冲突不发送给精排', async () => {
  const service = createModelMatching(provider());
  service.issueToken('token');
  await assert.rejects(service.run({ ...input, consent: false }, [job()], { token: 'token' }), /同意/);
  const result = await service.run(input, [job(), job({ id: 'closed', status: 'closed' }), job({ id: 'conflict', gradYears: [2027] })], { token: 'token' });
  assert.equal(result.scanned, 2);
  assert.equal(result.counts.excluded, 1);
  assert.equal(result.results.length, 1);
  assert.equal(result.model, 'fake-model');
  await assert.rejects(service.run(input, [job()], { token: 'token' }), /授权/);
});

test('未知岗位、重复结果或模型异常不会伪造回退推荐', async () => {
  const service = createModelMatching({ name: 'fake', complete: async (prompt, data) => data.jobs ? { items: [{ id: 'invented', requirements }] } : analysis });
  service.issueToken('token');
  await assert.rejects(service.run(input, [job()], { token: 'token' }), error => error.statusCode === 502 && !error.message.includes('invented'));
  const absent = createModelMatching(null);
  await assert.rejects(absent.run(input, [job()]), error => error.statusCode === 503);
});

test('模型全局限额和并发限制生效', async () => {
  const service = createModelMatching(provider());
  for (let index = 0; index < 20; index++) { service.issueToken(String(index)); await service.run(input, [], { token: String(index) }); }
  service.issueToken('limit');
  await assert.rejects(service.run(input, [], { token: 'limit' }), error => error.statusCode === 429);
  let release;
  const blocked = createModelMatching({ name: 'fake', complete: () => new Promise(resolve => { release = resolve; }) });
  blocked.issueToken('a'); blocked.issueToken('b');
  const first = blocked.run(input, [], { token: 'a' });
  await assert.rejects(blocked.run(input, [], { token: 'b' }), error => error.statusCode === 429);
  release(analysis); await first;
});

test('模型HTTP同源、授权、输入限额、私有数据不落盘且维护鉴权不变', async t => {
  const directory = await mkdtemp(join(fileURLToPath(new URL('../data/', import.meta.url)), 'test-model-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'store.json');
  const app = await createApp({ storePath: path, autoSync: false, modelProvider: provider() });
  await app.store.update(state => { state.jobs = [job({ raw: { secret: 'never-public' } })]; });
  const before = await readFile(path, 'utf8');
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => app.server.close(resolve)));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const status = await (await fetch(`${base}/api/matching/model/status`)).json();
  assert.equal(status.available, true);
  assert.equal('apiKey' in status, false);
  const post = (body, headers = {}) => fetch(`${base}/api/matching/model`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-model-access': status.accessToken, ...headers }, body: JSON.stringify(body) });
  assert.equal((await post(input)).status, 403);
  assert.equal((await post(input, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post(input, { origin: base, 'x-model-access': 'invalid' })).status, 403);
  assert.equal((await post({ ...input, consent: false }, { origin: base })).status, 400);
  assert.equal((await post({ ...input, experiences: 'x'.repeat(70000) }, { origin: base })).status, 413);
  const response = await post(input, { origin: base });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.results.length, 1);
  assert.equal(JSON.stringify(result).includes('never-public'), false);
  assert.equal((await post(input, { origin: base })).status, 403);
  assert.equal((await fetch(`${base}/api/sync`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
  assert.equal(await readFile(path, 'utf8'), before);
  assert.equal((await fetch(`${base}/.env`)).status, 404);
});
