const token = process.env.ADMIN_TOKEN;
if (!token) {
  console.error('请先启动服务，并设置 ADMIN_TOKEN 为启动时显示的维护密钥。');
  process.exitCode = 1;
} else {
  const base = `http://127.0.0.1:${process.env.PORT || '3180'}`;
  const deadline = Date.now() + 60 * 60 * 1000;
  try {
    const companyIds = process.env.COMPANY_IDS?.split(',').map(id => id.trim()).filter(Boolean);
    const response = await fetch(`${base}/api/sync`, {
      method: 'POST', headers: { 'x-admin-token': token, 'content-type': 'application/json' },
      body: JSON.stringify(companyIds ? { companyIds } : {}), signal: AbortSignal.timeout(15000)
    });
    const task = await response.json();
    if (!response.ok) throw new Error(task.error || `HTTP ${response.status}`);
    console.log(`全量任务已启动：${task.runId}。可以关闭页面，任务在服务中继续。`);
    let lastProgress = '';
    while (Date.now() < deadline) {
      const statusResponse = await fetch(`${base}/api/meta`, { signal: AbortSignal.timeout(15000) });
      if (!statusResponse.ok) throw new Error(`查询状态 HTTP ${statusResponse.status}`);
      const meta = await statusResponse.json();
      const sync = meta.sync.runId === task.runId ? meta.sync : meta.lastSyncRun?.runId === task.runId ? { ...meta.lastSyncRun, running: false } : null;
      if (!sync) throw new Error('服务重启或任务已被替换，请检查数据维护页');
      if (!sync.running) {
        if (sync.error) throw new Error(sync.error);
        console.log(JSON.stringify(sync.results, null, 2));
        if (sync.results.some(source => !source.success || source.complete === false)) process.exitCode = 1;
        break;
      }
      const progress = `${sync.currentCompany || '准备'} · ${sync.detail?.project || ''} · ${sync.detail?.page ? `第 ${sync.detail.page}/${sync.detail.pages} 页` : sync.detail?.stage === 'details' ? '获取详情' : ''} · 已读取 ${sync.detail?.fetched || 0} 条`;
      if (progress !== lastProgress) { console.log(progress); lastProgress = progress; }
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
    if (Date.now() >= deadline) throw new Error('已等待一小时；任务未取消，请到数据维护页查看进度');
  } catch (error) {
    console.error(`同步检查失败：${error.message}`);
    process.exitCode = 1;
  }
}
