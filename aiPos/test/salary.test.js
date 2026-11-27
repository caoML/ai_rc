import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { extractSalary, publicJob, toCsv, validateManual } from '../lib/jobs.js';
import { createApp } from '../server.js';

const manual = description => validateManual({ companyId: 'tencent', sourceJobId: 'salary-test', title: 'AI应用工程师（校招）', description, category: 'application', type: 'graduate', locations: ['深圳'], applyUrl: 'https://join.qq.com/', status: 'open' });

test('官方中文日薪月薪年薪区间保留计薪周期和证据，不换算', () => {
  assert.equal(extractSalary('薪资：300–500元/天').period, 'day');
  assert.equal(extractSalary('实习津贴：300-500元/天').currency, 'CNY');
  assert.equal(extractSalary('月薪：20-30K').display, '月薪：20-30K');
  assert.equal(extractSalary('年薪：30-50万元').period, 'year');
  assert.equal(extractSalary('时薪：50-80元').period, 'hour');
  assert.equal(extractSalary('薪资范围\n20-30K/月').display, '20-30K/月');
  assert.equal(extractSalary('薪资\n20-30K/月').display, '20-30K/月');
});

test('英文官方base pay保留明确币种，美元符号不推断USD', () => {
  const pay = extractSalary('Base salary range: USD 120,000–180,000 per year.');
  assert.equal(pay.display, 'USD 120,000–180,000 per year');
  assert.equal(pay.currency, 'USD');
  assert.equal(pay.period, 'year');
  assert.equal(extractSalary('Base Pay\nCAD 40-60 per hour').currency, 'CAD');
  assert.equal(extractSalary('Salary: $120,000-$180,000 per year').currency, null);
});

test('预算、年龄、编号、HR薪酬职责与估算不会误抓成薪资', () => {
  for (const text of [
    '岗位预算：20-30万元/月', '年龄要求20-30岁，薪酬体系完善',
    '5、有过薪酬系统经验，实习3-5个月。', '月薪参考：20-30K',
    'Estimated salary: USD 100,000-200,000 per year',
    '薪酬福利：年终奖金20-30万元', '薪资面议', '有竞争力的薪资',
    '工作经验3-5年，2027届应届生', '日薪：500-300元',
    '月薪0-20K', '月薪1万-20K', '薪资20-30K', '薪资并非20-30K/月',
    '预计月薪：20-30K', '未披露薪资\n20-30K/月', 'Salary is not $100,000-$150,000 per year'
  ]) assert.equal(extractSalary(text), null, text);
});

test('不同地点/学历多档区间不合并、不随便选最低最高', () => {
  assert.equal(extractSalary('薪资：北京20-30K/月；上海25-35K/月'), null);
  assert.equal(extractSalary('月薪20-30K\n月薪25-35K'), null);
  assert.equal(extractSalary('薪资\n本科：20-30K/月\n硕士：30-40K/月'), null);
  assert.equal(extractSalary('薪资\n本科：20-30K/月\n硕士：30-40K/月\n博士：40-50K/月'), null);
  assert.equal(extractSalary('月薪20-30K\n月薪20-30K').display, '月薪20-30K');
});

test('列表详情CSV输出同一官方薪资和证据，任意人工salary字段不能伪造数值', () => {
  const job = manual('岗位职责：参与人工智能应用研发。官方薪资：300-500元/天。');
  const list = publicJob(job);
  assert.equal(list.salary.display, '300-500元/天');
  assert.equal(list.salary.sourceUrl, 'https://join.qq.com/');
  assert.equal(list.description, undefined);
  assert.equal(publicJob(job, Date.now(), true).salary.evidence, list.salary.evidence);
  assert.match(toCsv([job]), /官方披露薪资/);
  assert.match(toCsv([job]), /300-500元\/天/);
  const unknown = { ...manual('岗位职责：负责 AI 工程研发和服务维护，薪资未说明。'), salary: { display: '伪造100万' } };
  assert.equal(publicJob(unknown).salary, null);
  assert.match(toCsv([unknown]), /官方未披露/);
});

test('隔离HTTP岗位API和导出支持薪资，不改变真实数据库', async t => {
  const root = fileURLToPath(new URL('../data/', import.meta.url));
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'test-salary-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const app = await createApp({ storePath: join(directory, 'store.json'), autoSync: false });
  await app.store.update(state => { state.jobs = [manual('岗位职责：AI 工程开发。薪资：300-500元/天。')]; });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => app.server.close(resolve)));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const list = await (await fetch(`${base}/api/jobs`)).json();
  assert.equal(list.jobs[0].salary.period, 'day');
  const detail = await (await fetch(`${base}/api/jobs/tencent%3Asalary-test`)).json();
  assert.match(detail.salary.evidence, /薪资/);
  assert.match(await (await fetch(`${base}/api/export`)).text(), /300-500元\/天/);
});
