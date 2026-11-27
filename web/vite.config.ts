import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// 开发时前端跑在 5173，接口转发到 uvicorn（8000）。
// 构建产物输出到 web/dist，由 FastAPI 的 StaticFiles 托管。
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    sourcemap: true,
    // 依赖体积大且很少变，单独成块便于浏览器缓存（约 265 kB gzip）
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: { vendor: ["react", "react-dom", "antd"] },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
        // 材料解析 / 访谈走 SSE，必须关掉缓冲式压缩并保持长连接
        configure: (proxy) => {
          proxy.on("proxyReq", (proxyReq) => proxyReq.setHeader("accept-encoding", "identity"));
        },
      },
    },
  },
});
