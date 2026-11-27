import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createApp } from '../server.js';
import { extractSkills, validateProfile, jobFeatures, evaluateEligibility, recommend } from '../public/matching-engine.js';

const input = { experiences: '在课程项目中使用 Python 和 SQL 分析数据，并用 PyTorch 训练图像模型。', degree: '本科', year: 2028, months: 3, type: 'internship' };
const job = (overrides = {}) => ({ id: 'tencent:matching-test', companyId: 'tencent', title: 'AI 实习工程师', type: 'internship', category: 'application', locations: ['北京'], status: 'open', description: '岗位职责：使用 Python 和 SQL 开发数据处理程序，参与项目开发。实习至少3个月。', degree: '本科', degreeEvidence: '本科及以上学历', gradYears: [2028], graduationEvidence: '2028届毕业生', tags: [], lastVerifiedAt: new Date().toISOString(), ...overrides });

test('经历关键词保留证据，否定及计划学习不作为能力证据', () => {
  const skills = extractSkills('我不会 Python；计划学习 SQL；使用 PyTorch 训练图像分类模型。');
  assert.deepEqual(skills.map(item => item.name), ['PyTorch']);
  assert.match(skills[0].evidence, /训练/);
});

test('跨行加分、否定经历与冲突资格证据保守处理', () => {
  assert.deepEqual(extractSkills('我从未使用过 Python，也未掌握 SQL；项目中主要负责文档整理和事务协调。'), []);
  const bonusJob = job({ description: '岗位职责：开发 AI 业务应用并参与团队协作。\n加分项：\n熟悉 Python。\n实习至少6个月。' });
  assert.equal(jobFeatures(bonusJob).skills.find(skill => skill.name === 'Python').bonus, true);
  assert.equal(jobFeatures(bonusJob).months, null);
  assert.equal(recommend(input, [bonusJob]).counts.excluded, 0);
  assert.equal(recommend(input, [bonusJob]).results[0].score, null);
  const inconsistent = job({ degree: '硕士', degreeEvidence: '本科及以上学历' });
  assert.equal(evaluateEligibility(validateProfile(input), inconsistent).state, 'unknown');
  assert.equal(recommend(input, [inconsistent]).counts.excluded, 0);
  const splitDuration = job({ description: '使用 Python 和 SQL 开发数据应用，参与平台交付。\n实习要求：\n至少6个月。' });
  assert.equal(jobFeatures(splitDuration).months, 6);
  assert.equal(recommend(input, [splitDuration]).counts.excluded, 1);
});

test('画像校验与用户取消关键词生效', () => {
  assert.throws(() => validateProfile({ ...input, year: 2028.5 }), /毕业年份/);
  assert.throws(() => validateProfile({ ...input, degree: '未知' }), /学历/);
  assert.throws(() => validateProfile({ ...input, experiences: 'Python' }), /20/);
  assert.throws(() => validateProfile({ ...input, months: 0 }), /时长/);
  assert.throws(() => validateProfile({ ...input, year: 0 }), /毕业年份/);
  assert.equal(validateProfile({ ...input, excludedSkills: ['Python'] }).skills.some(skill => skill.name === 'Python'), false);
});

test('硬性学历、年份和时长冲突不能被技能高分抵消', () => {
  for (const overrides of [{ degree: '硕士', degreeEvidence: '硕士及以上' }, { gradYears: [2027] }, { description: '岗位职责：使用 Python 和 SQL 处理业务数据。实习至少6个月。' }]) {
    const result = recommend(input, [job(overrides)]);
    assert.equal(result.counts.excluded, 1);
    assert.equal(result.results.length, 0);
  }
});

test('缺失字段为未知；加分学历不作为硬门槛', () => {
  const profile = validateProfile(input);
  const eligibility = evaluateEligibility(profile, job({ degree: '硕士', degreeEvidence: '硕士优先', gradYears: [], graduationEvidence: '' }));
  assert.equal(eligibility.state, 'unknown');
  assert.equal(eligibility.checks.some(check => check.state === 'unmet'), false);
  assert.equal(evaluateEligibility(validateProfile({ ...input, year: '' }), job()).state, 'unknown');
  assert.equal(evaluateEligibility(profile, job({ gradYears: [2027], graduationEvidence: '2027届优先' })).state, 'unknown');
  assert.equal(evaluateEligibility(profile, job({ description: '岗位职责：使用 Python 和 SQL 开发业务应用。实习至少6个月优先。' })).state, 'unknown');
});

test('加分技能不计入核心覆盖率，不会劝退学生', () => {
  const features = jobFeatures(job({ description: '岗位职责：使用 Python 开发数据应用并参与交付。熟悉 CUDA 优先。' }));
  assert.equal(features.skills.find(item => item.name === 'CUDA').bonus, true);
  const result = recommend(input, [job({ description: '岗位职责：使用 Python 开发数据应用并参与交付。熟悉 CUDA 优先。' })]);
  assert.equal(result.results[0].score.value, 100);
  assert.equal(result.results[0].gaps.length, 0);
});

test('空详情与无可识别能力不生成虚假的精确分数', () => {
  const result = recommend(input, [job({ description: '', tags: ['Python'] })]);
  assert.equal(result.results[0].score, null);
  assert.equal(result.results[0].group, 'explore');
  const nontechnical = recommend({ ...input, experiences: '我参与了社团文案撰写和线下事务协调，整理了活动材料并与同学沟通。' }, [job()]);
  assert.equal(nontechnical.results[0].score, null);
});

test('方向和城市偏好能改变排序，同样输入排序一致', () => {
  const jobs = [job({ id: 'a', category: 'research', locations: ['上海'] }), job({ id: 'b' })];
  const first = recommend({ ...input, category: 'application', city: '北京' }, jobs);
  assert.equal(first.results[0].job.id, 'b');
  const second = recommend({ ...input, category: 'research', city: '上海' }, jobs);
  assert.equal(second.results[0].job.id, 'a');
  assert.deepEqual(recommend({ ...input, category: 'research', city: '上海' }, jobs), second);
});

test('已截止排除，待核实不得进入优先组；零证据只能探索', () => {
  const result = recommend(input, [job({ id: 'closed', status: 'closed' }), job({ id: 'unknown', status: 'unverified' }), job({ id: 'no-evidence', description: '岗位职责：使用 CUDA 优化推理服务并进行系统性能测试。' })]);
  assert.equal(result.scanned, 2);
  assert.equal(result.results.find(item => item.job.id === 'unknown').group, 'confirm');
  assert.equal(result.results.find(item => item.job.id === 'no-evidence').group, 'explore');
  assert.equal(result.results.find(item => item.job.id === 'no-evidence').score, null);
});

test('扫描全部候选而不是首50条，展示限制不影响统计', () => {
  const jobs = Array.from({ length: 150 }, (_, index) => job({ id: String(index), description: index === 149 ? job().description : '岗位职责：使用 CUDA 优化推理服务并进行系统性能测试。' }));
  const result = recommend(input, jobs);
  assert.equal(result.scanned, 150);
  assert.equal(result.results.length, 30);
  assert.equal(result.results[0].job.id, '149');
});

test('公开匹配目录仅返回白名单，原鉴权不变；模块可正常加载', async t => {
  const directory = await mkdtemp(join(new URL('../data/', import.meta.url).pathname, 'test-matching-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const app = await createApp({ storePath: join(directory, 'store.json'), autoSync: false });
  await app.store.update(state => { state.jobs = [job({ raw: { secret: 'must-not-leak' }, profile: 'private-value' }), job({ id: 'closed', status: 'closed' })]; });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => app.server.close(resolve)));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const response = await fetch(`${base}/api/matching/catalog`);
  assert.equal(response.status, 200);
  const catalog = await response.json();
  assert.equal(catalog.jobs.length, 1);
  assert.match(catalog.jobs[0].description, /Python/);
  assert.equal('raw' in catalog.jobs[0], false);
  assert.equal('profile' in catalog.jobs[0], false);
  assert.equal((await fetch(`${base}/api/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '[]' })).status, 401);
  for (const file of ['matching.js', 'matching-engine.js']) assert.equal((await fetch(`${base}/${file}`)).status, 200);
});
