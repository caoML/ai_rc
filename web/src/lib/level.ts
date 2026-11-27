import type { FrameworkType, Meta } from "../api/types";

/** 证据强度：0 自称 / 1 材料 / 2 经历 / 3 验证 */
export const EVIDENCE_NAMES = ["自称", "材料", "经历", "验证"] as const;

export function levelName(meta: Meta, type: FrameworkType, level?: number | null): string {
  const f = meta.frameworks[type] ?? meta.frameworks.tech;
  if (!level) return "未定级";
  return `L${level} ${f[level - 1]?.name ?? ""}`.trim();
}
