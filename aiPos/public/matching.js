import { extractSkills, recommend } from './matching-engine.js';

export function initMatching({ api, escape, jobCard }) {
  const form = document.querySelector('#matching-form');
  const results = document.querySelector('#matching-results');
  const message = document.querySelector('#matching-message');
  const submit = document.querySelector('#matching-submit');
  const summary = document.querySelector('#matching-summary');
  const skillsElement = document.querySelector('#matching-skills');
  const mode = document.querySelector('#matching-mode');
  const consent = document.querySelector('#matching-consent');
  const setMode = () => {
    const remote = mode.value === 'model';
    document.querySelector('#matching-consent-panel').hidden = !remote;
    document.querySelector('#matching-privacy').textContent = remote ? '远程模型 · 明确同意后发送' : '本地模式 · 经历不上传';
    consent.required = remote;
  };
  api('/api/matching/model/status').then(status => {
    const option = mode.querySelector('[value="model"]');
    option.disabled = !status.available;
    option.textContent = status.available ? `模型辅助 · ${status.model}` : '模型辅助 · 未配置';
  }).catch(() => { mode.querySelector('[value="model"]').textContent = '模型辅助 · 暂不可用'; });
  const excluded = new Set();
  let generation = 0;
  let controller;
  const labels = { priority: '优先了解', confirm: '相关 · 待确认资格', explore: '探索候选 · 证据不足' };
  const renderSkills = () => {
    const skills = extractSkills(form.elements.experiences.value);
    skillsElement.innerHTML = skills.map(skill => `<label class="matching-skill" title="${escape(skill.evidence)}"><input type="checkbox" value="${escape(skill.name)}"${excluded.has(skill.name) ? '' : ' checked'}>${escape(skill.name)}</label>`).join('');
    document.querySelector('#matching-skills-hint').textContent = skills.length ? '仅识别明确提到的关键词，不代表已验证熟练程度。' : '暂未识别可对照的关键词，可补充工具、方法和实际任务。';
  };
  const clearResults = () => {
    generation++;
    controller?.abort();
    submit.disabled = false;
    results.setAttribute('aria-busy', 'false');
    summary.textContent = '经历或偏好变更后，请重新生成';
    message.textContent = '';
    results.innerHTML = '<div class="matching-empty"><span>等待生成新的推荐</span><p>本站不保存经历和结果。远程模型模式需要明确同意后才发送。</p></div>';
  };
  mode.addEventListener('change', () => { consent.checked = false; setMode(); clearResults(); });
  form.addEventListener('input', event => {
    if (skillsElement.contains(event.target)) return;
    if (event.target !== consent) consent.checked = false;
    clearResults(); renderSkills();
  });
  skillsElement.addEventListener('change', event => {
    if (!event.target.matches('input')) return;
    if (event.target.checked) excluded.delete(event.target.value);
    else excluded.add(event.target.value);
    consent.checked = false;
    clearResults();
  });
  document.querySelector('#matching-example').addEventListener('click', () => {
    if (form.elements.experiences.value.trim()) {
      message.textContent = '已保留你的经历。请先清空再填入虚构示例。';
      return;
    }
    excluded.clear();
    const example = { experiences: '虚构示例：我在课程项目中使用 Python 和 SQL 分析用户数据，使用 PyTorch 完成图像分类模型训练，学习了机器学习与计算机视觉。另一个项目使用大模型和 RAG 开发问答应用，并实现 Agent 工具调用。', degree: '本科', year: '2028', months: '3', category: 'application', type: 'internship', city: '北京' };
    for (const [key, value] of Object.entries(example)) form.elements[key].value = value;
    consent.checked = false;
    clearResults();
    renderSkills();
    message.textContent = '已填入虚构经历，仅用于试用；岗位仍来自真实数据库。';
  });
  document.querySelector('#matching-clear').addEventListener('click', () => {
    form.reset();
    setMode();
    excluded.clear();
    clearResults();
    renderSkills();
    form.elements.experiences.focus();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const current = ++generation;
    controller?.abort();
    controller = new AbortController();
    const input = { ...Object.fromEntries(new FormData(form)), excludedSkills: [...excluded] };
    const remote = mode.value === 'model';
    if (remote && !consent.checked) { message.textContent = '请先检查输入并同意本次远程分析。'; return; }
    submit.disabled = true;
    results.setAttribute('aria-busy', 'true');
    message.textContent = remote ? '已授权远程分析，正在提取经历并精排候选，最多等待90秒…' : '读取公开岗位；经历不会发送到服务器…';
    results.innerHTML = '<div class="matching-empty"><div class="loading-spinner"></div><p>对照完整岗位库中的公开要求…</p></div>';
    try {
      let result;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(remote ? 100000 : 30000)]);
      if (remote) {
        const status = await api('/api/matching/model/status', { signal });
        if (current !== generation) return;
        result = await api('/api/matching/model', { method: 'POST', headers: { 'content-type': 'application/json', 'x-model-access': status.accessToken }, body: JSON.stringify({ ...input, consent: true }), signal });
      } else {
        const catalog = await api('/api/matching/catalog', { signal });
        result = recommend(input, catalog.jobs);
      }
      if (current !== generation) return;
      summary.textContent = `扫描 ${result.scanned} 个岗位${remote ? ` · ${result.model}精排 ${result.shortlisted} 条` : ''} · 展示 ${result.results.length} 条`;
      const counts = result.counts;
      const stats = `<div class="matching-stats"><span>优先了解 <strong>${counts.priority}</strong></span><span>待确认 <strong>${counts.confirm}</strong></span><span>证据不足 <strong>${counts.explore}</strong></span><span>明确冲突已排除 <strong>${counts.excluded}</strong></span></div>`;
      const analysis = remote && result.profile.experiences?.length ? `<details class="matching-profile-analysis"><summary>模型识别的 ${result.profile.experiences.length} 项经历 · 请检查是否准确</summary><ul>${result.profile.experiences.map(item => `<li><strong>${escape(item.task)}</strong><p>${escape(item.evidence)}</p></li>`).join('')}</ul><p>可修改经历文本后重新分析；这些判断未经过人工验证。</p></details>` : '';
      results.innerHTML = analysis + stats + (result.results.length ? result.results.map(item => {
        const reasons = item.matched.map(match => `<li><strong>${escape(match.name)}${match.fit === 'transferable' ? ' · 可迁移经历' : ''}${match.bonus ? ' · 加分项' : ''}</strong><span>你的经历：${escape(match.studentEvidence)}</span><span>岗位原文：${escape(match.jobEvidence)}</span></li>`).join('');
        const pending = item.eligibility.checks.filter(check => check.state === 'unknown').map(check => check.label);
        const gaps = item.gaps.slice(0, 5).map(gap => gap.name);
        const score = item.score ? `<strong>${item.score.value}<small>/100</small></strong><span>${remote ? '模型辅助参考分' : '规则参考分'}</span>` : '<strong>—</strong><span>暂不评分</span>';
        return `<article class="matching-result"><div class="matching-result-label"><span>${escape(labels[item.group])}</span><div class="matching-score">${score}</div></div>${jobCard(item.job)}<div class="matching-explanation">${reasons ? `<details><summary>查看 ${item.matched.length} 个${remote ? '任务／能力' : '关键词'}对应及证据</summary><ul>${reasons}</ul><p>关键词重合不等于掌握了岗位要求的深度。</p></details>` : '<p>尚无足够的核心关键词对应，不作为高匹配推荐。</p>'}${gaps.length ? `<p><strong>经历尚未体现：</strong>${escape(gaps.join('、'))}。可补充相关经历，不代表你不会。</p>` : ''}${pending.length ? `<p class="matching-pending"><strong>需要确认：</strong>${escape(pending.join('；'))}</p>` : ''}${item.score ? `<div class="matching-dimensions">${item.score.dimensions.map(dimension => `<span>${escape(dimension.label)} ${dimension.value}%</span>`).join('')}</div>` : ''}</div></article>`;
      }).join('') : '<div class="matching-empty"><span>暂时没有符合基本条件的候选</span><p>可调整招聘类型，或核对已填写的资格。不要为获得推荐修改真实学历和毕业年份。</p></div>');
      message.textContent = remote ? result.warning : result.profile.skills.length ? '推荐已生成。专业限制、工作许可及到岗天数未自动判断，请查看岗位详情。' : '当前未识别到可用于评分的经历关键词。现有岗位偏 AI 技术，其他方向暂不能充分覆盖。';
    } catch (error) {
      if (current !== generation) return;
      message.textContent = `未能生成：${error.message}`;
      summary.textContent = '生成未完成';
      results.innerHTML = '<div class="matching-empty"><span>暂时未能生成推荐</span><p>你的输入仍在当前页面，可以重新尝试。</p></div>';
    } finally {
      if (current === generation) { submit.disabled = false; results.setAttribute('aria-busy', 'false'); if (remote) consent.checked = false; }
    }
  });
}
