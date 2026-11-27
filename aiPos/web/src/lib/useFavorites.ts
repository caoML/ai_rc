import { useCallback, useState } from "react";

const KEY = "aipos:favorites";
const MAX = 300;

function read(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(value) ? value.filter((id) => typeof id === "string").slice(0, MAX) : [];
  } catch {
    return [];
  }
}

/** 收藏只存在当前浏览器，上限 300 条 */
export function useFavorites(onWarn: (message: string) => void) {
  const [favorites, setFavorites] = useState<Set<string>>(() => new Set(read()));

  const toggle = useCallback(
    (id: string) => {
      setFavorites((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else if (next.size >= MAX) {
          onWarn("最多收藏 300 个岗位，请先移除部分收藏。");
          return prev;
        } else next.add(id);
        try {
          localStorage.setItem(KEY, JSON.stringify([...next]));
        } catch {
          onWarn("浏览器禁止本地存储，收藏仅在本次打开期间有效。");
        }
        return next;
      });
    },
    [onWarn],
  );

  return { favorites, toggle };
}
