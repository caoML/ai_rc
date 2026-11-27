import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';

export function emptyStore() {
  return { version: 1, jobs: [], sources: {}, lastSyncAt: null };
}

export async function createStore(path) {
  await mkdir(dirname(path), { recursive: true });
  let state;
  try {
    state = JSON.parse(await readFile(path, 'utf8'));
    if (state.version !== 1 || !Array.isArray(state.jobs) || !state.sources || typeof state.sources !== 'object') throw new Error('数据文件结构无效');
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`无法读取岗位数据库，请保留原文件后检查：${error.message}`);
    state = emptyStore();
  }
  let queue = Promise.resolve();
  return {
    get: () => structuredClone(state),
    update(mutator) {
      const task = queue.then(async () => {
        const next = structuredClone(state);
        await mutator(next);
        await writeFile(`${path}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600 });
        await rename(`${path}.tmp`, path);
        state = next;
        return structuredClone(state);
      });
      queue = task.catch(() => {});
      return task;
    }
  };
}
