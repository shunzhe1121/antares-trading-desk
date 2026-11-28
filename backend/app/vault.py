"""Seals the secrets a user types into the settings page (push robot addresses, model API keys) before they
are stored. The key comes from ANTARES_SECRET_KEY, else from data/secret.key, created on first use; it never
leaves the server and is never in git. A value sealed under a lost key reads back as empty (not set)."""
from __future__ import annotations

import os

from cryptography.fernet import Fernet, InvalidToken

from .config import get_settings


def _fernet() -> Fernet:
    st = get_settings()
    if st.secret_key:
        return Fernet(st.secret_key.encode())
    path = st.data_dir / "secret.key"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(Fernet.generate_key())
        os.chmod(path, 0o600)
    return Fernet(path.read_bytes().strip())


def seal(text: str) -> str:
    return _fernet().encrypt(text.encode()).decode()


def unseal(token: str) -> str:
    try:
        return _fernet().decrypt(token.encode()).decode()
    except (InvalidToken, ValueError):
        return ""
