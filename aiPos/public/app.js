import { initMatching } from './matching.js';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
const params = new URLSearchParams(location.search);
let saved = [];
try { const value = JSON.parse(localStorage.getItem('aipos:favorites') || '[]'); if (Array.isArray(value)) saved = value.filter(id => typeof id === 'string').slice(0, 300); } catch { saved = []; }
const state = {
  meta: null, favorites: new Set(saved), view: ['jobs', 'favorites', 'companies', 'matching'].includes(params.get('view')) ? params.get('view') : 'jobs',
  filters: { q: params.get('q') || '', category: params.get('category') || '', type: params.get('type') || '', degree: params.get('degree') || '', year: params.get('year') || '', city: params.get('city') || '', region: params.get('region') || '', company: params.get('company') || '', status: params.has('status') ? params.get('status') : 'open', includeUnknown: params.get('includeUnknown') !== 'false', sort: params.get('sort') || 'verified' },
  page: Math.max(1, Number.parseInt(params.get('page'), 10) || 1), pageSize: [20, 50, 100].includes(Number(params.get('pageSize'))) ? Number(params.get('pageSize')) : 50, companyQuery: '', sourceFilter: '', total: 0
};
let jobsController;
let searchTimer;
let pollTimer;
let toastTimer;
let submittingSync = false;
let watchedRunId = null;

function toast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3500);
}

function formatTime(value, short = false) {
  if (!value) return '尚未同步';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '待核实';
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', ...(short ? {} : { hour: '2-digit', minute: '2-digit' }), timeZone: 'Asia/Shanghai' }).format(date);
}

async function api(path, options = {}) {
  const response = await fetch(path, { ...options, signal: options.signal || AbortSignal.timeout(100000) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `请求失败：HTTP ${response.status}`);
  return result;
}

function query(includePage = true) {
  const result = new URLSearchParams();
  for (const [key, value] of Object.entries(state.filters)) {
    if (key === 'status' || key === 'includeUnknown' || value) result.set(key, String(value));
  }
  if (state.view === 'favorites') result.set('ids', [...state.favorites].join(','));
  if (includePage) { result.set('page', String(state.page)); result.set('pageSize', String(state.pageSize)); }
  return result;
}

function updateUrl() {
  const url = query();
  url.delete('ids');
  if (state.view !== 'jobs') url.set('view', state.view);
  history.replaceState(null, '', `${location.pathname}?${url}`);
  $('#export-jobs').href = `/api/export?${query(false)}`;
}

function populateSelect(selector, options) {
  const element = $(selector);
  const previous = element.value;
  element.innerHTML = options.map(([value, label]) => `<option value="${escape(value)}">${escape(label)}</option>`).join('');
  if (options.some(([value]) => String(value) === previous)) element.value = previous;
}

function renderFilters() {
  if (!state.meta) return;
  const companyOptions = [{ id: '', name: '全部公司' }, ...state.meta.companies.filter(company => company.jobCount > 0 || company.id === state.filters.company)];
  $('#company-quick-options').innerHTML = companyOptions.map(company => `<button class="company-filter-chip${state.filters.company === company.id ? ' active' : ''}" data-company-filter="${escape(company.id)}" aria-pressed="${state.filters.company === company.id}">${escape(company.name)}</button>`).join('');
  const categories = [{ id: '', name: '全部方向' }, ...state.meta.categories];
  $('#category-filters').innerHTML = categories.map(category => `<button class="category-option${state.filters.category === category.id ? ' active' : ''}" data-category="${escape(category.id)}" aria-pressed="${state.filters.category === category.id}">${escape(category.name)}</button>`).join('');
  $$('#type-filters button').forEach(button => { button.classList.toggle('active', button.dataset.type === state.filters.type); button.setAttribute('aria-pressed', String(button.dataset.type === state.filters.type)); });
  for (const key of ['degree', 'year', 'city', 'region', 'company', 'status']) $(`#${key}-filter`).value = state.filters[key];
  $('#unknown-filter').checked = state.filters.includeUnknown;
  $('#search-input').value = state.filters.q;
  $('#sort-select').value = state.filters.sort;
}

function renderMeta(updateFilters = true) {
  const meta = state.meta;
  $('#metric-jobs').textContent = meta.stats.open;
  $('#metric-active').textContent = meta.stats.activeCompanies;
  $('#metric-connected').innerHTML = `${meta.stats.connectedSources}<span>/${meta.stats.companies}</span>`;
  $('#sync-heading').textContent = meta.sync.running ? `同步中 · ${meta.sync.currentCompany || '准备数据'}` : meta.lastSyncAt ? (meta.stats.successfulSources === meta.stats.connectedSources ? '公开数据源已同步' : '部分数据源需检查') : '等待首次同步';
  const detail = meta.sync.detail;
  $('#sync-time').textContent = meta.sync.running ? `${meta.sync.completed}/${meta.sync.total} 个来源 · ${detail?.page ? `第 ${detail.page}/${detail.pages} 页 · ` : ''}已读取 ${detail?.fetched || 0} 条` : `最近运行：${formatTime(meta.lastSyncAt)} · 北京时间`;
  $('#schedule-description').textContent = meta.nextSyncNote;
  $('#sync-button').disabled = submittingSync || meta.sync.running;
  $('#sync-button').innerHTML = `${icon('refresh')}${meta.sync.running ? '正在全量同步' : '现在同步'}`;
  if (updateFilters) {
    populateSelect('#company-filter', [['', '全部公司'], ...meta.companies.map(company => [company.id, `${company.name}${company.jobCount ? ` · ${company.jobCount}` : ''}`])]);
    populateSelect('#manual-company', [['', '请选择企业'], ...meta.companies.map(company => [company.id, `${company.name} (${company.id})`])]);
    populateSelect('#city-filter', [['', '所有地点'], ...meta.cities.map(city => [city, city])]);
    const currentYear = new Date().getFullYear();
    const years = [...new Set([...meta.years, currentYear, currentYear + 1, currentYear + 2, currentYear + 3])].sort();
    populateSelect('#year-filter', [['', '不限'], ...years.map(year => [year, `${year} 年`])]);
    renderFilters();
  }
  renderCompanies();
  renderSyncReport();
  if (meta.sync.running || watchedRunId) schedulePoll();
}

async function loadMeta(updateFilters = true) {
  state.meta = await api('/api/meta');
  renderMeta(updateFilters);
}

function schedulePoll() {
  if (pollTimer) return;
  pollTimer = setTimeout(async () => {
    pollTimer = null;
    try {
      const previous = state.meta?.sync.completed;
      await loadMeta(false);
      if (watchedRunId && !state.meta.sync.running) {
        const result = state.meta.sync.runId === watchedRunId ? state.meta.sync : state.meta.lastSyncRun?.runId === watchedRunId ? state.meta.lastSyncRun : null;
        watchedRunId = null;
        if (!result || result.error) feedback(result?.error || '任务可能因服务重启中断，请查看数据源状态。', true);
        else {
          const success = result.results.filter(source => source.success && source.complete !== false).length;
          feedback(`同步结束：${success}/${result.results.length} 个来源完整完成。${success < result.results.length ? '部分来源失败或未完整遍历，旧数据保留，请查看来源状态。' : '岗位及核验时间已更新。'}`, success < result.results.length);
        }
      }
      if (previous !== state.meta.sync.completed || !state.meta.sync.running) {
        renderMeta();
        if (state.view !== 'companies') await loadJobs();
      }
    } catch {
      $('#sync-time').textContent = '连接中断，正在重试查询；后台任务不会因页面断开而取消';
      schedulePoll();
    }
  }, 2500);
}

function statusLabel(status) { return { open: '官网在列', unverified: '待核实', closed: '已截止' }[status] || '待核实'; }
function companyFor(id) { return state.meta.companies.find(company => company.id === id); }
function categoryFor(id) { return state.meta.categories.find(category => category.id === id)?.name || 'AI 岗位'; }
function avatar(company) { return `<span class="company-avatar">${escape(company.name === 'Databricks' ? 'Db' : company.name === 'Stripe' ? 'S' : company.name === 'Figma' ? 'F' : company.name.slice(0, 2))}</span>`; }
function bookmark(job) { const selected = state.favorites.has(job.id); return `<button class="bookmark-button${selected ? ' saved' : ''}" data-save="${escape(job.id)}" aria-label="${selected ? '取消收藏' : '收藏'} ${escape(job.title)}" aria-pressed="${selected}">${icon('bookmark')}</button>`; }

function jobCard(job) {
  const company = companyFor(job.companyId);
  const locations = job.locations.filter(Boolean).join(' / ');
  return `<article class="job-card">
    <div class="job-main">
      <h3 class="job-title"><button data-detail="${escape(job.id)}" title="${escape(job.title)}">${escape(job.title)}</button></h3>
      <div class="job-meta"><span class="job-company">${escape(company.name)}</span>${locations ? `<span class="job-location" title="${escape(locations)}">${escape(locations)}</span>` : ''}<span>${job.type === 'internship' ? '学生实习' : '应届校招'}</span>${job.degree ? `<span>${escape(job.degree)}起</span>` : ''}${job.gradYears.length ? `<span>${escape(job.gradYears.join(' / '))}届</span>` : ''}</div>
      <div class="job-row-bottom"><div class="tag-list"><span class="tag tag-category">${escape(categoryFor(job.category))}</span>${job.tags.filter(Boolean).slice(0, 2).map(tag => `<span class="tag">${escape(tag)}</span>`).join('')}</div><div class="status-line status-${escape(job.status)}"><span class="status-dot"></span>${statusLabel(job.status)}${job.lastVerifiedAt ? ` · ${escape(formatTime(job.lastVerifiedAt, true))}更新` : ''}${job.deadline ? ` · ${escape(job.deadline)}截止` : ''}${job.sourceType !== 'api' ? ' · 人工补录' : ''}</div></div>
    </div>
    <div class="job-side">${job.salary?.display ? `<div class="job-salary"><strong>${escape(job.salary.display)}</strong><span>官方薪资</span></div>` : ''}<div class="job-actions">${bookmark(job)}<button class="detail-link" data-detail="${escape(job.id)}" aria-label="查看详情：${escape(job.title)}">查看详情 ${icon('arrow')}</button></div></div>
  </article>`;
}

function emptyState(title, description, actions = '') {
  return `<div class="empty-state"><div class="empty-mark">↗</div><h3>${escape(title)}</h3><p>${escape(description)}</p>${actions ? `<div class="empty-actions">${actions}</div>` : ''}</div>`;
}

function renderPagination(result, maxPage) {
  const pages = [...new Set([1, state.page - 1, state.page, state.page + 1, maxPage])].filter(page => page >= 1 && page <= maxPage).sort((a, b) => a - b);
  const pageButtons = pages.map((page, index) => `${index && page - pages[index - 1] > 1 ? '<span class="page-ellipsis" aria-hidden="true">…</span>' : ''}<button data-page="${page}" aria-label="第 ${page} 页"${page === state.page ? ' aria-current="page"' : ''}>${page}</button>`).join('');
  const start = result.total ? (state.page - 1) * result.pageSize + 1 : 0;
  const end = Math.min(state.page * result.pageSize, result.total);
  $('#pagination').innerHTML = `<span class="pagination-summary">${start}–${end} / ${result.total} 个岗位<span class="pagination-page-total"> · 共 ${maxPage} 页</span></span><div class="pagination-controls"><button data-page="${state.page - 1}" ${state.page <= 1 ? 'disabled' : ''}>上一页</button>${pageButtons}<button data-page="${state.page + 1}" ${state.page >= maxPage ? 'disabled' : ''}>下一页</button></div><label class="page-size-label"><span class="sr-only">每页岗位数量</span><select id="page-size">${[20, 50, 100].map(size => `<option value="${size}"${size === state.pageSize ? ' selected' : ''}>${size} 条/页</option>`).join('')}</select></label>`;
}

async function loadJobs() {
  if (!state.meta || state.view === 'companies') return;
  jobsController?.abort();
  jobsController = new AbortController();
  const controller = jobsController;
  $('#job-list').setAttribute('aria-busy', 'true');
  updateUrl();
  try {
    const result = await api(`/api/jobs?${query()}`, { signal: controller.signal });
    if (controller.signal.aborted || state.view === 'companies') return;
    state.total = result.total;
    const maxPage = Math.max(1, Math.ceil(result.total / result.pageSize));
    if (state.page > maxPage) { state.page = maxPage; return loadJobs(); }
    $('#result-count').textContent = result.total;
    $('#list-heading').childNodes[0].textContent = state.view === 'favorites' ? '我的岗位收藏 ' : 'AI 岗位广场 ';
    $('#results-note').textContent = state.view === 'favorites' ? '收藏仅保存在当前浏览器。' : '';
    if (result.jobs.length) $('#job-list').innerHTML = result.jobs.map(jobCard).join('');
    else if (state.view === 'favorites' && !state.favorites.size) $('#job-list').innerHTML = emptyState('给下一步留个位置', '点击岗位右上角的收藏按钮，把想投的机会收在这里。', '<button class="button button-dark" data-switch="jobs">去发现岗位</button>');
    else if (state.meta.sync.running && !state.meta.stats.jobs) $('#job-list').innerHTML = '<div class="empty-state"><div class="loading-spinner"></div><h3>首次同步正在进行</h3><p>只展示真实数据。公开 API 返回后，岗位会自动出现在这里。</p></div>';
    else $('#job-list').innerHTML = emptyState('这一组条件，暂时没有匹配岗位', state.filters.region === 'china' ? '国内已接入字节、腾讯、网易的公开校招与实习分页。试试放宽筛选，或查看数据维护中的覆盖范围及同步状态。' : '试试放宽学历、地点或状态筛选。没有找到不代表企业不招聘，也可能还未接入该数据源。', '<button class="button button-outline" data-reset>清除筛选</button><button class="button button-dark" data-switch="companies">查看企业目录</button>');
    renderPagination(result, maxPage);
  } catch (error) {
    if (error.name === 'AbortError') return;
    $('#job-list').innerHTML = emptyState('暂时没连上数据', error.message, '<button class="button button-dark" data-retry>重新连接</button>');
    $('#pagination').innerHTML = '';
  } finally { if (controller === jobsController) $('#job-list').setAttribute('aria-busy', 'false'); }
}

function renderCompanies() {
  if (!state.meta) return;
  const list = state.meta.companies.filter(company => (!state.companyQuery || company.name.toLowerCase().includes(state.companyQuery.toLowerCase()) || company.id.includes(state.companyQuery.toLowerCase())) && (!state.sourceFilter || (state.sourceFilter === 'api' ? company.adapter !== 'manual' : company.adapter === state.sourceFilter)));
  $('#company-list').innerHTML = list.length ? list.map(company => {
    const source = company.sync;
    const badge = company.adapter === 'manual' ? '人工 / 待接入' : source.status === 'success' ? 'API 已同步' : source.status === 'error' ? '同步异常' : 'API 待同步';
    return `<article class="company-card"><div class="card-top">${avatar(company)}<div><h3>${escape(company.name)}</h3><div class="company-meta">${company.region === 'global' ? '海外企业' : '国内企业'}</div></div><span class="source-badge ${escape(source.status)}">${badge}</span></div><p class="source-note">${escape(company.note)}</p>${source.error ? `<p class="source-error">${escape(source.error)}</p>` : ''}<div class="company-card-footer"><span>${company.jobCount} 个在列 / 待核实岗位</span><div class="company-actions">${company.jobCount ? `<button data-company="${escape(company.id)}">看岗位</button>` : ''}<a href="${escape(company.careerUrl)}" target="_blank" rel="noopener noreferrer">${company.note.includes('仅收录公司官网') ? '公司官网' : '招聘入口'} ↗</a></div></div></article>`;
  }).join('') : emptyState('没有找到这家企业', '试试其他名称，或切换数据源类型。');
}

function renderSyncReport() {
  if (!state.meta) return;
  $('#sync-report').innerHTML = state.meta.companies.filter(company => company.adapter !== 'manual').map(company => `<div class="sync-row${company.sync.status === 'error' ? ' sync-error' : ''}"><div><strong>${escape(company.name)}</strong><p>${company.sync.error ? escape(company.sync.error) : `最近成功：${escape(formatTime(company.sync.lastSuccessAt))} · 本次读取 ${company.sync.totalFetched ?? '—'} 条${company.sync.availableTotal != null ? ` / 项目可见 ${company.sync.availableTotal} 条` : ''}${company.sync.scope ? ` · 范围：${escape(company.sync.scope)}` : ''}`}</p></div><span>${company.sync.status === 'success' ? `${company.sync.complete === false ? '部分读取' : '完整分页'} · ${company.sync.matchedJobs} 个 AI 岗位` : company.sync.status === 'error' ? '异常 · 保留旧数据' : '等待同步'}</span></div>`).join('');
}

function switchView(view) {
  state.view = view;
  $$('.nav-link').forEach(button => { button.classList.toggle('active', button.dataset.view === view); button.setAttribute('aria-current', button.dataset.view === view ? 'page' : 'false'); });
  $('#companies-view').hidden = view !== 'companies';
  $('#matching-view').hidden = view !== 'matching';
  $('#jobs-view').hidden = !['jobs', 'favorites'].includes(view);
  $('#favorite-count').textContent = state.favorites.size;
  updateUrl();
  if (view === 'companies') renderCompanies();
  else if (view !== 'matching') loadJobs();
}

function setFilter(key, value) {
  state.filters[key] = value;
  state.page = 1;
  renderFilters();
  loadJobs();
}

function resetFilters() {
  clearTimeout(searchTimer);
  state.filters = { q: '', category: '', type: '', degree: '', year: '', city: '', region: '', company: '', status: 'open', includeUnknown: true, sort: 'verified' };
  state.page = 1;
  renderFilters();
  loadJobs();
}

function toggleFavorite(id) {
  if (state.favorites.has(id)) state.favorites.delete(id);
  else {
    if (state.favorites.size >= 300) return toast('最多收藏 300 个岗位，请先移除部分收藏。');
    state.favorites.add(id);
  }
  try { localStorage.setItem('aipos:favorites', JSON.stringify([...state.favorites])); }
  catch { toast('浏览器禁止本地存储，收藏仅在本次打开期间有效。'); }
  $('#favorite-count').textContent = state.favorites.size;
  $$('[data-save]').filter(button => button.dataset.save === id).forEach(button => { const selected = state.favorites.has(id); button.classList.toggle('saved', selected); button.setAttribute('aria-pressed', String(selected)); button.setAttribute('aria-label', selected ? '取消收藏岗位' : '收藏岗位'); });
  if (state.view === 'favorites') loadJobs();
  updateUrl();
}

async function showDetail(id) {
  $('#detail-content').innerHTML = `<div class="dialog-header"><h2>岗位原文</h2><button class="icon-button" data-close="detail-dialog" aria-label="关闭岗位详情">${icon('close')}</button></div><div class="empty-state"><div class="loading-spinner"></div><p>读取官方岗位原文…</p></div>`;
  $('#detail-dialog').showModal();
  try {
    const job = await api(`/api/jobs/${encodeURIComponent(id)}`);
    const company = companyFor(job.companyId);
    if (!$('#detail-dialog').open) return;
    const locations = job.locations.filter(Boolean).join(' / ');
    const qualifications = [['招聘类型', job.type === 'internship' ? '学生实习' : '应届校招'], ['学历条件', job.degree ? `${job.degree}起` : ''], ['毕业年份', job.gradYears.join(' / ')], ['截止日期', job.deadline]].filter(([, value]) => value);
    const evidence = [['学历', job.degreeEvidence], ['毕业时间', job.graduationEvidence]].filter(([, value]) => value?.trim()).map(([label, value]) => `${label}：${value}`).join('\n');
    $('#detail-content').innerHTML = `<div class="dialog-header"><h2>岗位详情</h2><button class="icon-button" data-close="detail-dialog" aria-label="关闭岗位详情">${icon('close')}</button></div>
      <div class="detail-intro"><div class="detail-company">${avatar(company)}<div><h3>${escape(company.name)}</h3><div class="company-meta">${job.region === 'global' ? '海外岗位' : '国内岗位'} · ${job.sourceType === 'api' ? '官方数据' : '人工补录'}</div></div>${bookmark(job)}</div><h3 class="detail-title">${escape(job.title)}</h3>${locations ? `<div class="job-subtitle">${icon('location')}${escape(locations)}</div>` : ''}<div class="detail-qualifications">${qualifications.map(([label, value]) => `<div><span>${escape(label)}</span><strong>${escape(value)}</strong></div>`).join('')}</div>${evidence ? `<div class="evidence-block"><h3>资格要求原文</h3><p>${escape(evidence)}</p></div>` : ''}</div>
      <div class="detail-body">${job.salary?.display ? `<section class="salary-detail"><h3>官方薪资</h3><strong>${escape(job.salary.display)}</strong>${job.salary.evidence ? `<p>${escape(job.salary.evidence)}</p>` : ''}${job.salary.sourceUrl ? `<a href="${escape(job.salary.sourceUrl)}" target="_blank" rel="noopener noreferrer">薪资来源 ↗</a>` : ''}</section>` : ''}<div class="tag-list"><span class="tag tag-category">${escape(categoryFor(job.category))}</span>${job.tags.filter(Boolean).map(tag => `<span class="tag">${escape(tag)}</span>`).join('')}</div>${job.description?.trim() ? `<h3>岗位原文</h3><div class="job-description">${escape(job.description)}</div>` : ''}${job.bonus?.length ? `<h3>加分项</h3><div class="bonus-list">${job.bonus.map(line => escape(line)).join('<br>')}</div>` : ''}<div class="source-detail">${job.sourceJobId ? `<span>岗位 ID：${escape(job.sourceJobId)}</span>` : ''}${job.firstSeenAt ? `<span>首次收录：${escape(formatTime(job.firstSeenAt))}</span>` : ''}<span>${statusLabel(job.status)}${job.lastVerifiedAt ? ` · 最近更新：${escape(formatTime(job.lastVerifiedAt))}（北京时间）` : ''}</span>${job.sourceUrl ? `<a href="${escape(job.sourceUrl)}" target="_blank" rel="noopener noreferrer">数据来源 ↗</a>` : ''}</div></div><div class="detail-bottom"><p>${job.status === 'closed' ? '已截止' : job.status === 'unverified' ? '待核实 · 官网确认投递状态' : '投递以企业官网为准'}</p><a class="button button-dark" href="${escape(job.applyUrl)}" target="_blank" rel="noopener noreferrer">前往官方页面 ${icon('external')}</a></div>`;
  } catch (error) { $('#detail-content').innerHTML = `<div class="dialog-header"><h2>读取失败</h2><button class="icon-button" data-close="detail-dialog" aria-label="关闭岗位详情">${icon('close')}</button></div>${emptyState('暂时无法读取岗位', error.message)}`; }
}

function openMaintenance() { $('#maintenance-dialog').showModal(); renderSyncReport(); }
function feedback(message, error = false) { $('#maintenance-feedback').textContent = message; $('#maintenance-feedback').classList.toggle('error', error); }

async function writeApi(path, body) {
  const token = $('#admin-token').value.trim();
  if (!token) throw new Error('请先填写启动终端显示的维护密钥 ADMIN_TOKEN。');
  return api(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-token': token }, body: JSON.stringify(body) });
}

async function refreshData() { await loadMeta(); if (state.view !== 'companies') await loadJobs(); }

const stickySizes = new ResizeObserver(entries => {
  for (const entry of entries) {
    const height = Math.ceil(entry.target.getBoundingClientRect().height);
    if (height > 0) document.documentElement.style.setProperty(entry.target.matches('.site-header') ? '--header-height' : '--toolbar-height', `${height}px`);
  }
});
stickySizes.observe($('.site-header'));
stickySizes.observe($('.jobs-toolbar'));

$$('[data-view]').forEach(button => button.addEventListener('click', () => { state.page = 1; switchView(button.dataset.view); }));
for (const key of ['degree', 'year', 'city', 'region', 'company', 'status']) $(`#${key}-filter`).addEventListener('change', event => setFilter(key, event.target.value));
$('#unknown-filter').addEventListener('change', event => setFilter('includeUnknown', event.target.checked));
$('#sort-select').addEventListener('change', event => setFilter('sort', event.target.value));
$('#pagination').addEventListener('change', async event => {
  if (event.target.id !== 'page-size') return;
  const size = Number(event.target.value);
  if (![20, 50, 100].includes(size)) return;
  state.pageSize = size;
  state.page = 1;
  await loadJobs();
  $('#job-list').scrollIntoView({ behavior: 'smooth', block: 'start' });
});
$('#search-input').addEventListener('input', event => { const value = event.target.value; clearTimeout(searchTimer); searchTimer = setTimeout(() => setFilter('q', value), 250); });
$('#reset-filters').addEventListener('click', resetFilters);
$('#filter-search').addEventListener('click', async () => {
  clearTimeout(searchTimer);
  state.filters.q = $('#search-input').value.trim();
  state.page = 1;
  await loadJobs();
  $('#job-list').scrollIntoView({ behavior: 'smooth', block: 'start' });
});
$('#company-search').addEventListener('input', event => { state.companyQuery = event.target.value; renderCompanies(); });
for (const selector of ['#open-maintenance', '#directory-maintenance']) $(selector).addEventListener('click', openMaintenance);
$('#footer-guide').addEventListener('click', () => $('#guide-dialog').showModal());
$$('dialog').forEach(dialog => dialog.addEventListener('click', event => { if (event.target === dialog) { const rect = dialog.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close(); } }));

document.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  if (button.hasAttribute('data-close')) $(`#${button.dataset.close}`).close();
  else if (button.hasAttribute('data-company-filter')) setFilter('company', button.dataset.companyFilter);
  else if (button.hasAttribute('data-category')) setFilter('category', button.dataset.category);
  else if (button.hasAttribute('data-type')) setFilter('type', button.dataset.type);
  else if (button.hasAttribute('data-query')) setFilter('q', button.dataset.query);
  else if (button.hasAttribute('data-detail')) showDetail(button.dataset.detail);
  else if (button.hasAttribute('data-save')) toggleFavorite(button.dataset.save);
  else if (button.hasAttribute('data-reset')) resetFilters();
  else if (button.hasAttribute('data-switch')) { state.page = 1; switchView(button.dataset.switch); }
  else if (button.hasAttribute('data-retry')) refreshData().catch(error => toast(error.message));
  else if (button.hasAttribute('data-page')) { state.page = Number(button.dataset.page); await loadJobs(); $('#job-list').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  else if (button.hasAttribute('data-company')) { resetFilters(); state.filters.company = button.dataset.company; renderFilters(); switchView('jobs'); $('#list-heading').scrollIntoView({ behavior: 'smooth' }); }
  else if (button.hasAttribute('data-source')) { state.sourceFilter = button.dataset.source; $$('#source-filters button').forEach(item => item.classList.toggle('active', item === button)); renderCompanies(); }
  else if (button.hasAttribute('data-panel')) { $$('.maintenance-panel').forEach(panel => { panel.hidden = panel.id !== button.dataset.panel; }); $$('.maintenance-tabs button').forEach(item => item.classList.toggle('active', item === button)); feedback(''); }
});

document.addEventListener('keydown', event => {
  if (event.key === '/' && !event.ctrlKey && !event.metaKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !$$('dialog').some(dialog => dialog.open)) { event.preventDefault(); if (state.view === 'companies') switchView('jobs'); $('#search-input').focus(); }
});

$('#sync-button').addEventListener('click', async () => {
  const button = $('#sync-button');
  button.disabled = true;
  submittingSync = true;
  feedback('正在提交全量后台任务；页面关闭不会取消服务中的任务。');
  try {
    const result = await writeApi('/api/sync', {});
    watchedRunId = result.runId;
    schedulePoll();
    feedback(`全量任务已${result.existing ? '在运行' : '启动'}。逐页低频读取可能需要几分钟，完成后自动刷新。`);
    await loadMeta(false);
  } catch (error) { feedback(error.message, true); }
  finally { submittingSync = false; button.disabled = state.meta?.sync.running || false; }
});

$('#manual-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = $('#manual-submit');
  button.disabled = true;
  try {
    const form = Object.fromEntries(new FormData(event.currentTarget));
    const split = value => value.split(/\s*[\/，,]\s*/).map(item => item.trim()).filter(Boolean);
    const job = { ...form, locations: split(form.locations), tags: split(form.tags), gradYears: split(form.gradYears).map(Number) };
    const result = await writeApi('/api/import', [job]);
    feedback(`已保存 ${result.imported} 个岗位。可在岗位广场查看；再次提交相同 ID 可更新。`);
    await refreshData();
  } catch (error) { feedback(error.message, true); }
  finally { button.disabled = false; }
});

$('#bulk-template').addEventListener('click', () => {
  if ($('#bulk-json').value.trim()) return toast('已保留当前内容；清空后才能填入字段模板。');
  $('#bulk-json').value = JSON.stringify([{ companyId: '', sourceJobId: '', title: '', category: 'research', type: 'graduate', locations: [], degree: null, degreeEvidence: '', gradYears: [], graduationEvidence: '', deadline: null, status: 'unverified', applyUrl: '', sourceUrl: '', tags: [], description: '' }], null, 2);
});

$('#bulk-import').addEventListener('click', async () => {
  const button = $('#bulk-import'); button.disabled = true;
  try {
    let body;
    try { body = JSON.parse($('#bulk-json').value); } catch { throw new Error('JSON 格式无效，请检查引号、逗号和数组括号。'); }
    const result = await writeApi('/api/import', body);
    feedback(`已导入 / 更新 ${result.imported} 个真实岗位。`);
    await refreshData();
  } catch (error) { feedback(error.message, true); }
  finally { button.disabled = false; }
});

initMatching({ api, escape, jobCard });
try { await loadMeta(); switchView(state.view); }
catch (error) { $('#job-list').innerHTML = emptyState('服务暂时没有响应', error.message, '<button class="button button-dark" data-retry>重新连接</button>'); $('#job-list').setAttribute('aria-busy', 'false'); }
