import { App as AntApp, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles/global.css";

// server.js 的 CSP 是 style-src 'self' 'nonce-xxx'，antd 运行时注入的 <style>
// 必须带上同一个 nonce 才不会被拦截。nonce 由服务端写进 meta 标签。
const nonce = document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.content ?? "";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConfigProvider
      locale={zhCN}
      csp={{ nonce }}
      theme={{
        token: {
          colorPrimary: "#1f6f4a",
          colorText: "#172e2a",
          colorBgLayout: "#f5f6fa",
          borderRadius: 8,
          fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif',
        },
      }}
    >
      <AntApp>
        <App />
      </AntApp>
    </ConfigProvider>
  </StrictMode>,
);
