import { classify, extractQualifications, plainText, safeUrl } from './jobs.js';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function readApi(url, fetcher, body) {
  const response = await fetcher(url, {
    method: body ? 'POST' : 'GET',
    headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20000), redirect: 'error'
  });
  if (!response.ok) throw new Error(`官方接口 HTTP ${response.status}，停止本次读取`);
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('官方接口未返回 JSON，可能需要验证；停止读取');
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > 10 * 1024 * 1024) throw new Error('官方接口响应过大，停止读取');
    chunks.push(chunk);
  }
  const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (result.status !== undefined && result.status !== 0) {
    const error = new Error(`官方接口业务错误：${result.message || result.status}`);
    error.sourceMessage = result.message;
    throw error;
  }
  if (result.code !== undefined && ![0, 200].includes(result.code)) throw new Error(`官方接口业务错误：${result.msg || result.code}`);
  if (!result.data) throw new Error('官方接口结构变化，保留旧数据');
  return result.data;
}

export function normalizeDomestic({ company, id, title, type, description, requirement, locations, applyUrl, sourceUrl, projectName, projectEvidence = '', updatedAt = null, transport = 'direct', raw }, now = new Date().toISOString()) {
  if (!id || !/^[\w.-]{1,100}$/.test(String(id)) || typeof title !== 'string' || typeof description !== 'string' || typeof requirement !== 'string') throw new Error('国内岗位字段结构变化，保留旧数据');
  if (!['graduate', 'internship'].includes(type) || !projectName) throw new Error('岗位缺少明确的校招项目证据');
  const text = `${plainText(description)}\n\n任职要求\n${plainText(requirement)}`.trim();
  const classification = classify(title, text, type);
  if (!classification) return null;
  const qualifications = extractQualifications(title, plainText(requirement));
  const graduation = extractQualifications('', `${plainText(requirement)}\n${plainText(projectEvidence)}`);
  const contentComplete = plainText(description).length + plainText(requirement).length >= 20;
  return {
    id: `${company.id}:${id}`, sourceJobId: String(id), companyId: company.id,
    title: plainText(title), description: `招聘项目：${plainText(projectName)}${projectEvidence ? `\n项目资格：${plainText(projectEvidence)}` : ''}\n\n岗位职责\n${text}`,
    locations: [...new Set(locations.map(place => plainText(place).replace(/总部$/, '')).filter(Boolean))], region: company.region,
    ...classification, type, ...qualifications,
    gradYears: graduation.gradYears, graduationEvidence: graduation.graduationEvidence,
    projectName: plainText(projectName), projectEvidence: plainText(projectEvidence),
    classificationEvidence: `${title}；官网招聘项目：${projectName}`,
    deadline: null, applyUrl: safeUrl(applyUrl), sourceUrl: safeUrl(sourceUrl),
    sourceType: 'api', sourceTransport: transport, reviewStatus: 'rule-reviewed',
    status: contentComplete ? 'open' : 'unverified', contentComplete, firstSeenAt: now, lastSeenAt: now, lastVerifiedAt: now,
    sourceUpdatedAt: updatedAt, missingCount: 0, raw
  };
}

export async function collectPages(readPage, getId, { pauseMs = 600, onProgress = () => {} } = {}) {
  const records = new Map();
  let expectedTotal = null;
  let stable = true;
  let pageSize = 100;
  let pages = 0;
  for (let page = 1; ; page++) {
    const { items, total } = await readPage(page, pageSize);
    if (!Array.isArray(items) || !Number.isInteger(total) || total < 0 || total > 100000) throw new Error('岗位分页结构或总量异常，停止本次读取');
    if (expectedTotal !== null && total !== expectedTotal) stable = false;
    expectedTotal = total;
    if (page === 1 && items.length && items.length < pageSize && total > items.length) pageSize = items.length;
    const before = records.size;
    for (const item of items) {
      const id = getId(item);
      if (!id) throw new Error('分页岗位 ID 缺失，停止本次读取');
      records.set(String(id), item);
    }
    pages = page;
    onProgress({ stage: 'list', page, pages: Math.ceil(total / pageSize), fetched: records.size, availableTotal: total });
    if (page * pageSize >= total) break;
    if (!items.length || records.size === before) throw new Error('官网分页未前进，未完成全量；保留旧数据');
    await pause(pauseMs);
  }
  return { records, availableTotal: expectedTotal, pages, complete: stable && records.size === expectedTotal };
}

export async function fetchTencent(company, fetcher = fetch, options = {}) {
  const groups = await readApi('https://join.qq.com/api/v1/position/getProjectMapping', fetcher);
  if (!Array.isArray(groups)) throw new Error('腾讯校招项目结构变化');
  const projects = new Map();
  const mappingIds = [];
  for (const group of groups) for (const project of group.subProjectList || []) {
    if (project.status !== 1) continue;
    const type = /实习/.test(project.projectName) ? 'internship' : /校招|校园招聘|应届/.test(project.projectName) ? 'graduate' : null;
    if (!type) throw new Error(`腾讯公开招聘项目无法识别类型：${project.projectName}，停止全量读取`);
    mappingIds.push(project.mappingId);
    for (const id of String(project.projectId).split(',')) projects.set(id, { name: project.projectName, evidence: project.recruitRangDesc || '', type });
  }
  if (!projects.size) throw new Error('未找到腾讯有效校招 / 实习项目');
  const pagination = await collectPages(async (pageIndex, pageSize) => {
    const data = await readApi(company.endpoint, fetcher, {
      projectIdList: [], projectMappingIdList: mappingIds, keyword: '', bgList: [],
      workCountryType: 0, workCityList: [], recruitCityList: [], positionFidList: [], pageIndex, pageSize
    });
    return { items: data.positionList, total: data.count };
  }, item => typeof item.positionTitle === 'string' && item.postId, options);
  const { records } = pagination;
  const jobs = [];
  const ids = new Set([...records.keys()].map(id => `${company.id}:${id}`));
  const closedIds = new Set();
  const candidates = [];
  for (const item of records.values()) {
    const project = projects.get(String(item.projectId));
    if (!project) throw new Error('腾讯返回未识别的招聘项目，无法确认全量范围');
    if (classify(item.positionTitle, '', project.type)) candidates.push({ item, project });
  }
  let index = 0;
  let nextStart = 0;
  let failure = null;
  const worker = async () => {
    while (index < candidates.length && !failure) {
      const { item, project } = candidates[index++];
      const startAt = Math.max(Date.now(), nextStart);
      nextStart = startAt + (options.pauseMs ?? 600);
      await pause(Math.max(0, startAt - Date.now()));
      if (failure) return;
      options.onProgress?.({ stage: 'details', fetched: records.size, matched: jobs.length, detailIndex: index, detailTotal: candidates.length, title: item.positionTitle });
      const sourceUrl = `https://join.qq.com/api/v1/jobDetails/getJobDetailsByPostId?postId=${encodeURIComponent(item.postId)}`;
      let detail;
      try { detail = await readApi(sourceUrl, fetcher); }
      catch (error) {
        if (error.sourceMessage === '岗位已下架') { closedIds.add(`${company.id}:${item.postId}`); continue; }
        failure = error;
        return;
      }
      try {
        if (String(detail.postId) !== String(item.postId) || typeof detail.desc !== 'string' || typeof detail.request !== 'string') throw new Error('腾讯岗位详情结构变化');
        const job = normalizeDomestic({
          company, id: item.postId, title: item.positionTitle, type: project.type,
          description: detail.desc, requirement: detail.request,
          locations: detail.workCityList || String(item.workCities).split(/\s+/),
          applyUrl: `https://join.qq.com/post_detail.html?postid=${encodeURIComponent(item.postId)}`,
          sourceUrl, projectName: project.name, projectEvidence: project.evidence,
          raw: { list: item, detail, project }
        });
        if (job) jobs.push(job);
      } catch (error) { failure = error; }
    }
  };
  await Promise.all([worker(), worker()]);
  if (failure) throw failure;
  jobs.sort((a, b) => a.id.localeCompare(b.id));
  return { jobs, ids, closedIds, total: records.size, availableTotal: pagination.availableTotal, complete: pagination.complete, scope: '腾讯官网公开校招 / 学生实习项目，无关键词逐页全量读取后匹配 AI 技术岗', queries: [{ projects: mappingIds, pages: pagination.pages, fetched: records.size, confirmedClosed: closedIds.size, complete: pagination.complete }] };
}

async function readPublicText(url, fetcher) {
  const response = await fetcher(url, { signal: AbortSignal.timeout(20000), redirect: 'error' });
  if (!response.ok) throw new Error(`官方项目配置 HTTP ${response.status}，停止读取`);
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > 8 * 1024 * 1024) throw new Error('项目配置响应过大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function discoverLeihuo(fetcher) {
  const html = await readPublicText('https://leihuo.163.com/campus/', fetcher);
  const script = [...html.matchAll(/<script[^>]*src=["']([^"']+\/js\/index_[^"']+\.js)["']/g)].map(match => match[1]).find(url => new URL(url).hostname === 'leihuo.res.netease.com');
  if (!script) throw new Error('雷火官网项目配置路径变化，无法确认全量范围');
  const text = await readPublicText(script, fetcher);
  const config = text.match(/\.PROJECTS=\{([^}]+)\}/)?.[1];
  if (!config) throw new Error('雷火官网项目 ID 配置变化');
  const entries = [...config.matchAll(/(\w+):["'](\d+)["']/g)];
  if (entries.some(match => !['full', 'research', 'intern', 'dailyIntern'].includes(match[1]))) throw new Error('雷火出现未识别招聘项目，无法确认完整覆盖');
  const projects = entries.map(match => ({ host: 'campus.163.com', id: match[2], type: match[1] === 'full' ? 'graduate' : 'internship' }));
  if (!projects.length) throw new Error('雷火官网缺少招聘项目 ID');
  return projects;
}

export async function fetchNetease(company, fetcher = fetch, options = {}) {
  const navigation = await readApi('https://campus.163.com/api/campuspc/project/navigation/list', fetcher);
  if (!Array.isArray(navigation)) throw new Error('网易项目结构变化');
  const projects = new Map();
  let hasHr = false;
  let hasLeihuo = false;
  for (const group of navigation) for (const item of group.children || []) {
    let url;
    const studentProject = /实习|校招|校园招聘|应届|AI|算法/i.test(item.title);
    try { url = new URL(item.link); } catch {
      if (studentProject) throw new Error(`网易学生招聘入口无法解析：${item.title}`);
      continue;
    }
    if (url.hostname === 'hr.163.com' && url.searchParams.get('workType') === '1') { hasHr = true; continue; }
    if (url.hostname === 'leihuo.163.com' && url.pathname.startsWith('/campus/')) { hasLeihuo = true; continue; }
    if (!['campus.163.com', 'campus.game.163.com'].includes(url.hostname) || url.pathname !== '/app/job/position') {
      if (studentProject) throw new Error(`网易新增学生招聘入口未接入：${item.title}，无法确认全量`);
      continue;
    }
    const id = url.searchParams.get('id');
    if (!/^\d+$/.test(id || '')) throw new Error('网易项目 ID 无效');
    const type = /实习/.test(`${group.title} ${item.title}`) ? 'internship' : /应届|校招|校园招聘/.test(`${group.title} ${item.title}`) ? 'graduate' : null;
    if (!type) throw new Error('网易招聘项目类型不明确');
    projects.set(`${url.hostname}:${id}`, { host: url.hostname, id, type });
  }
  if (hasLeihuo) for (const project of await (options.discoverLeihuo || discoverLeihuo)(fetcher)) projects.set(`${project.host}:${project.id}`, project);
  if (!projects.size && !hasHr) throw new Error('未发现网易公开校招 / 实习项目');
  const ids = new Set();
  const jobs = new Map();
  const queries = [];
  let total = 0;
  let availableTotal = 0;
  let complete = true;
  for (const project of projects.values()) {
    const { host, id: projectId } = project;
    const base = `https://${host}`;
    const banner = await readApi(`${base}/api/campuspc/project/banner?projectId=${projectId}`, fetcher);
    if (!banner.projectName || ![0, 1].includes(banner.projectStatus)) throw new Error('网易招聘项目状态不明确');
    if (banner.projectStatus === 0) { queries.push({ project: banner.projectName, id: projectId, status: 'closed', fetched: 0 }); continue; }
    const type = /实习/.test(banner.projectName) ? 'internship' : /校招|校园招聘|应届/.test(banner.projectName) ? 'graduate' : project.type;
    const pagination = await collectPages(async (page, pageSize) => {
      const data = await readApi(`${base}/api/campuspc/position/getJobList?${new URLSearchParams({ pageSize, currentPage: page, projectId })}`, fetcher);
      return { items: data.list, total: data.total };
    }, item => String(item.projectId) === projectId && typeof item.positionName === 'string' && item.id, {
      ...options, onProgress: progress => options.onProgress?.({ ...progress, project: banner.projectName })
    });
    total += pagination.records.size;
    availableTotal += pagination.availableTotal;
    complete &&= pagination.complete;
    for (const item of pagination.records.values()) {
      ids.add(`${company.id}:${item.id}`);
      const job = normalizeDomestic({
        company, id: item.id, title: item.positionName, type,
        description: item.positionDescription, requirement: item.positionRequirement,
        locations: String(item.workPlaceName || '').split(/[,，、]/),
        applyUrl: `${base}/app/detail/index?id=${item.id}&projectId=${projectId}`,
        sourceUrl: `${base}/api/campuspc/position/getJobList?projectId=${projectId}`,
        projectName: banner.projectName, projectEvidence: banner.projectName,
        updatedAt: item.updateTime ? new Date(item.updateTime).toISOString() : null,
        raw: { job: item, project: { id: projectId, name: banner.projectName } }
      });
      if (job) jobs.set(job.id, job);
    }
    queries.push({ project: banner.projectName, id: projectId, host, pages: pagination.pages, fetched: pagination.records.size, availableTotal: pagination.availableTotal, complete: pagination.complete });
    await pause(options.pauseMs ?? 600);
  }
  if (hasHr) {
    const endpoint = 'https://hr.163.com/api/hr163/position/queryPage';
    const pagination = await collectPages(async (currentPage, pageSize) => {
      const data = await readApi(endpoint, fetcher, { currentPage, pageSize, workType: '1' });
      return { items: data.list, total: data.total };
    }, item => String(item.workType) === '1' && typeof item.name === 'string' && item.id, {
      ...options, onProgress: progress => options.onProgress?.({ ...progress, project: '网易日常实习 workType=1' })
    });
    total += pagination.records.size;
    availableTotal += pagination.availableTotal;
    complete &&= pagination.complete;
    for (const item of pagination.records.values()) {
      const id = `hr-${item.id}`;
      ids.add(`${company.id}:${id}`);
      const job = normalizeDomestic({
        company, id, title: item.name, type: 'internship', description: item.description, requirement: item.requirement,
        locations: (item.workPlaceNameList || []).map(place => place.replace(/市$/, '')),
        applyUrl: `https://hr.163.com/job-detail.html?id=${item.id}&lang=zh`, sourceUrl: endpoint,
        projectName: '网易官网日常实习（workType=1）', updatedAt: item.updateTime ? new Date(item.updateTime).toISOString() : null,
        raw: item
      });
      if (job) jobs.set(job.id, job);
    }
    queries.push({ project: '网易日常实习 workType=1', pages: pagination.pages, fetched: pagination.records.size, availableTotal: pagination.availableTotal, complete: pagination.complete });
  }
  return { jobs: [...jobs.values()], ids, total, availableTotal, complete, queries, scope: '网易官网导航公开校招 / 实习项目：互联网、互娱、AI实习专项、雷火及 hr.163.com 日常实习；逐项目、逐页全量读取' };
}

export async function fetchBytedance(company, fetcher = fetch, options = {}) {
  const { chromium } = await import('playwright-core');
  let browser;
  try { browser = await (options.launchBrowser || (() => chromium.launch({ channel: 'chrome', headless: true })))(); }
  catch { throw new Error('字节数据源需要本机安装 Chrome；不生成签名或绕过验证'); }
  let pagination;
  try {
    const page = await browser.newPage();
    pagination = await collectPages(async (current, pageSize) => {
      const url = new URL('https://jobs.bytedance.com/campus/position');
      url.search = new URLSearchParams({ current: String(current), limit: String(pageSize) }).toString();
      const responsePromise = page.waitForResponse(response => {
        const api = new URL(response.url());
        return api.hostname === 'jobs.bytedance.com' && api.pathname === '/api/v1/search/job/posts' && !api.searchParams.get('keyword') && Number(api.searchParams.get('offset')) === (current - 1) * pageSize;
      }, { timeout: 30000 });
      const [, response] = await Promise.all([
        page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30000 }),
        responsePromise
      ]);
      if (!response.ok()) throw new Error(`字节官网岗位 API HTTP ${response.status()}；停止读取`);
      const result = await response.json();
      if (result.code !== 0) throw new Error('字节官网岗位 API 异常或要求验证；停止读取');
      return { items: result.data?.job_post_list, total: result.data?.count };
    }, item => typeof item.title === 'string' && item.id, { ...options, pauseMs: options.pauseMs ?? 1000 });
  } finally { await browser.close(); }
  const { records } = pagination;
  const jobs = [];
  for (const item of records.values()) {
    const projectName = item.job_subject?.name?.i18n || item.job_subject?.name?.zh_cn || '';
    const campusParent = item.recruit_type?.parent?.name;
    const type = item.recruit_type?.name === '实习' ? 'internship' : item.recruit_type?.name === '正式' && /校招|校园/.test(projectName) ? 'graduate' : null;
    if (!type || campusParent !== '校招') continue;
    const job = normalizeDomestic({
      company, id: item.id, title: item.title, type,
      description: item.description, requirement: item.requirement,
      locations: (item.city_list || [item.city_info]).filter(Boolean).map(place => place.name),
      applyUrl: `https://jobs.bytedance.com/campus/position/${item.id}/detail`,
      sourceUrl: company.endpoint, projectName, projectEvidence: projectName,
      updatedAt: item.publish_time ? new Date(item.publish_time).toISOString() : null,
      transport: 'browser', raw: item
    });
    if (job) jobs.push(job);
  }
  return { jobs, ids: new Set([...records.keys()].map(id => `${company.id}:${id}`)), total: records.size, availableTotal: pagination.availableTotal, complete: pagination.complete, queries: [{ keyword: '', pages: pagination.pages, fetched: records.size, complete: pagination.complete }], scope: '字节官网校招门户，校招 / 学生实习所有公开分页，无关键词限制，逐页全量读取后匹配 AI 技术岗' };
}
