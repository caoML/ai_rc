import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";

// 开发时前端跑在 5174，接口转发到 aiPos 服务（3180）。
// 构建产物输出到 aiPos/web/dist，由 server.js 托管。
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // 匹配引擎是纯函数、无 DOM 依赖，新旧两套页面共用同一份实现，
      // 避免规则改动时出现两套行为不一致
      "@engine": fileURLToPath(new URL("../public/matching-engine.js", import.meta.url)),
    },
  },
  build: {
    outDir: "dist",
    sourcemap: true,
    // antd + dayjs 体积大但很少变，单独成块便于浏览器缓存（约 330 kB gzip）
    chunkSizeWarningLimit: 1100,
    rollupOptions: {
      output: { manualChunks: { vendor: ["react", "react-dom", "antd", "@ant-design/icons"] } },
    },
  },
  server: {
    port: 5174,
    fs: { allow: [".."] },
    proxy: {
      "/api": { target: "http://127.0.0.1:3180", changeOrigin: true },
    },
  },
});
