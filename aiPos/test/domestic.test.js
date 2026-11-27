import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { companies, companyById } from '../lib/catalog.js';
import { classify, validateManual } from '../lib/jobs.js';
import { normalizeDomestic, fetchTencent, fetchNetease } from '../lib/domestic.js';
import { createStore } from '../lib/store.js';
import { applySnapshot, createSyncService } from '../lib/sources.js';

const reply = data => new Response(JSON.stringify({ status: 0, code: 200, data }), { headers: { 'content-type': 'application/json' } });
const fields = () => ({ company: companyById.get('tencent'), id: '123', title: 'AI全栈工程师', type: 'graduate', description: '参与人工智能应用开发，负责模型服务与工程化系统的设计实现。', requirement: '本科及以上学历，熟悉 Python 开发。', locations: ['深圳总部'], applyUrl: 'https://join.qq.com/post_detail.html?postid=123', sourceUrl: 'https://join.qq.com/api/v1/position/searchPosition', projectName: '2027校园招聘', projectEvidence: '2026年9月-2027年8月毕业的学生', raw: { official: true } });

async function temporary(t) {
  const root = fileURLToPath(new URL('../data/', import.meta.url));
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'test-domestic-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return createStore(join(directory, 'store.json'));
}

test('6个自动数据源，国内3家，官网项目可确认未写校招的岗位名称', () => {
  assert.equal(companies.filter(company => company.adapter !== 'manual').length, 6);
  assert.equal(companies.filter(company => company.region === 'china' && company.adapter !== 'manual').length, 3);
  assert.equal(classify('AI全栈工程师'), null);
  assert.equal(classify('AI全栈工程师', '', 'graduate').type, 'graduate');
  assert.equal(classify('算法-多模态方向', '', 'internship').type, 'internship');
  assert.equal(classify('AI 平台运营专员', '', 'graduate'), null);
  assert.equal(classify('AI Agent设计实习生', '', 'internship'), null);
  assert.equal(classify('LLM 博士后', '', 'graduate'), null);
  assert.equal(classify('算法工程师（Agent安全方向）', '', 'graduate').category, 'research');
  assert.equal(classify('大模型后端开发工程师', '', 'graduate').category, 'application');
  assert.equal(classify('大模型训练系统工程师', '', 'graduate').category, 'infrastructure');
});

test('国内岗位保留校招项目证据、官方原文与链接，不生成截止日期', () => {
  const job = normalizeDomestic(fields());
  assert.equal(job.degree, '本科');
  assert.deepEqual(job.gradYears, [2026, 2027]);
  assert.equal(job.category, 'application');
  assert.deepEqual(job.locations, ['深圳']);
  assert.equal(job.deadline, null);
  assert.match(job.description, /项目资格/);
  assert.match(job.classificationEvidence, /官网招聘项目/);
  assert.equal(job.raw.official, true);
  assert.throws(() => normalizeDomestic({ ...fields(), type: null }), /项目证据/);
});

test('腾讯读取官方项目、列表和详情，忽略普通开发', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push(String(url));
    if (url.includes('getProjectMapping')) return reply([{ subProjectList: [{ status: 1, mappingId: 1, projectId: '100', projectName: '2027校园招聘', recruitRangDesc: '面向2027届毕业生' }] }]);
    if (url.includes('searchPosition')) {
      const body = JSON.parse(options.body);
      assert.deepEqual(body.projectMappingIdList, [1]);
      return reply({ count: 2, positionList: [{ postId: '123', projectId: 100, positionTitle: 'AI全栈工程师', workCities: '深圳' }, { postId: '124', projectId: 100, positionTitle: '普通后台开发', workCities: '深圳' }] });
    }
    if (url.includes('getJobDetailsByPostId')) return reply({ postId: '123', desc: fields().description, request: fields().requirement, workCityList: ['深圳'] });
    throw new Error('unexpected request');
  };
  const snapshot = await fetchTencent(companyById.get('tencent'), fetcher);
  assert.equal(snapshot.jobs.length, 1);
  assert.equal(snapshot.total, 2);
  assert.equal(calls.length, 3);
  assert.deepEqual(snapshot.jobs[0].gradYears, [2027]);
  assert.match(snapshot.jobs[0].applyUrl, /postid=123/);
});

test('网易动态识别校招项目与原文，不把普通岗位当AI；不宣称公司全量', async () => {
  const fetcher = async url => {
    if (url.includes('navigation/list')) return reply([{ children: [{ title: '校园招聘', link: 'https://campus.163.com/app/job/position?id=103' }] }]);
    if (url.includes('/banner')) return reply({ projectStatus: 1, projectName: '网易互联网2027届校园招聘' });
    if (url.includes('getJobList')) return reply({ total: 2, list: [
      { id: 456, projectId: 103, positionName: 'AI Agent 应用开发工程师', positionDescription: fields().description, positionRequirement: fields().requirement, workPlaceName: '北京,杭州', updateTime: Date.now() },
      { id: 457, projectId: 103, positionName: '商业化运营', positionDescription: fields().description, positionRequirement: fields().requirement, workPlaceName: '北京' }
    ] });
    throw new Error('unexpected request');
  };
  const snapshot = await fetchNetease(companyById.get('netease'), fetcher);
  assert.equal(snapshot.jobs.length, 1);
  assert.equal(snapshot.complete, true);
  assert.deepEqual(snapshot.jobs[0].gradYears, [2027]);
  assert.deepEqual(snapshot.jobs[0].locations, ['北京', '杭州']);
  assert.match(snapshot.scope, /逐项目、逐页全量/);
});

test('采样快照不误标未采到的旧岗位下线，并记录范围', async t => {
  const store = await temporary(t);
  const job = normalizeDomestic(fields());
  await applySnapshot(store, companyById.get('tencent'), { jobs: [job], ids: new Set([job.id]), total: 1, complete: false, scope: '采样' });
  await applySnapshot(store, companyById.get('tencent'), { jobs: [], ids: new Set(), total: 0, complete: false, scope: '另一页采样' });
  assert.equal(store.get().jobs[0].status, 'open');
  assert.equal(store.get().jobs[0].missingCount, 0);
  assert.equal(store.get().sources.tencent.scope, '另一页采样');
});

test('仅同步选定国内企业、坏ID拒绝、人工修正不被API覆盖', async t => {
  const store = await temporary(t);
  const job = normalizeDomestic(fields());
  const reader = async () => ({ jobs: [job], ids: new Set([job.id]), total: 1, complete: false });
  const sync = createSyncService(store, { adapters: { tencent: reader }, cooldownMs: 0 });
  await assert.rejects(() => sync.run({ companyIds: ['invalid'] }), /已接入/);
  const results = await sync.run({ companyIds: ['tencent'] });
  assert.equal(results.length, 1);
  assert.equal(results[0].jobs, 1);
  const manual = validateManual({ companyId: 'tencent', sourceJobId: '123', title: job.title, description: job.description, category: job.category, type: job.type, locations: job.locations, applyUrl: job.applyUrl, status: 'closed' });
  await store.update(state => { state.jobs = [manual]; });
  await sync.run({ companyIds: ['tencent'] });
  assert.equal(store.get().jobs[0].status, 'closed');
  assert.equal(store.get().jobs[0].sourceType, 'manual');
});
