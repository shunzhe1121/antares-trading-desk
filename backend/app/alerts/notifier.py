"""Push messages to a user's WeCom (企业微信) and/or Feishu (飞书) group robots (set on the settings page)."""
import logging

import httpx

from ..connections import Connections

log = logging.getLogger(__name__)


def push_each(conn: Connections, title: str, body: str) -> dict[str, bool]:
    """Send to every robot the user set up; True / False per channel."""
    out: dict[str, bool] = {}
    if conn.wecom:
        try:
            r = httpx.post(conn.wecom, json={"msgtype": "markdown", "markdown": {"content": f"**{title}**\n{body}"}}, timeout=10)
            out["wecom"] = r.status_code == 200 and r.json().get("errcode") == 0
        except Exception as exc:
            log.warning("wecom push failed: %s", exc)
            out["wecom"] = False
    if conn.feishu:
        try:
            r = httpx.post(conn.feishu, json={"msg_type": "text", "content": {"text": f"{title}\n{body}"}}, timeout=10)
            out["feishu"] = r.status_code == 200 and r.json().get("code", r.json().get("StatusCode", 0)) == 0
        except Exception as exc:
            log.warning("feishu push failed: %s", exc)
            out["feishu"] = False
    return out


def push(conn: Connections, title: str, body: str) -> bool:
    return any(push_each(conn, title, body).values())
