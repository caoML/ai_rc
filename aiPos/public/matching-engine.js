export const policyVersion = 'rules-v1';
const degreeRank = { 专科: 1, 本科: 2, 硕士: 3, 博士: 4 };
const dictionary = [
  ['Python', /\bpython\b/i], ['SQL', /\bsql\b/i], ['Java', /\bjava\b/i],
  ['JavaScript', /\bjavascript\b|\btypescript\b/i], ['C++', /c\+\+/i],
  ['PyTorch', /\bpytorch\b/i], ['TensorFlow', /\btensorflow\b/i],
  ['机器学习', /机器学习|machine learning/i], ['深度学习', /深度学习|deep learning/i],
  ['NLP', /自然语言|\bnlp\b/i], ['计算机视觉', /计算机视觉|computer vision/i],
  ['大模型', /大模型|\bllm\b/i], ['Agent', /智能体|\bagents?\b/i], ['RAG', /\brag\b|检索增强生成|retrieval[ -]augmented generation/i],
  ['推荐系统', /推荐系统|recommendation system/i], ['数据分析', /数据分析|data analysis/i],
  ['模型训练', /模型训练|训练模型|model training/i], ['推理优化', /推理优化|inference optim/i],
  ['Linux', /\blinux\b/i], ['CUDA', /\bcuda\b/i], ['分布式', /分布式|distributed/i],
  ['用户研究', /用户研究|用户访谈|user research/i], ['产品设计', /产品设计|需求分析/i],
  ['内容运营', /内容运营|公众号|新媒体/i], ['活动策划', /活动策划/i],
  ['Excel', /\bexcel\b/i], ['Figma', /\bfigma\b/i]
];
const bonusPattern = /优先|加分|preferred|nice to have|bonus/i;
export const negativePattern = /不会|不熟悉|不具备|没有.{0,12}(?:经验|经历)|从未|未曾|未掌握|未使用|没用过|尚未|未学|待学|计划学|希望学|想学|不了解|无经验|not familiar|no experience|never used|have not|haven't|do not know|don't know/i;
const linesOf = text => String(text || '').split(/[\n。；;!?！？]/).map(line => line.trim()).filter(Boolean);

export function matchesExcludedSkill(text, excluded) {
  return excluded.some(name => {
    const known = dictionary.find(([canonical]) => canonical.toLowerCase() === name.toLowerCase());
    return known ? known[1].test(text) : text.toLowerCase().includes(name.toLowerCase());
  });
}

export function requirementLines(text) {
  let bonusSection = false;
  let internshipSection = false;
  return linesOf(text).map(line => {
    if (/^(?:[\d一二三四五六七八九、.\s]+)?(?:加分项|优先条件|加分条件|bonus|nice to have|preferred qualifications)\s*[:：]?$/i.test(line)) bonusSection = true;
    else if (/^(?:岗位职责|任职要求|岗位要求|资格要求|实习要求|工作内容|requirements|responsibilities|qualifications)\s*[:：]?$/i.test(line)) bonusSection = false;
    if (/^(?:实习要求|实习安排|internship requirements)\s*[:：]?$/i.test(line)) internshipSection = true;
    else if (/^(?:岗位职责|工作内容|responsibilities)\s*[:：]?$/i.test(line)) internshipSection = false;
    return { text: line, bonus: bonusSection || bonusPattern.test(line), internship: internshipSection || /实习|intern/i.test(line) };
  });
}

export function extractSkills(experiences) {
  const lines = linesOf(experiences);
  return dictionary.flatMap(([name, pattern]) => {
    const evidence = lines.find(line => pattern.test(line) && !negativePattern.test(line));
    return evidence ? [{ name, evidence: evidence.slice(0, 240) }] : [];
  });
}

export function validateProfile(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('请填写经历与求职条件');
  const experiences = String(input.experiences || '').trim();
  if (experiences.length < 20 || experiences.length > 10000) throw new Error('经历请填写 20～10000 字，尽量说明你做过什么');
  const degree = String(input.degree || '');
  const year = input.year === undefined || input.year === null || input.year === '' ? null : Number(input.year);
  const months = input.months === undefined || input.months === null || input.months === '' ? null : Number(input.months);
  if (degree && !degreeRank[degree]) throw new Error('学历选项无效');
  if (year !== null && (!Number.isInteger(year) || year < 2020 || year > 2040)) throw new Error('请填写有效毕业年份');
  if (months !== null && (!Number.isInteger(months) || months < 1 || months > 24)) throw new Error('实习时长为 1～24 个月');
  const category = String(input.category || '');
  const type = String(input.type || '');
  if (category && !['research', 'application', 'infrastructure'].includes(category)) throw new Error('方向选项无效');
  if (type && !['graduate', 'internship'].includes(type)) throw new Error('招聘类型无效');
  const skills = extractSkills(experiences);
  const excluded = Array.isArray(input.excludedSkills) ? input.excludedSkills : [];
  return { experiences, degree, year, months, category, type, city: String(input.city || '').trim().slice(0, 50), skills: skills.filter(skill => !excluded.includes(skill.name)) };
}

export function jobFeatures(job) {
  const description = String(job.description || '');
  const lines = requirementLines(description);
  const skills = dictionary.flatMap(([name, pattern]) => {
    const core = lines.find(line => pattern.test(line.text) && !line.bonus && !negativePattern.test(line.text));
    const bonus = lines.find(line => pattern.test(line.text) && line.bonus && !negativePattern.test(line.text));
    return core || bonus ? [{ name, evidence: (core || bonus).text.slice(0, 240), bonus: !core }] : [];
  });
  const durationPattern = /(?:至少|不少于|minimum|at least)\s*(\d{1,2})\s*(?:个?月|months?)/i;
  const durations = lines.filter(line => line.internship && !line.bonus && durationPattern.test(line.text));
  const months = durations.length ? Math.max(...durations.map(line => Number(line.text.match(durationPattern)[1]))) : null;
  return { skills, months, durationEvidence: durations.map(line => line.text).join('；'), hasDescription: description.trim().length >= 20 };
}

export function evaluateEligibility(profile, job, features = jobFeatures(job)) {
  const checks = [];
  const add = (label, state, evidence = '') => checks.push({ label, state, evidence });
  if (job.status === 'closed') add('岗位已截止', 'unmet');
  else if (job.status !== 'open') add('官网投递状态需要确认', 'unknown');
  if (profile.type && profile.type !== job.type) add('招聘类型与目标不符', 'unmet');
  const degreeEvidence = job.degreeEvidence || '';
  const evidenceDegrees = [['专科', /专科|associate/i], ['本科', /本科|bachelor/i], ['硕士', /硕士|master/i], ['博士', /博士|ph\.?d|doctor/i]].filter(([, pattern]) => pattern.test(degreeEvidence)).map(([name]) => degreeRank[name]);
  const degreeReliable = degreeRank[job.degree] && evidenceDegrees.length && Math.min(...evidenceDegrees) === degreeRank[job.degree] && !bonusPattern.test(degreeEvidence) && !negativePattern.test(degreeEvidence);
  if (degreeReliable) add(`最低学历：${job.degree}`, !profile.degree ? 'unknown' : degreeRank[profile.degree] >= degreeRank[job.degree] ? 'met' : 'unmet', degreeEvidence);
  else add('学历资格需确认', 'unknown');
  const years = Array.isArray(job.gradYears) ? job.gradYears : [];
  if (years.length && job.graduationEvidence?.trim() && !bonusPattern.test(job.graduationEvidence)) add(`毕业年份：${years.join(' / ')}`, !profile.year ? 'unknown' : years.includes(profile.year) ? 'met' : 'unmet', job.graduationEvidence);
  else add('毕业资格需确认', 'unknown');
  if (job.type === 'internship') {
    if (features.months) add(`至少实习 ${features.months} 个月`, !profile.months ? 'unknown' : profile.months >= features.months ? 'met' : 'unmet', features.durationEvidence);
    else add('实习时长与到岗安排需确认', 'unknown');
  }
  if (!features.hasDescription) add('岗位详情不完整', 'unknown');
  return { state: checks.some(check => check.state === 'unmet') ? 'unmet' : checks.some(check => check.state === 'unknown') ? 'unknown' : 'met', checks };
}

export function matchEvidence(profile, features) {
  const matched = features.skills.flatMap(requirement => {
    const skill = profile.skills.find(item => item.name === requirement.name);
    return skill ? [{ name: skill.name, studentEvidence: skill.evidence, jobEvidence: requirement.evidence, bonus: requirement.bonus }] : [];
  });
  return { matched, gaps: features.skills.filter(requirement => !requirement.bonus && !matched.some(item => item.name === requirement.name)).map(item => ({ name: item.name, jobEvidence: item.evidence })) };
}

export function scoreMatch(profile, job, features, match) {
  const core = features.skills.filter(skill => !skill.bonus);
  const matchedCore = match.matched.filter(skill => !skill.bonus);
  if (!features.hasDescription || !core.length || !profile.skills.length || !matchedCore.length) return null;
  const dimensions = [{ label: '经历关键词覆盖', weight: 60, value: matchedCore.length / core.length }];
  if (profile.category) dimensions.push({ label: '目标方向', weight: 25, value: profile.category === job.category ? 1 : 0 });
  if (profile.city) dimensions.push({ label: '城市偏好', weight: 15, value: (job.locations || []).some(city => city.toLowerCase().includes(profile.city.toLowerCase())) ? 1 : 0 });
  const weight = dimensions.reduce((sum, item) => sum + item.weight, 0);
  return { value: Math.round(dimensions.reduce((sum, item) => sum + item.value * item.weight, 0) / weight * 100), dimensions: dimensions.map(item => ({ label: item.label, value: Math.round(item.value * 100) })) };
}

export function recommend(input, jobs) {
  const profile = validateProfile(input);
  const results = jobs.filter(job => job.status !== 'closed').map(job => {
    const features = jobFeatures(job);
    const eligibility = evaluateEligibility(profile, job, features);
    const match = matchEvidence(profile, features);
    const score = scoreMatch(profile, job, features, match);
    const group = eligibility.state === 'unmet' ? 'excluded' : !score || !match.matched.some(item => !item.bonus) ? 'explore' : eligibility.state === 'unknown' ? 'confirm' : 'priority';
    return { job, eligibility, ...match, score, group };
  });
  const order = { priority: 0, confirm: 1, explore: 2, excluded: 3 };
  results.sort((a, b) => order[a.group] - order[b.group] || (b.score?.value || 0) - (a.score?.value || 0) || a.job.id.localeCompare(b.job.id));
  const counts = Object.fromEntries(Object.keys(order).map(group => [group, results.filter(item => item.group === group).length]));
  return { policyVersion, profile, counts, scanned: results.length, results: results.filter(item => item.group !== 'excluded').slice(0, 30) };
}
