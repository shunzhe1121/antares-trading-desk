
class Flaky:
    """A market site that answers, then refuses every connection."""

    name = "flaky"

    def __init__(self):
        self.up = True

    def boards(self, level, top=None, ascending=False):
        if not self.up:
            raise ConnectionError("Server disconnected without sending a response.")
        return [{"code": "BK1", "name": "白酒Ⅱ", "pct": 0.012}]

    def limit_pool(self, kind, day):
        if not self.up:
            raise ConnectionError("refused")
        return [{"code": "600000", "name": "x", "pct": 0.1, "streak": 1, "industry": "银行"}]


def test_market_views_survive_a_refusing_site_and_a_restart(tmp_path):
    from app.market.provider import GuardedProvider, SavedAnswers

    path = tmp_path / "market-saved.pkl"
    site = Flaky()
    g = GuardedProvider(site, saved=SavedAnswers(path, every=0))
    assert g.boards("l2")[0]["name"] == "白酒Ⅱ" and g.saved_at("boards:l2:None:False") is None

    site.up = False  # the site starts refusing, and the desk restarts
    g2 = GuardedProvider(site, saved=SavedAnswers(path, every=0))
    assert g2.boards("l2")[0]["name"] == "白酒Ⅱ"
    assert g2.saved_at("boards:l2:None:False")  # the page says these are saved numbers
    site.up = True
    g2.cache.clear()
    g3 = GuardedProvider(site, saved=SavedAnswers(path, every=0))
    g3.boards("l2")
    assert g3.saved_at("boards:l2:None:False") is None


def test_a_saved_limit_pool_is_never_served_for_another_day(tmp_path):
    from app.clock import today_cn
    from app.market.provider import GuardedProvider, SavedAnswers

    path = tmp_path / "market-saved.pkl"
    saved = SavedAnswers(path, every=0)
    saved.put("pool:zt@2020-01-02", [{"code": "old"}])
    site = Flaky()
    site.up = False
    g = GuardedProvider(site, saved=SavedAnswers(path, every=0))
    assert g.limit_pool("zt", today_cn()) == []
    site.up = True
    g.limit_pool("zt", today_cn())
    assert SavedAnswers(path).get("pool:zt@2020-01-02") is None
