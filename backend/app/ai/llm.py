"""A thin client for the language model that writes the close-of-day review.

Two wire formats cover the usual services: OpenAI-compatible chat completions (DeepSeek, Moonshot / Kimi,
Qwen, OpenAI and most others) and Anthropic messages. Nothing is sent unless the user configured a model.
"""
from __future__ import annotations

import httpx

from ..connections import LLMConfig


class LLMError(RuntimeError):
    pass


def status(cfg: LLMConfig) -> dict:
    return {"configured": cfg.ready, "provider": cfg.provider or None, "model": cfg.model or None, "base_url": cfg.base_url or None}


def complete(cfg: LLMConfig, system: str, user: str, max_tokens: int = 1200) -> str:
    if not cfg.ready:
        raise LLMError("没有配置模型")
    timeout = httpx.Timeout(90.0, connect=10.0)
    try:
        if cfg.provider == "anthropic":
            base = (cfg.base_url or "https://api.anthropic.com").rstrip("/")
            r = httpx.post(
                f"{base}/v1/messages",
                headers={"x-api-key": cfg.api_key, "anthropic-version": "2023-06-01", "content-type": "application/json"},
                json={"model": cfg.model, "max_tokens": max_tokens, "system": system, "messages": [{"role": "user", "content": user}]},
                timeout=timeout,
            )
            r.raise_for_status()
            text = "".join(b.get("text", "") for b in r.json().get("content", []) if b.get("type") == "text")
        else:
            base = (cfg.base_url or "https://api.openai.com/v1").rstrip("/")
            r = httpx.post(
                f"{base}/chat/completions",
                headers={"authorization": f"Bearer {cfg.api_key}", "content-type": "application/json"},
                json={"model": cfg.model, "max_tokens": max_tokens, "temperature": 0.3,
                      "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]},
                timeout=timeout,
            )
            r.raise_for_status()
            text = (r.json().get("choices") or [{}])[0].get("message", {}).get("content") or ""
    except httpx.HTTPStatusError as exc:
        raise LLMError(f"模型服务返回 {exc.response.status_code}") from exc
    except httpx.HTTPError as exc:
        raise LLMError(f"连不上模型服务：{type(exc).__name__}") from exc
    if not text.strip():
        raise LLMError("模型没有返回内容")
    return text.strip()
