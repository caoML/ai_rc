import json
import logging
import re
import time

from openai import OpenAI

from . import config

logger = logging.getLogger("llm")
_client: OpenAI | None = None
# 关闭思考的参数不被当前服务支持时置为 False，后续调用不再尝试
_thinking_param_ok = True

NO_THINKING = {"chat_template_kwargs": {"enable_thinking": False}}


class LLMError(RuntimeError):
    pass


def _get_client() -> OpenAI:
    global _client
    if _client is None:
        if not config.LLM_API_KEY:
            raise LLMError("未配置 LLM_API_KEY，请在 .env 中填写")
        _client = OpenAI(base_url=config.LLM_BASE_URL, api_key=config.LLM_API_KEY, timeout=config.LLM_TIMEOUT)
    return _client


def chat_json(system: str, user: str, temperature: float = 0.3, label: str = "llm") -> dict:
    """调用 LLM 并返回 JSON 对象。system 提示词中必须包含 "JSON" 字样。"""
    global _thinking_param_ok
    messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    no_think = config.LLM_DISABLE_THINKING and _thinking_param_ok

    logger.info("[%s] → %s，提示词 %d 字%s", label, config.LLM_MODEL, len(system) + len(user),
                "" if no_think else "（含思考）")
    t0 = time.perf_counter()

    def call(extra: dict | None):
        return _get_client().chat.completions.create(
            model=config.LLM_MODEL, messages=messages, temperature=temperature,
            response_format={"type": "json_object"}, **({"extra_body": extra} if extra else {}),
        )

    try:
        try:
            resp = call(NO_THINKING if no_think else None)
        except Exception as e:
            # 服务不认 chat_template_kwargs 时降级重试，并记住不再尝试
            if not no_think or "400" not in str(e):
                raise
            _thinking_param_ok = False
            logger.warning("[%s] 当前服务不支持关闭思考的参数，已降级：%s", label, str(e)[:120])
            resp = call(None)
    except LLMError:
        raise
    except Exception as e:
        logger.error("[%s] ✗ 失败（%.1fs）：%s", label, time.perf_counter() - t0, e)
        raise LLMError(f"模型调用失败：{e}") from e

    elapsed = time.perf_counter() - t0
    u = resp.usage
    reasoning = getattr(getattr(u, "completion_tokens_details", None), "reasoning_tokens", None)
    logger.info(
        "[%s] ✓ 完成（%.1fs），token 入 %s / 出 %s%s",
        label, elapsed, getattr(u, "prompt_tokens", "?"), getattr(u, "completion_tokens", "?"),
        f"（推理 {reasoning}）" if reasoning else "",
    )

    content = resp.choices[0].message.content or ""
    if not content.strip():
        raise LLMError("模型返回了空内容")
    return _parse_json(content)


def _parse_json(text: str) -> dict:
    text = text.strip()
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", text, re.S)
        if not m:
            raise LLMError(f"模型返回内容不是 JSON：{text[:200]}")
        try:
            data = json.loads(m.group(0))
        except json.JSONDecodeError as e:
            raise LLMError(f"模型返回 JSON 解析失败：{text[:200]}") from e
    if not isinstance(data, dict):
        raise LLMError("模型返回的 JSON 不是对象")
    return data
