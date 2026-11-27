import { categories, companyById } from './catalog.js';

const rank = { '专科': 1, '本科': 2, '硕士': 3, '博士': 4 };
const day = 86400000;

export function plainText(value = '') {
  return String(value)
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, entity) => {
      const code = entity[0].toLowerCase() === 'x' ? parseInt(entity.slice(1), 16) : Number(entity);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'").replace(/&amp;/gi, '&').replace(/&nbsp;/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<\/(?:p|div|h[1-6]|li|ul|ol)>|<br\s*\/?\s*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '• ').replace(/<[^>]+>/g, '')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n/g, '\n\n').trim();
}

export function classify(title, description = '', campusType = null) {
  const campus = ['graduate', 'internship'].includes(campusType) || /校招|校园|应届|实习|\bintern(?:ship)?\b|\bnew[ -]grad(?:uate)?s?\b|\bgraduate\b|\bearly[ -]career\b/i.test(title);
  const senior = /\b(?:senior|staff|principal|director)\b|资深|高级|负责人/i.test(title);
  if (!campus || senior || /high school|高中|博士后|博后|postdoc/i.test(title)) return null;
  if (/运营|产品经理|设计实习|设计师|designer|product manager/i.test(title) && !/算法|开发|研发|工程师|research|engineer/i.test(title)) return null;
  const signal = /大模型|人工智能|机器学习|深度学习|算法|自然语言|计算机视觉|生成式|多模态|智能体|\b(?:AI|ML|NLP|LLM|GenAI|AIGC|RAG|Agent)\b|machine learning|deep learning|data scien(?:ce|tist)|computer vision/i;
  if (!signal.test(title)) return null;
  const category = /infra|推理|训练平台|训练系统|基础系统|算力|系统优化/i.test(title) ? 'infrastructure'
    : /算法|研究|research|scientist/i.test(title) ? 'research'
    : /应用|agent|rag|全栈|后端|前端|客户端|\bAI engineer\b/i.test(title) ? 'application' : 'research';
  const tags = [];
  for (const [name, pattern] of [
    ['大模型', /大模型|\bLLM\b|GenAI|generative AI/i],
    ['机器学习', /机器学习|machine learning|\bML\b/i],
    ['NLP', /自然语言|\bNLP\b|natural language/i],
    ['计算机视觉', /计算机视觉|computer vision|\bCV\b/i],
    ['Agent', /智能体|\bagents?\b/i],
    ['RAG', /\bRAG\b|retrieval.augmented/i],
    ['PyTorch', /pytorch/i],
    ['Python', /\bpython\b/i],
    ['AI Infra', /AI infra|推理优化|inference optim/i]
  ]) if (pattern.test(`${title}\n${description}`)) tags.push(name);
  return { category, type: campusType || (/实习|\bintern(?:ship)?\b/i.test(title) ? 'internship' : 'graduate'), tags: tags.slice(0, 6), classificationEvidence: title };
}

export function extractQualifications(title, text) {
  const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
  const clauses = lines.flatMap(line => line.split(/[;；。]|(?<=\.)\s+(?=[A-Z])/)).map(clause => clause.trim()).filter(Boolean);
  const degreeEvidence = clauses.find(clause => /(?:pursuing|enrolled|working toward|must have|minimum|持有|在读|学历|及以上).{0,100}(?:bachelor|master|ph\.?d|本科|硕士|博士)|(?:bachelor|master|ph\.?d|本科|硕士|博士).{0,100}(?:degree|在读|及以上|学历)/i.test(clause) && !/preferred|优先|加分|not sufficient|not accepted|不满足|不接受|不符合/i.test(clause)) || '';
  const degreeText = /bachelor|master|ph\.?d|本科|硕士|博士/i.test(title) ? title : degreeEvidence;
  const degree = /bachelor|本科/i.test(degreeText) ? '本科' : /master|硕士/i.test(degreeText) ? '硕士' : /ph\.?d|博士/i.test(degreeText) ? '博士' : null;
  const graduationEvidence = clauses.find(clause => /(?:graduat(?:e|ing|ion)|毕业).{0,80}20\d{2}|20\d{2}.{0,45}(?:届|毕业)/i.test(clause) && !/\bstart|\bbegin|入职|实习时间/i.test(clause)) || '';
  let gradYears = graduationEvidence ? [...new Set(graduationEvidence.match(/20\d{2}/g) || [])].map(Number) : [];
  if (gradYears.length === 2 && /between|from|\bto\b|through|至|到|[-–—]/i.test(graduationEvidence) && gradYears[1] >= gradYears[0] && gradYears[1] - gradYears[0] <= 7) gradYears = Array.from({ length: gradYears[1] - gradYears[0] + 1 }, (_, index) => gradYears[0] + index);
  const bonus = lines.filter(line => /preferred|nice to have|bonus|优先|加分/i.test(line)).slice(0, 5);
  return { degree, degreeEvidence: degreeEvidence.slice(0, 800), gradYears, graduationEvidence: graduationEvidence.slice(0, 800), bonus };
}

export function extractSalary(description = '') {
  const lines = String(description).split('\n').map(line => line.trim()).filter(Boolean);
  const matches = [];
  const amount = '\\d[\\d,]*(?:\\.\\d+)?';
  const range = `${amount}\\s*(?:[kK万]\\s*)?(?:[-–—~～至到]|\\bto\\b)\\s*${amount}`;
  const chinese = new RegExp(`(?:月薪|年薪|日薪|时薪)\\s*[:：]?\\s*(${range}\\s*(?:[kK万](?:元)?|元))|(${range}\\s*(?:[kK万](?:元)?|元)\\s*(?:[/／]\\s*(?:天|日|月|年|小时)|(?:每|per)\\s*(?:天|日|月|年|小时)))`, 'i');
  const english = new RegExp(`(?:USD|CAD|GBP|EUR|CNY|RMB|US\\$|CA\\$|\\$|£|€)\\s*${amount}\\s*[kK]?\\s*(?:[-–—]|\\bto\\b)\\s*(?:(?:USD|CAD|GBP|EUR|CNY|RMB|US\\$|CA\\$|\\$|£|€)\\s*)?${amount}\\s*[kK]?\\s*(?:per\\s+(?:year|month|day|hour)|[/]\\s*(?:year|month|day|hour)|annually|hourly)`, 'i');
  let salarySection = '';
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line.length < 60 && /^(?:薪资|薪酬|工资|Salary|Base Pay|Compensation)(?:\s*(?:range|范围))?\s*[:：]?$/i.test(line)) { salarySection = line; continue; }
    const heading = salarySection || lines[index - 1] || '';
    const candidates = [...line.matchAll(new RegExp(chinese.source, 'gi')), ...line.matchAll(new RegExp(english.source, 'gi'))];
    const displays = [...new Set(candidates.map(match => match[0].trim()))];
    if (!displays.length) { salarySection = ''; continue; }
    if (line.length > 600) continue;
    if (/预算|经费|营收|销售额|成本|薪资系统|薪酬系统|薪酬相关|estimated|estimate|expected|参考|估算|预估|预计|第三方|market data|并非|不是|不代表|不保证|不属于|不等于|尚未|未披露|非官方|not|bonus|equity|股权|奖金|年终奖/i.test(`${heading}\n${line}`)) continue;
    const salaryContext = !!salarySection || /(?:月薪|年薪|日薪|时薪|薪资|薪酬|实习津贴|实习补贴|工资|salary|base pay|base compensation|pay range|compensation range)/i.test(line);
    if (!salaryContext) { if (matches.length) return null; continue; }
    if (displays.length > 1) return null;
    const display = displays[0];
    const numbers = display.match(/\d[\d,]*(?:\.\d+)?/g)?.map(value => Number(value.replaceAll(',', ''))) || [];
    if (numbers.length !== 2 || numbers[0] <= 0 || numbers[1] < numbers[0] || /万/.test(display) && /[kK]/.test(display)) continue;
    const period = /月薪|[/／]\s*月|每月|per\s+month|\/\s*month/i.test(display) ? 'month'
      : /年薪|[/／]\s*年|每年|per\s+year|\/\s*year|annually/i.test(display) ? 'year'
      : /日薪|[/／]\s*(?:天|日)|每天|per\s+day|\/\s*day/i.test(display) ? 'day'
      : /时薪|小时|per\s+hour|\/\s*hour|hourly/i.test(display) ? 'hour' : null;
    if (!period) continue;
    const currency = /USD|US\$/i.test(display) ? 'USD' : /CAD|CA\$/i.test(display) ? 'CAD'
      : /GBP|£/i.test(display) ? 'GBP' : /EUR|€/i.test(display) ? 'EUR'
      : /CNY|RMB|元/i.test(display) ? 'CNY' : null;
    matches.push({ display, evidence: `${heading.length < 60 && !/(?:薪资|薪酬|salary|base pay)/i.test(line) ? `${heading}\n` : ''}${line}`, currency, period, source: 'official-text' });
  }
  const unique = [...new Map(matches.map(match => [match.display, match])).values()];
  return unique.length === 1 ? unique[0] : null;
}

export function salaryForJob(job) {
  const salary = extractSalary(job.description);
  return salary ? { ...salary, sourceUrl: job.applyUrl } : null;
}

export function normalizeGreenhouse(raw, company, now = new Date().toISOString()) {
  if (!Number.isSafeInteger(raw.id) || typeof raw.title !== 'string' || typeof raw.content !== 'string') throw new Error('岗位字段结构变化，已停止本次同步');
  const description = plainText(raw.content);
  const classification = classify(raw.title, description);
  if (!classification) return null;
  const applyUrl = safeUrl(raw.absolute_url);
  const locations = [...new Set([
    ...(raw.offices || []).map(office => office.location || office.name).filter(Boolean),
    ...String(raw.location?.name || '').split(/;| • /).map(place => place.trim()).filter(Boolean)
  ])];
  return {
    id: `${company.id}:${raw.id}`, sourceJobId: String(raw.id), companyId: company.id,
    title: raw.title.trim(), description, locations, region: company.region,
    ...classification, ...extractQualifications(raw.title, description),
    deadline: null, applyUrl, sourceUrl: company.endpoint,
    sourceType: 'api', reviewStatus: 'rule-reviewed',
    status: 'open', firstSeenAt: now, lastSeenAt: now, lastVerifiedAt: now,
    sourceUpdatedAt: raw.updated_at || null, missingCount: 0,
    raw
  };
}

export function safeUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('请提供完整的 HTTPS 官方链接'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('仅接受不含凭证的 HTTPS 链接');
  return url.href;
}

export function validateManual(input, now = new Date().toISOString()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('岗位必须是 JSON 对象');
  const rawInput = input;
  input = { ...input };
  for (const key of ['title', 'description', 'degreeEvidence', 'graduationEvidence']) {
    if (input[key] != null && typeof input[key] !== 'string') throw new Error(`${key} 必须是文本`);
    if (typeof input[key] === 'string') input[key] = plainText(input[key]);
  }
  if (Array.isArray(input.locations)) input.locations = input.locations.map(place => typeof place === 'string' ? plainText(place) : place);
  const company = companyById.get(input.companyId);
  if (!company) throw new Error('请选择目录中的企业');
  if (typeof input.sourceJobId !== 'string' || !/^[\w.-]{1,100}$/.test(input.sourceJobId)) throw new Error('来源岗位 ID 仅允许字母、数字、下划线、点和横线');
  if (typeof input.title !== 'string' || input.title.trim().length < 2 || input.title.length > 250) throw new Error('岗位名称长度需为 2～250 字符');
  if (typeof input.description !== 'string' || input.description.trim().length < 20 || input.description.length > 60000) throw new Error('岗位原文长度需为 20～60000 字符');
  if (!categories.some(category => category.id === input.category)) throw new Error('请选择 AI 岗位方向');
  if (!['graduate', 'internship'].includes(input.type)) throw new Error('仅支持应届校招或学生实习');
  if (input.degree && (typeof input.degree !== 'string' || !Object.hasOwn(rank, input.degree))) throw new Error('学历值不合法');
  if (!['open', 'unverified', 'closed'].includes(input.status || 'unverified')) throw new Error('招聘状态不合法');
  if (input.deadline && (!/^\d{4}-\d{2}-\d{2}$/.test(input.deadline) || !Number.isFinite(Date.parse(input.deadline)) || new Date(input.deadline).toISOString().slice(0, 10) !== input.deadline)) throw new Error('截止时间必须是有效的 YYYY-MM-DD 日期');
  const gradYears = input.gradYears || [];
  if (!Array.isArray(gradYears) || gradYears.length > 8 || gradYears.some(year => !Number.isInteger(year) || year < 2020 || year > 2040)) throw new Error('毕业年份需为 2020～2040 的整数数组');
  if (gradYears.length && !input.graduationEvidence?.trim()) throw new Error('填写毕业年份时需提供官方资格原文');
  if (input.degree && !input.degreeEvidence?.trim()) throw new Error('填写学历时需提供官方学历原文');
  if (!Array.isArray(input.locations) || !input.locations.length || input.locations.length > 20 || input.locations.some(place => typeof place !== 'string' || !place.trim() || place.length > 120)) throw new Error('至少填写一个有效工作地点');
  const applyUrl = safeUrl(input.applyUrl);
  const sourceUrl = safeUrl(input.sourceUrl || input.applyUrl);
  return {
    id: `${company.id}:${input.sourceJobId}`, sourceJobId: input.sourceJobId, companyId: company.id,
    title: plainText(input.title), description: plainText(input.description),
    locations: input.locations.map(place => plainText(place)), region: company.region,
    category: input.category, type: input.type, degree: input.degree || null,
    degreeEvidence: plainText(input.degreeEvidence || ''), gradYears,
    graduationEvidence: plainText(input.graduationEvidence || ''),
    tags: Array.isArray(input.tags) ? input.tags.slice(0, 6).map(tag => plainText(tag).slice(0, 30)) : [],
    bonus: [], deadline: input.deadline || null, applyUrl, sourceUrl, sourceType: 'manual',
    classificationEvidence: '维护者根据官方岗位原文确认', reviewStatus: 'human-reviewed',
    status: input.status || 'unverified', firstSeenAt: now, lastSeenAt: now,
    lastVerifiedAt: now, sourceUpdatedAt: null, missingCount: 0,
    raw: { ...rawInput }
  };
}

export function effectiveStatus(job, now = Date.now()) {
  if (job.status === 'closed') return 'closed';
  if (job.deadline && Date.parse(`${job.deadline}T23:59:59+08:00`) < now) return 'closed';
  if (job.status === 'unverified' || job.missingCount > 0 || now - Date.parse(job.lastVerifiedAt) > 7 * day) return 'unverified';
  return 'open';
}

export function publicJob(job, now = Date.now(), detail = false) {
  const { raw, description, bonus, ...rest } = job;
  return { ...rest, salary: salaryForJob(job), status: effectiveStatus(job, now), ...(detail ? { description, bonus } : {}) };
}

export function filterJobs(jobs, params, now = Date.now()) {
  const value = key => params.get(key) || '';
  const query = value('q').trim().toLowerCase();
  const unknown = value('includeUnknown') !== 'false';
  const selectedIds = params.has('ids') ? new Set(value('ids').split(',').filter(Boolean)) : null;
  const filtered = jobs.filter(job => {
    if (selectedIds && !selectedIds.has(job.id)) return false;
    if (value('company') && job.companyId !== value('company')) return false;
    if (value('category') && job.category !== value('category')) return false;
    if (value('type') && job.type !== value('type')) return false;
    if (value('region') && job.region !== value('region')) return false;
    if (value('status') && effectiveStatus(job, now) !== value('status')) return false;
    if (value('city') && !job.locations.some(place => place.toLowerCase().includes(value('city').toLowerCase()))) return false;
    if (query && ![job.title, companyById.get(job.companyId)?.name, ...job.tags, job.description].join(' ').toLowerCase().includes(query)) return false;
    if (value('degree')) {
      if (!job.degree && !unknown) return false;
      if (job.degree && (rank[value('degree')] || 0) < rank[job.degree]) return false;
    }
    if (value('year')) {
      if (!job.gradYears.length && !unknown) return false;
      if (job.gradYears.length && !job.gradYears.includes(Number(value('year')))) return false;
    }
    return true;
  });
  const sort = value('sort');
  return filtered.sort((a, b) => sort === 'deadline'
    ? (a.deadline || '9999').localeCompare(b.deadline || '9999') || b.lastVerifiedAt.localeCompare(a.lastVerifiedAt)
    : (sort === 'new' ? b.firstSeenAt.localeCompare(a.firstSeenAt) : b.lastVerifiedAt.localeCompare(a.lastVerifiedAt)) || a.id.localeCompare(b.id));
}

export function toCsv(jobs) {
  const cell = value => {
    let text = String(value ?? '');
    if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const rows = [['公司', '岗位', '方向', '招聘类型', '地点', '学历要求', '毕业年份', '截止日期', '官方披露薪资', '薪资证据', '状态', '官方链接', '最近核验']];
  for (const job of jobs) rows.push([
    companyById.get(job.companyId)?.name, job.title, categories.find(category => category.id === job.category)?.name,
    job.type === 'internship' ? '学生实习' : '应届校招', job.locations.join(' / '), job.degree || '未说明',
    job.gradYears.join(' / ') || '未说明', job.deadline || '未说明', salaryForJob(job)?.display || '官方未披露', salaryForJob(job)?.evidence || '',
    { open: '官网在列', unverified: '待核实', closed: '已截止' }[effectiveStatus(job)], job.applyUrl, job.lastVerifiedAt
  ]);
  return '\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n');
}
