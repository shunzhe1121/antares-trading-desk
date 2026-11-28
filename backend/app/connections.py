"""Everything a user connects to the desk, as set on the settings page.

One place per user for: the push robots (WeCom / Feishu group robot webhooks) and which scheduled pushes
they get, the model that writes the close review (wire format, address, model name, API key), and the key
their own quant programs use to post signals. Webhooks and the model key are sealed at rest (vault); the
signal key is kept only as a hash. None of them is ever sent back to the browser: the page sees whether
each is set and its last four characters.
"""
from __future__ import annotations

import hashlib
import secrets
from dataclasses import dataclass, field
from urllib.parse import urlparse

from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import get_settings
from .models import User, UserSetting
from .vault import seal, unseal

PROVIDERS = ("openai", "anthropic")  # wire formats: OpenAI-compatible chat completions, Anthropic messages
TEXT_FIELDS = ("wecom", "feishu", "llm_provider", "llm_base_url", "llm_model", "llm_api_key")
SEALED = {"wecom", "feishu", "llm_api_key"}
FLAGS = ("push_close_review", "push_weekly")  # scheduled pushes, on unless switched off
# Where each robot's address has to point, so a wrongly pasted link is caught when saving.
WEBHOOK_HOSTS = {"wecom": ("qyapi.weixin.qq.com",), "feishu": ("open.feishu.cn", "open.larksuite.com")}
PREFIX = "conn."


@dataclass(frozen=True)
class LLMConfig:
    provider: str = ""
    base_url: str = ""
    model: str = ""
    api_key: str = ""

    @property
    def ready(self) -> bool:
        return self.provider in PROVIDERS and bool(self.model and self.api_key)


@dataclass(frozen=True)
class Connections:
    wecom: str = ""
    feishu: str = ""
    llm: LLMConfig = field(default_factory=LLMConfig)
    push_close_review: bool = True
    push_weekly: bool = True


def _rows(s: Session, user: User) -> dict[str, UserSetting]:
    rows = s.scalars(select(UserSetting).where(UserSetting.user_id == user.id, UserSetting.key.startswith(PREFIX)))
    return {r.key[len(PREFIX):]: r for r in rows}


def _put(s: Session, user: User, rows: dict[str, UserSetting], name: str, value: str | None) -> None:
    """Store a value (None deletes it)."""
    row = rows.get(name)
    if value is None:
        if row:
            s.delete(row)
            rows.pop(name)
    elif row:
        row.value = value
    else:
        rows[name] = UserSetting(user_id=user.id, key=PREFIX + name, value=value)
        s.add(rows[name])


def _text(rows: dict[str, UserSetting], name: str) -> str:
    row = rows.get(name)
    if not row:
        return ""
    return unseal(row.value) if name in SEALED else row.value


def load(s: Session, user: User) -> Connections:
    rows = _rows(s, user)
    v = {k: _text(rows, k) for k in TEXT_FIELDS}
    flags = {k: rows[k].value != "0" if k in rows else True for k in FLAGS}
    return Connections(v["wecom"], v["feishu"], LLMConfig(v["llm_provider"], v["llm_base_url"], v["llm_model"], v["llm_api_key"]), **flags)


def _hint(secret: str) -> str | None:
    return f"…{secret[-4:]}" if secret else None


def payload(s: Session, user: User) -> dict:
    c = load(s, user)
    rows = _rows(s, user)
    return {
        "wecom": {"set": bool(c.wecom), "hint": _hint(c.wecom)},
        "feishu": {"set": bool(c.feishu), "hint": _hint(c.feishu)},
        "push": {"close_review": c.push_close_review, "weekly": c.push_weekly},
        "llm": {"provider": c.llm.provider or None, "base_url": c.llm.base_url or None, "model": c.llm.model or None,
                "key_set": bool(c.llm.api_key), "key_hint": _hint(c.llm.api_key), "ready": c.llm.ready},
        "signal": {"set": "signal_key_hash" in rows, "hint": rows["signal_key_hint"].value if "signal_key_hint" in rows else None},
    }


def _check(name: str, value: str) -> str:
    value = value.strip()
    if name in WEBHOOK_HOSTS:
        u = urlparse(value)
        if u.scheme != "https" or u.hostname not in WEBHOOK_HOSTS[name]:
            label = "企业微信" if name == "wecom" else "飞书"
            raise ValueError(f"这不像{label}机器人的地址，应以 https://{WEBHOOK_HOSTS[name][0]}/ 开头")
    elif name == "llm_provider" and value not in PROVIDERS:
        raise ValueError("接口格式只能是 openai（兼容 OpenAI 的服务）或 anthropic")
    elif name == "llm_base_url" and urlparse(value).scheme not in ("https", "http"):
        raise ValueError("接口地址应以 https:// 开头")
    return value


def update(s: Session, user: User, patch: dict) -> dict:
    """Fields left out (None) stay as they are; an empty string clears one; flags take true / false."""
    rows = _rows(s, user)
    for name in TEXT_FIELDS:
        value = patch.get(name)
        if value is None:
            continue
        if not value.strip():
            _put(s, user, rows, name, None)
            continue
        value = _check(name, value)
        _put(s, user, rows, name, seal(value) if name in SEALED else value)
    for name in FLAGS:
        if patch.get(name) is not None:
            _put(s, user, rows, name, "1" if patch[name] else "0")
    s.flush()
    return payload(s, user)


# ---------------------------------------------------------------- the signal key

def _digest(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


def _store_signal_key(s: Session, user: User, key: str) -> None:
    rows = _rows(s, user)
    _put(s, user, rows, "signal_key_hash", _digest(key))
    _put(s, user, rows, "signal_key_hint", _hint(key))


def new_signal_key(s: Session, user: User) -> str:
    """A fresh key for the user's quant programs; the old one stops working. Returned once, kept as a hash."""
    key = "ant_" + secrets.token_urlsafe(24)
    _store_signal_key(s, user, key)
    s.flush()
    return key


def clear_signal_key(s: Session, user: User) -> None:
    rows = _rows(s, user)
    _put(s, user, rows, "signal_key_hash", None)
    _put(s, user, rows, "signal_key_hint", None)
    s.flush()


def user_for_signal_key(s: Session, key: str) -> User | None:
    if not key:
        return None
    row = s.scalar(select(UserSetting).where(UserSetting.key == PREFIX + "signal_key_hash", UserSetting.value == _digest(key)))
    return s.get(User, row.user_id) if row else None


# ---------------------------------------------------------------- earlier versions

def adopt_env(s: Session, user: User) -> None:
    """Earlier versions read these from environment variables (the deployment's env file). Move any values
    found there into the user's settings once, so the settings page is the one place they live."""
    st = get_settings()

    def once(marker: str) -> bool:
        if s.scalar(select(UserSetting).where(UserSetting.user_id == user.id, UserSetting.key == marker)):
            return False
        s.add(UserSetting(user_id=user.id, key=marker, value="1"))
        return True

    if once("migrated_env_signal") and st.signal_api_key and "signal_key_hash" not in _rows(s, user):
        _store_signal_key(s, user, st.signal_api_key)
    if not once("migrated_env_connections"):
        s.flush()
        return
    found = {"wecom": st.wecom_webhook, "feishu": st.feishu_webhook, "llm_provider": st.llm_provider.strip().lower(),
             "llm_base_url": st.llm_base_url, "llm_model": st.llm_model, "llm_api_key": st.llm_api_key}
    have = load(s, user)
    current = {"wecom": have.wecom, "feishu": have.feishu, "llm_provider": have.llm.provider, "llm_base_url": have.llm.base_url,
               "llm_model": have.llm.model, "llm_api_key": have.llm.api_key}
    for k, v in found.items():
        if v and not current[k]:
            try:
                update(s, user, {k: v})
            except ValueError:
                pass  # a malformed old value is left for the user to fill in on the page
    s.flush()
