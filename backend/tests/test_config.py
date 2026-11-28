"""Environment variables are for the person deploying, never for a user setting something up.

A new field in config.Settings fails this test until it is put in one of the two sets below. If it is
something each user decides (an address, a key, a switch, a threshold), it belongs on the settings page
instead: user_settings via app/connections.py or services, plus a line in
test_api.test_everything_a_user_sets_up_is_reachable_from_the_page."""
from app.config import Settings

# Decided once by whoever runs the server; each has a default that works without a .env file.
DEPLOYMENT = {
    "data_dir",
    "database_url",
    "inbox_dir",
    "market_provider",
    "benchmark_code",
    "quote_interval_seconds",
    "secret_key",
    "default_user",
}

# Read only once at startup by connections.adopt_env, to carry old .env values onto the settings page.
LEGACY = {
    "signal_api_key",
    "wecom_webhook",
    "feishu_webhook",
    "llm_provider",
    "llm_base_url",
    "llm_api_key",
    "llm_model",
}


def test_every_environment_setting_is_deployment_level_or_legacy():
    assert set(Settings.model_fields) == DEPLOYMENT | LEGACY


def test_legacy_settings_are_read_only_by_the_one_time_migration():
    import pathlib
    import re

    app = pathlib.Path(__file__).resolve().parents[1] / "app"
    readers = {}
    for path in app.rglob("*.py"):
        if path.name == "config.py":
            continue
        text = path.read_text(encoding="utf-8")
        for field in LEGACY:
            if re.search(rf"\.{field}\b", text) or re.search(rf"[\"']{field}[\"']", text):
                readers.setdefault(field, set()).add(path.name)
    assert all(files == {"connections.py"} for files in readers.values()), readers


def test_defaults_work_without_any_environment(monkeypatch):
    for name in list(__import__("os").environ):
        if name.startswith("ANTARES_"):
            monkeypatch.delenv(name)
    s = Settings(_env_file=None)
    assert s.market_provider and s.benchmark_code and s.quote_interval_seconds > 0
