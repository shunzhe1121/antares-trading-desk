# Antares Trading Desk · 大火 · 交易台

个人 A 股（含两融）交易看板、提醒和复盘平台。只按你自己设定的规则提醒，**不提供任何买卖建议**；量化接口只接收信号并推送，**不下单**。

![今日](docs/images/screens/home.jpg)

<table>
  <tr>
    <td><img src="docs/images/screens/review-river.jpg" alt="复盘：盈亏长河"><br>复盘：盈亏长河</td>
    <td><img src="docs/images/screens/review-habits.jpg" alt="复盘：交易习惯"><br>复盘：每种习惯值多少钱</td>
  </tr>
  <tr>
    <td><img src="docs/images/screens/positions.jpg" alt="持仓"><br>持仓</td>
    <td><img src="docs/images/screens/archive.jpg" alt="档案"><br>档案：做过的每一轮</td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/images/screens/market.jpg" alt="市场"><br>市场</td>
  </tr>
</table>

截图里是演示数据：虚构的行情和一位虚构的交易者，不对应任何真实账户。

## 能做什么

| 页面 | 内容 |
|---|---|
| 今日 | Antares 星（大小 = 净资产，亮度 = 今日盈亏，外环倾斜 = 杠杆）；今日盈亏、总持仓、今日最强 / 最弱 |
| 市场 | 大盘指数、涨跌分布光谱、涨跌停、板块轮动、持仓所在板块 |
| 持仓 | 每只股票的成本、现价、浮盈亏、占净资产比例；两融负债、杠杆、维持担保比例 |
| 复盘 | 盈亏长河（累计盈亏随时间）；对比"同样仓位放沪深300"；盈亏日历；交易习惯（每种习惯值多少钱）；收盘复盘 |
| 档案 | 每只股票做过的每一轮：买卖点、成交标签、已实现 / 浮动盈亏 |
| 提醒 | 自己的规则（价格、单票占比、杠杆、担保比例、当日回撤）；下单前计划卡（自动生成止损提醒） |
| 设置 | 导入交割单、额度、推送、复盘模型、显示、行情与数据、量化信号 |

交易习惯包括：盈亏比、处置效应（PGR − PLR）、补仓率、上头指数、回撤后入金、卖飞检验、按持有天数分组的胜率，以及补仓、高位买入、没有计划卡各自的盈亏。

## 在 Windows 上启动（第一次约 10 分钟）

1. 安装 [Docker Desktop](https://www.docker.com/products/docker-desktop/)，安装时勾选使用 WSL 2。
2. 下载代码并启动（不用 git 的话，在本页点 Code → Download ZIP，解压后进到那个文件夹）：
   ```powershell
   git clone https://github.com/shunzhe1121/antares-trading-desk.git
   cd antares-trading-desk
   docker compose up -d --build
   ```
3. 浏览器打开 http://localhost:3000，剩下的都在「设置」页里做，每一项都带步骤说明：
   - 把券商导出的交割单拖进去；
   - 填日亏损额度和两融警戒线；
   - 接企业微信或飞书群机器人（推送提醒、收盘复盘、周报）；
   - 选一个大模型、贴上 API Key（写收盘复盘，不填就不写）。

不用改任何文件。在中国大陆下载镜像失败时，见 `env.example` 最后几行。

以后更新代码：`git pull` 后再跑一次 `docker compose up -d --build`。

### 先用演示数据看看

不想先导入自己的交割单，可以先跑一份演示版，内容和上面的截图一样：

```powershell
docker compose -f docker-compose.demo.yml up -d --build
```

浏览器打开 http://localhost:3001。演示版有自己的容器和数据文件夹（`data/demo`），和正式版互不影响；删掉 `data/demo` 再启动就是一份新的。用完 `docker compose -f docker-compose.demo.yml down` 关掉。

## 手机访问

装 [Tailscale](https://tailscale.com/)（个人免费），电脑和手机登录同一个账号。手机浏览器打开 `http://<电脑的 Tailscale 名称>:3000`，在浏览器菜单里选「添加到主屏幕」，就能像 App 一样打开。

现在没有账号登录：能打开这个网页的人就能看到数据、改设置。只在自己的电脑和 Tailscale 里用，不要直接暴露到公网。

## 数据从哪来

- **交割单**：在「设置」页上传。重复记录会自动跳过，不同时间段的导出可以重叠。交割单里没有股票代码的，在「设置 → 行情与数据」补上。
- **同花顺投资账本**：由 Claude 定时任务每天收盘后通过 MCP 拉取，写成 JSON。本机部署时放进 `data/inbox/` 每 10 分钟自动导入，也可以在「设置」页上传。格式见 [docs/bridge.md](docs/bridge.md)。
- **行情**：默认用 akshare 和公开行情站点（免费，仅限个人使用）。各站点是否正常在「设置 → 行情与数据」能看到。
- **两融负债**：来自投资账本快照；也可以在「持仓」页手动填。

所有个人数据都在 `data/` 文件夹里（SQLite），不会进 git。「设置 → 行情与数据 → 清空交易数据」可以删掉导入的数据重新来，规则和设置保留。

## 量化接口

给自己写量化程序的人用。在「设置 → 量化信号」点「启用」拿到密钥，然后：

```bash
curl -X POST http://localhost:3000/api/signals \
  -H "x-api-key: <设置页生成的密钥>" \
  -H "content-type: application/json" \
  -d '{"strategy":"ma-breakout","code":"000858","side":"buy","price":160.5,"reason":"放量突破60日线"}'
```

收到后推送到你的群里，由你手动决定是否下单。

## 部署设置

`env.example` 里是部署这一层的设置（行情源、对比基准、检查间隔、加密密钥、镜像下载源），默认值就能用；要改时复制为 `.env`。用户自己的设置一律在网页里，不放在这里。

## 开发

```bash
cd backend && pip install -e ".[dev,market]" && pytest
cd frontend && npm install && npm run dev
```

后端：FastAPI + SQLAlchemy + APScheduler；前端：Next.js + Tailwind + ECharts + React Three Fiber。约定见 [AGENTS.md](AGENTS.md)。

## 声明

- 这是一个自己部署、自己使用的工具：它只把你自己的交易记录、公开行情和你自己设的规则放在一起，**不构成任何投资建议**，不荐股，不下单，也不承诺任何收益。
- 收盘复盘里的大模型只复述当天的事实，写出建议或预测的回答会被换成按规则写的版本。
- 行情来自公开网站，仅供个人学习和研究；数据可能延迟或出错，交易前以券商软件为准。
- 投资有风险，所有决定由你自己做，后果自己承担。

## 问题和支持

- 发现 bug、想要新功能：提 [Issue](https://github.com/shunzhe1121/antares-trading-desk/issues)。
- 不提供一对一的安装和使用支持；需要的话可以付费代部署，在 Issue 里留言联系。

## 请我喝杯咖啡

Antares 是下班时间用 AI 一点点攒出来的，会一直免费开源。用着顺手的话，可以请我喝杯咖啡；不请也完全没关系，点个 Star、提个 Issue、告诉我哪里不好用，一样是在帮忙。

<table>
  <tr>
    <td align="center"><img src="docs/images/wechat-reward.jpg" height="220" alt="微信赞赏码"><br>微信</td>
    <td align="center"><img src="docs/images/alipay.jpg" height="220" alt="支付宝收款码"><br>支付宝</td>
    <td align="center"><a href="https://ifdian.net/a/shunzhe1121"><img src="docs/images/afdian-qr.png" height="220" alt="爱发电二维码"></a><br><a href="https://ifdian.net/a/shunzhe1121">爱发电</a></td>
  </tr>
</table>

想出现在致谢名单里，就走爱发电，或者付完在 Issue 里说一声。

## 许可证

[AGPL-3.0](LICENSE)。可以自由使用、修改和分发；如果你改了代码并拿来给别人提供服务，也要把改过的代码公开。
