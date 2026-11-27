import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';

export async function loadModelConfig(filePath) {
  let file = {};
  try { file = parseEnv(await readFile(filePath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error('无法读取模型配置文件'); }
  const value = name => process.env[name] ?? file[name];
  return {
    baseUrl: value('LLM_BASE_URL') || '', apiKey: value('LLM_API_KEY') || '', model: value('LLM_MODEL') || '',
    timeoutMs: Math.min(180000, Math.max(5000, (Number(value('LLM_TIMEOUT')) || 180) * 1000)),
    disableThinking: ['1', 'true'].includes(value('LLM_DISABLE_THINKING'))
  };
}

export function createModelProvider(config, { fetcher = fetch } = {}) {
  if (!config.apiKey || !config.baseUrl || !config.model) return null;
  const base = new URL(config.baseUrl.endsWith('/') ? config.baseUrl : `${config.baseUrl}/`);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) throw new Error('模型地址必须是无凭据、无查询参数的 HTTPS 地址');
  const endpoint = new URL('chat/completions', base);
  return {
    name: config.model,
    async complete(system, data, { signal } = {}) {
      const mandatoryThinking = /^glm-5\.3(?:-|$)/i.test(config.model);
      const body = {
        model: config.model, stream: true, temperature: 0.1, max_tokens: data.jobs ? 16000 : 8000,
        response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(data) }],
        ...(mandatoryThinking ? { reasoning_effort: 'low' } : config.disableThinking ? { thinking: { type: 'disabled' } } : {})
      };
      let response;
      try {
        response = await fetcher(endpoint, {
          method: 'POST', headers: { authorization: `Bearer ${config.apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify(body), redirect: 'error',
          signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(config.timeoutMs || 180000)])
        });
      } catch { throw new Error('模型连接失败或分析超时，请稍后重试或使用本地规则模式'); }
      if (!response.ok) throw new Error(`模型服务暂不可用（HTTP ${response.status}），请检查服务配置或额度`);
      let content = '';
      let finishReason;
      try {
        if (response.headers.get('content-type')?.includes('text/event-stream')) {
          const decoder = new TextDecoder();
          let buffer = '';
          let totalBytes = 0;
          const consume = line => {
            if (!line.startsWith('data:')) return;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') return;
            const event = JSON.parse(payload);
            if (event.error) throw new Error();
            const choice = event.choices?.[0];
            if (typeof choice?.delta?.content === 'string') content += choice.delta.content;
            if (choice?.finish_reason) finishReason = choice.finish_reason;
            if (content.length > 100000) throw new Error();
          };
          for await (const chunk of response.body) {
            totalBytes += chunk.byteLength;
            if (totalBytes > 2 * 1024 * 1024) throw new Error();
            buffer += decoder.decode(chunk, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop();
            for (const line of lines) consume(line.trimEnd());
          }
          buffer += decoder.decode();
          if (buffer.trim()) consume(buffer.trimEnd());
        } else {
          const result = await response.json();
          const choice = result.choices?.[0];
          content = choice?.message?.content;
          finishReason = choice?.finish_reason;
        }
      } catch { throw new Error('模型返回了无效响应或分析中断'); }
      if (finishReason === 'length') throw new Error('模型分析内容超出限制，请缩短经历后重试');
      if (finishReason !== 'stop') throw new Error('模型响应未正常结束，未采用部分结果');
      if (typeof content !== 'string' || content.length > 100000) throw new Error('模型没有返回有效分析结果');
      try {
        const parsed = JSON.parse(content.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, ''));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
        return parsed;
      } catch { throw new Error('模型分析格式无效，未使用未经校验的结果'); }
    }
  };
}
