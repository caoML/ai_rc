import type { JobStatus } from "../api/types";

/** 时间统一按北京时间展示，和后端 effectiveStatus 的口径一致 */
export function formatTime(value?: string | null, short = false): string {
  if (!value) return "尚未同步";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "待核实";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    ...(short ? {} : { hour: "2-digit", minute: "2-digit" }),
    timeZone: "Asia/Shanghai",
  }).format(date);
}

export const STATUS_LABEL: Record<JobStatus, string> = {
  open: "官网在列",
  unverified: "待核实",
  closed: "已截止",
};

export function statusLabel(status: string): string {
  return STATUS_LABEL[status as JobStatus] ?? "待核实";
}

/** 状态对应 antd 的语义色 */
export function statusColor(status: string): string {
  return { open: "green", unverified: "gold", closed: "default" }[status] ?? "default";
}

export function companyInitials(name: string): string {
  const special: Record<string, string> = { Databricks: "Db", Stripe: "S", Figma: "F" };
  return special[name] ?? name.slice(0, 2);
}
