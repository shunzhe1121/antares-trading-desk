# 投资账本桥接

看板不能直接连同花顺投资账本 MCP（它是给 AI 客户端用的 OAuth 服务），所以由 Claude 的定时任务做“桥”：每个交易日收盘后读取 MCP，写成 JSON 放进看板的收件文件夹，看板每 10 分钟扫描一次。

## JSON 格式

文件名：`tzzb-YYYYMMDD.json`。本机部署时放进 `data/inbox/`（自动导入）；部署在别处时，在网页「设置」页把这个文件拖进去，效果一样。

```json
{
  "as_of": "2026-01-06",
  "account": { "total_asset": 100000.00, "total_liability": 20000.00, "available_funds": -5000.00 },
  "positions": [ "queryStockPosition 返回的 holdings 原样放进来" ],
  "trades": [ "queryMoneyHistory 返回的 list 原样放进来（至少覆盖最近 3 个交易日）" ]
}
```

- `trades` 里重复的成交会被自动跳过，所以每天多拉几天、互相重叠都没关系。
- `account` 用来更新两融负债和现金。

## 定时任务的提示词

```
每个交易日 15:45（北京时间）运行：
1. 用同花顺投资账本 MCP 调 promptAccountSelection 拿到全部账户 ID。
2. 调 queryStockPosition（全部账户）拿持仓和 totalAsset / totalLiability / availableFunds。
3. 调 queryMoneyHistory，日期从 5 天前到今天，全部账户，count=200。
4. 按 docs/bridge.md 的格式组装 JSON，写到用户电脑的 <仓库目录>\data\inbox\tzzb-<今天日期>.json。
5. 只写这一个文件，不改其他任何东西。
```

## 直接连接（推荐）

同花顺投资账本的 OAuth 支持客户端自行注册，所以看板现在可以自己连：设置 →「导入成交」→「同花顺投资账本」点「连接」，在同花顺页面登录授权一次，之后收盘后（或午间和收盘后）自动同步，见 `backend/app/tzzb.py`。它读的是同样三个工具、产出同样的 JSON，走同一个解析器，和桥接、交割单之间重复的成交都会跳过。上面的桥接仍可用，适合直接连接走不通的时候。
