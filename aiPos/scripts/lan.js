import http from 'node:http';
import { fileURLToPath } from 'node:url';

export function createLanProxy({ upstreamPort = 3180 } = {}) {
  const server = http.createServer({ maxHeaderSize: 65536 }, (request, response) => {
    const upstream = http.request({
      hostname: '127.0.0.1', port: upstreamPort, method: request.method,
      path: request.url, headers: request.headers
    }, result => {
      response.writeHead(result.statusCode, result.headers);
      result.pipe(response);
      result.on('error', () => response.destroy());
    });
    upstream.setTimeout(110000, () => upstream.destroy(new Error('上游响应超时')));
    upstream.on('error', () => {
      if (response.destroyed) return;
      if (response.headersSent) return response.destroy();
      response.writeHead(502, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      response.end(JSON.stringify({ error: '本机服务不可用，请先启动 AI POS 的 3180 端口服务' }));
    });
    request.on('error', () => upstream.destroy());
    response.on('close', () => { if (!response.writableFinished) upstream.destroy(); });
    request.pipe(upstream);
  });
  server.requestTimeout = 110000;
  server.headersTimeout = 10000;
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const host = process.env.LAN_HOST || '10.43.26.103';
  const port = Number(process.env.LAN_PORT || 80);
  const server = createLanProxy();
  server.on('error', error => {
    console.error(error.code === 'EACCES' ? '80 端口需要管理员授权，请使用 sudo 启动此入口。' : `局域网入口启动失败：${error.message}`);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    if (process.getuid?.() === 0) {
      const uid = Number(process.env.SUDO_UID);
      const gid = Number(process.env.SUDO_GID);
      try {
        if (!Number.isInteger(uid) || uid <= 0 || !Number.isInteger(gid) || gid < 0) throw new Error('请由普通用户通过 sudo 启动');
        process.setgroups([]);
        process.setgid(gid);
        process.setuid(uid);
      } catch (error) {
        console.error(`无法降低运行权限：${error.message}`);
        server.close();
        process.exitCode = 1;
        return;
      }
    }
    console.log(`AI POS 局域网入口：http://${host}${port === 80 ? '' : `:${port}`}/`);
    console.log('转发至 http://127.0.0.1:3180，请保持原有服务运行。');
    console.log('仅供可信局域网使用；HTTP 不加密，请勿共享维护密钥。');
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
}
