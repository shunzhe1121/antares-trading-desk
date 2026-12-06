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
    <td><img src="docs/images/screens/market.jpg" alt="市场"><br>市场：环境卡</td>
    <td><img src="docs/images/screens/intel.jpg" alt="情报"><br>情报：动态、提及热度</td>
  </tr>
</table>

截图里是演示数据：虚构的行情和一位虚构的交易者，不对应任何真实账户。

## 能做什么

| 页面 | 内容 |
|---|---|
| 今日 | 心宿二星系（旋臂和亮度跟着今日涨跌，可切换成立体恒星）；今日盈亏和剩余亏损额度、离两融警戒线还有多远、今天的钱从哪来、持仓所在板块；回撤到冷静线时顶部亮一条提示 |
| 市场 | 大盘指数和外盘（美股、港股、A50、原油、黄金、离岸人民币）；环境卡（按你自己的环境规则读大盘，给出单只和总仓位上限，另有估值、利差、拥挤度、情绪等 8 张参考图）；涨跌分布光谱、连板梯队；板块（今日涨跌、主力资金流向、近期轮动三种看法）；龙虎榜（含机构净买） |
| 情报 | 一条动态时间线：7×24 快讯（可搜索，你持有的股票亮起）、"我的持仓"（提到持仓的快讯和持仓的盘口异动按时间排在一起）、全市场盘口异动；提及热度（个股和板块被快讯提到的次数和趋势）；关注的关键词和人物 |
| 持仓 | 每只股票的成本、现价、浮盈亏、占净资产比例；两融负债、杠杆、维持担保比例（按券商的数校准后往后推算）、融资利息 |
| 复盘 | 盈亏长河（累计盈亏随时间）；对比"同样仓位放沪深300"；盈亏日历；交易习惯（每种习惯值多少钱）；收盘复盘 |
| 档案 | 每只股票做过的每一轮：买卖点、成交标签、已实现 / 浮动盈亏 |
| 提醒 | 自己的规则（价格、单票占比、杠杆、担保比例、当日亏损、回撤进入冷静期、快讯提到关键词或持仓）；下单前计划卡：按你的单笔风险算出能买多少股，对照你的拥挤度规则（板块涨幅、融资余额分位、龙虎榜机构卖出），保存后自动加止损提醒（碰到跌停或停牌会说明可能卖不出） |
| 设置 | 导入交割单、同花顺投资账本、额度与两融、我的规则、推送、大模型、显示、行情与数据、量化信号 |

交易习惯包括：盈亏比、处置效应（PGR − PLR）、补仓率、上头指数、回撤后入金（冷静期里还在转钱进来）、卖飞检验、按持有天数分组的胜率，以及补仓、高位买入、没有计划卡各自的盈亏。

「我的规则」里的数都是你自己定的，默认值是常见做法：单笔止损最多亏净资产 1%；净资产从高点回撤 10% 进入 20 个交易日的冷静期（不入金、不补仓、单笔风险减半），回撤 20% 只减不加；市场偏弱时单只不超过 15%、总仓位不超过 50%。**这些规则只用来提醒，不会拦你的任何操作**，不想要哪条就在提醒页关掉。

## 快速开始

第一次大约 10 分钟，Windows 和 Mac 都一样。

**1. 装 Docker。** 下载 [Docker Desktop](https://www.docker.com/products/docker-desktop/) 并打开（Windows 安装时勾选使用 WSL 2），等它显示 Engine running。

**2. 让 AI 助手帮你下载和启动。** 把下面这段话原样发给能在你电脑上执行命令的 AI 助手（Claude Code、Claude 桌面版、Cursor、Codex 等都行）：

```text
请帮我在这台电脑上安装并启动 Antares Trading Desk（https://github.com/shunzhe1121/antares-trading-desk）：
1. 先运行 docker info 确认 Docker 正在运行；没运行就停下来，提醒我打开 Docker Desktop。
2. 代码放在我的用户目录下的 antares-trading-desk 文件夹：有 git 就 git clone，没有就下载
   https://github.com/shunzhe1121/antares-trading-desk/archive/refs/heads/main.zip 解压过去。
   这个文件夹已经存在的话，改成更新代码（git pull，或重新下载覆盖），但不要动里面的 data 文件夹。
3. 在这个文件夹里运行 docker compose up -d --build。拉镜像或装依赖超时的话（多半是在中国大陆），
   把 env.example 复制成 .env，取消最后三行镜像源的注释再重试；一个镜像源不行就换 env.example 里提到的另一个。
4. 等 http://localhost:3000/api/health 能打开后告诉我装好了，并帮我在浏览器里打开 http://localhost:3000。
data 文件夹里是我的交易数据，任何时候都不要修改或删除它。
```

以后更新也是同一段话：助手会拉最新代码、重新构建，数据保留。

**3. 导入你的交易记录。** 两种方式，可以只用一种，也可以一起用（重复的成交会自动去掉）：

- **同花顺投资账本（推荐，之后自动同步）**：先在同花顺 App 或电脑版的「投资账本」里添加你的券商账户（普通和两融都加），然后在「设置 → 同花顺投资账本」点「连接」、登录同花顺并同意授权。连上后会立刻同步一次，之后按你选的频率自动同步（收盘后 / 午间和收盘后）。第一次只取最近 60 天。
- **交割单**：在券商软件里导出交割单或对账单（文本、.xls、.xlsx 都行），拖进「设置」页最上面的导入圈。想看更早的历史就用这个，不同时间段的导出可以重叠。

**4. 剩下的都在「设置」页里**：填日亏损额度、两融警戒线，看一眼「我的规则」的默认值合不合适；想收推送就接企业微信或飞书群机器人；想让大模型写收盘复盘就填一个 API Key（不填就按规则写，不花 token）。不用改任何文件。

### 不用 AI 助手，自己敲命令

```powershell
git clone https://github.com/shunzhe1121/antares-trading-desk.git
cd antares-trading-desk
docker compose up -d --build
```

浏览器打开 http://localhost:3000。在中国大陆下载镜像失败时，见 `env.example` 最后几行。以后更新：`git pull` 后再跑一次 `docker compose up -d --build`。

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

- **交割单**：在「设置」页上传。重复记录会自动跳过，不同时间段的导出可以重叠。只有名称没有代码的股票会先按名称自动补，补不上的弹窗让你点选。你的券商格式读不了的话，提 Issue 贴上表头那一行（不用贴成交）。
- **同花顺投资账本**：连接方法见上面的快速开始。同步的是投资账本里已有的成交和持仓，同花顺那边很久没刷新时，这里也拿不到最新的。另一种接法是把 [docs/bridge.md](docs/bridge.md) 格式的 JSON 放进 `data/inbox/`，每 10 分钟自动导入。
- **行情**：默认用 akshare 和公开行情站点（免费，仅限个人使用）。环境卡的估值和成交来自中证指数官网，国债收益率和两融余额来自东方财富数据中心。各站点是否正常在「设置 → 行情与数据」能看到。
- **两融负债**：在「持仓」页填一次券商 App 里的融资负债和维持担保比例，之后按每天的成交往后推算（标着"估算"，推算超过 5 个交易日会提醒你再校准一次）；没填时用投资账本的账户快照。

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
- 情报页只汇总事实和计数（发生了什么、被提到几次、钱往哪流），不排"热股"，不选股，不解读个股。
- 冷静期、仓位上限、环境规则都是你自己设的，只提醒，不拦任何操作，也不代表对市场的判断。
- 收盘复盘默认按规则生成，不调用任何大模型、不花 token；在设置页填了大模型才由它来写，它只复述当天的事实，写出建议或预测的回答会被换成按规则写的版本。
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
