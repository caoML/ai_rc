import type { ThemeConfig } from "antd";

/** 把旧页面的设计 token 映射到 antd 主题，保持视觉连续 */
export const theme: ThemeConfig = {
  token: {
    colorPrimary: "#3b5bdb",
    colorSuccess: "#2b8a3e",
    colorWarning: "#e8590c",
    colorError: "#c92a2a",
    colorText: "#1f2433",
    colorTextSecondary: "#6b7280",
    colorBorderSecondary: "#e6e8ef",
    colorBgLayout: "#f5f6fa",
    borderRadius: 8,
    fontSize: 14,
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif',
  },
  components: {
    Card: { borderRadiusLG: 12, paddingLG: 28 },
    Steps: { fontSizeLG: 14 },
  },
};
