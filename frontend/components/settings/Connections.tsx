"use client";

/* Push robots and the close-review model, set by each user on this page (backend: app/connections.py).
   Addresses and keys are write-only: the page only learns whether each is set and its last four characters. */
import clsx from "clsx";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ActionButton, Plate, Segmented, Switch, textInputClass } from "@/components/ui";
import { send, useApi, type ConnectionsState } from "@/lib/api";
import { msg, t } from "@/lib/i18n";
import { Dot, Folded, Guide, Row } from "./parts";

/* ---------------------------------------------------------------- push robots */

const WECOM_STEPS = [
  msg("手机装好企业微信。没有所在单位的话，可以自己创建一个团队。"),
  msg("建一个内部群。机器人只能加在内部群里，有个人微信用户的外部群加不了。"),
  msg("进群点右上角「···」→「群机器人」→「添加机器人」，名字填 Antares。"),
  msg("复制它给的 Webhook 地址（https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…），粘到上面保存，再点「发测试消息」。"),
];
const FEISHU_STEPS = [
  msg("打开要接收提醒的飞书群 →「设置」→「群机器人」→「添加机器人」，选「自定义机器人」。"),
  msg("名字填 Antares，添加后复制 Webhook 地址（https://open.feishu.cn/open-apis/bot/v2/hook/…）。"),
  msg("安全设置里不要开「签名校验」；要设「自定义关键词」的话填 Antares，每条推送都带这个词。"),
  msg("粘到上面保存，再点「发测试消息」。"),
];

function WebhookRow({ field, title, state, placeholder, steps, onSaved }: {
  field: "wecom" | "feishu";
  title: string;
  state?: { set: boolean; hint: string | null };
  placeholder: string;
  steps: string[];
  onSaved: () => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const showInput = editing || !state?.set;
  const save = async (v: string) => {
    await send("/api/connections", "PUT", { [field]: v });
    setEditing(false);
    setValue("");
    await onSaved();
  };
  return (
    <Row
      title={title}
      action={
        showInput ? (
          <>
            {state?.set && (
              <button onClick={() => setEditing(false)} className="px-2 text-[13px] text-ink-3 hover:text-ink">
                {t("取消")}
              </button>
            )}
            <ActionButton variant="tinted" onAction={() => save(value)}>
              {t("保存")}
            </ActionButton>
          </>
        ) : (
          <>
            <button onClick={() => setEditing(true)} className="px-2 text-[13px] font-[650] text-ink-2 hover:text-ink">
              {t("更换")}
            </button>
            <ActionButton variant="ghost" onAction={() => save("")}>
              {t("清除")}
            </ActionButton>
          </>
        )
      }
    >
      {showInput ? (
        <input className={textInputClass} placeholder={placeholder} value={value} onChange={(e) => setValue(e.target.value)} spellCheck={false} autoComplete="off" />
      ) : (
        <p className="flex items-center gap-2 py-2 text-[14px]">
          <Dot on />
          {t("已设置")} <span className="tabular-nums text-ink-3">{state?.hint}</span>
        </p>
      )}
      <Guide label={t("怎么获取地址")} steps={steps.map((s) => t(s))} />
    </Row>
  );
}

export function PushPlate() {
  const { data, mutate } = useApi<ConnectionsState>("/api/connections");
  const any = !!(data?.wecom.set || data?.feishu.set);
  const flip = async (key: "push_close_review" | "push_weekly", on: boolean) => {
    await send("/api/connections", "PUT", { [key]: on });
    await mutate();
  };
  return (
    <Plate label={t("推送")} help={t("盘中越线的提醒、北京时间每个交易日 15:40 的收盘复盘、每周五的周报会推到这里。每条提醒每天最多推一次。")}>
      <Folded
        done={any}
        saved={`${data?.wecom.hint}|${data?.feishu.hint}`}
        summary={[
          data?.wecom.set && t("企业微信 {hint}", { hint: data.wecom.hint ?? "" }),
          data?.feishu.set && t("飞书 {hint}", { hint: data.feishu.hint ?? "" }),
          t("收盘复盘{state}", { state: data?.push.close_review ? t("开") : t("关") }),
          t("周报{state}", { state: data?.push.weekly ? t("开") : t("关") }),
        ].filter(Boolean).join(" · ")}
      >
      <WebhookRow field="wecom" title={t("企业微信群机器人")} state={data?.wecom} placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…" steps={WECOM_STEPS} onSaved={mutate} />
      <WebhookRow field="feishu" title={t("飞书群机器人")} state={data?.feishu} placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/…" steps={FEISHU_STEPS} onSaved={mutate} />
      <Row title={t("收盘复盘")} note={t("北京时间每个交易日 15:40")} action={<Switch on={data?.push.close_review ?? true} onChange={(v) => flip("push_close_review", v)} label={t("收盘复盘")} />} />
      <Row title={t("周报")} note={t("北京时间每周五 16:00")} action={<Switch on={data?.push.weekly ?? true} onChange={(v) => flip("push_weekly", v)} label={t("周报")} />} />
      <Row
        title={t("盘中提醒")}
        note={t("每条规则单独开关")}
        action={
          <Link href="/alerts" className="text-[13px] font-[650] text-ink-2 underline decoration-line-2 underline-offset-4 hover:text-ink">
            {t("去提醒页")}
          </Link>
        }
      />
      <Row
        title={t("发测试消息")}
        action={
          <ActionButton variant="tinted" onAction={() => send("/api/push/test", "POST")}>
            {t("发送")}
          </ActionButton>
        }
      >
        <p className="text-[13px] text-ink-3">{any ? t("发到上面填好的群里") : t("先填一个机器人地址")}</p>
      </Row>
      </Folded>
    </Plate>
  );
}

/* ---------------------------------------------------------------- close-review model */

type Preset = { id: string; name: string; provider: "openai" | "anthropic"; base: string; model: string; console: string };

/** Ready-made addresses for common model services. Model names change; the console's list is what counts. */
const PRESETS: Preset[] = [
  { id: "deepseek", name: "DeepSeek", provider: "openai", base: "https://api.deepseek.com", model: "deepseek-flash", console: "https://platform.deepseek.com/api_keys" },
  { id: "kimi", name: "Kimi", provider: "openai", base: "https://api.moonshot.cn/v1", model: "kimi-k2.6", console: "https://platform.kimi.com" },
  { id: "qwen", name: msg("通义千问"), provider: "openai", base: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus", console: "https://bailian.console.aliyun.com" },
  { id: "claude", name: "Claude", provider: "anthropic", base: "https://api.anthropic.com", model: "claude-haiku-5-5", console: "https://console.anthropic.com" },
  { id: "other", name: msg("其他"), provider: "openai", base: "", model: "", console: "" },
];
const MODEL_STEPS = [
  msg("打开 {name} 控制台，注册并登录。按用量计费，余额不足时调用会失败。"),
  msg("在 API Key 页面新建一个 Key 并复制，它通常只显示一次。"),
  msg("接口地址和模型名已按 {name} 填好；模型名以控制台列出的为准。"),
  msg("把 Key 粘到下面，保存后点「测试连接」。"),
];
const OTHER_STEPS = [
  msg("任何兼容 OpenAI Chat Completions 接口的服务都可以，比如自己部署的模型或中转服务。"),
  msg("接口地址填到版本号为止（通常以 /v1 结尾），再填模型名和 API Key。"),
  msg("保存后点「测试连接」。"),
];

const presetOf = (base: string | null | undefined) => PRESETS.find((p) => p.base && p.base === base)?.id ?? (base ? "other" : null);

export function ModelPlate() {
  const { data, mutate } = useApi<ConnectionsState>("/api/connections");
  const llm = data?.llm;
  const [form, setForm] = useState({ preset: "", provider: "openai" as "openai" | "anthropic", base: "", model: "", key: "" });
  const [test, setTest] = useState<string | null>(null);
  useEffect(() => {
    if (llm) setForm({ preset: presetOf(llm.base_url) ?? "", provider: (llm.provider as "openai" | "anthropic") ?? "openai", base: llm.base_url ?? "", model: llm.model ?? "", key: "" });
  }, [llm]);
  const preset = PRESETS.find((p) => p.id === form.preset);
  const pick = (p: Preset) => setForm({ ...form, preset: p.id, provider: p.provider, base: p.base, model: p.model });

  const save = async () => {
    await send("/api/connections", "PUT", { llm_provider: form.provider, llm_base_url: form.base, llm_model: form.model, ...(form.key ? { llm_api_key: form.key } : {}) });
    setTest(null);
    await mutate();
  };
  const clear = async () => {
    await send("/api/connections", "PUT", { llm_provider: "", llm_base_url: "", llm_model: "", llm_api_key: "" });
    setTest(null);
    await mutate();
  };
  const check = async () => {
    setTest(null);
    const r = await send<{ ms: number }>("/api/connections/llm/test", "POST");
    setTest(t("连接正常，用时 {ms} 毫秒", { ms: r.ms }));
  };

  return (
    <Plate
      label={t("大模型")}
      help={t("用来写收盘复盘（北京时间每个交易日 15:40）。启用后会把当天的成交、盈亏、提醒和大盘数字发给这个服务，不含账号；回答里出现操作建议会换成按规则写的版本。费用由服务商按用量收取。")}
      aside={
        llm && (
          <span className={clsx("flex items-center gap-2 text-[12px]", llm.ready ? "text-ink" : "text-ink-3")}>
            <Dot on={llm.ready} />
            {llm.ready ? t("已启用 · {m}", { m: llm.model ?? "" }) : t("没启用，复盘按规则写")}
          </span>
        )
      }
    >
      <Folded done={!!llm?.ready} saved={`${llm?.base_url}|${llm?.model}|${llm?.key_hint}`} summary={[presetOf(llm?.base_url) && t(PRESETS.find((p) => p.id === presetOf(llm?.base_url))!.name), llm?.model, llm?.key_set && `Key ${llm.key_hint ?? ""}`].filter(Boolean).join(" · ")}>
      <Row title={t("服务")}>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => pick(p)}
              aria-pressed={form.preset === p.id}
              className={clsx("rounded-full border px-3.5 py-1.5 text-[13px] font-[600] transition-colors", form.preset === p.id ? "border-ink bg-ink text-black" : "border-line-2 text-ink-2 hover:text-ink")}
            >
              {t(p.name)}
            </button>
          ))}
        </div>
        {preset && (
          <Guide
            label={t("怎么获取 API Key")}
            steps={(preset.id === "other" ? OTHER_STEPS : MODEL_STEPS).map((s) => t(s, { name: t(preset.name) }))}
            link={preset.console ? { href: preset.console, text: t("打开 {name} 控制台", { name: t(preset.name) }) } : undefined}
          />
        )}
      </Row>
      {form.preset === "other" && (
        <Row title={t("接口格式")}>
          <Segmented
            value={form.provider}
            onChange={(v) => setForm({ ...form, provider: v })}
            options={[
              { value: "openai", label: t("兼容 OpenAI") },
              { value: "anthropic", label: "Anthropic" },
            ]}
          />
        </Row>
      )}
      <Row title={t("接口地址")}>
        <input className={textInputClass} value={form.base} onChange={(e) => setForm({ ...form, base: e.target.value, preset: "other" })} placeholder="https://…/v1" spellCheck={false} />
      </Row>
      <Row title={t("模型")}>
        <input className={textInputClass} value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder={t("控制台里的模型名")} spellCheck={false} />
      </Row>
      <Row title="API Key">
        <input
          type="password"
          className={textInputClass}
          value={form.key}
          onChange={(e) => setForm({ ...form, key: e.target.value })}
          placeholder={llm?.key_set ? t("已设置 {hint}，留空不改", { hint: llm.key_hint ?? "" }) : "sk-…"}
          autoComplete="off"
        />
      </Row>
      <Row
        title={t("保存与测试")}
        action={
          <>
            {llm?.ready && (
              <ActionButton variant="ghost" onAction={clear}>
                {t("停用")}
              </ActionButton>
            )}
            <ActionButton variant="tinted" onAction={check}>
              {t("测试连接")}
            </ActionButton>
            <ActionButton onAction={save}>{t("保存")}</ActionButton>
          </>
        }
      >
        <p className="text-[13px] text-ink-3">{test ?? (llm?.ready ? t("保存的设置会在每天收盘后用") : t("填好后先保存，再测试"))}</p>
      </Row>
      </Folded>
    </Plate>
  );
}

/* ---------------------------------------------------------------- quant signal interface */

/** The key the user's own programs (QMT, PTrade, scripts) send with each signal. Shown once when made;
 *  the server keeps only a hash. Signals are pushed as reminders and never place orders. */
export function SignalPlate() {
  const { data, mutate } = useApi<ConnectionsState>("/api/connections");
  const [fresh, setFresh] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const url = `${origin}/api/signals`;
  const make = async () => {
    const r = await send<{ key: string }>("/api/connections/signal-key", "POST");
    setFresh(r.key);
    await mutate();
  };
  const drop = async () => {
    await send("/api/connections/signal-key", "DELETE");
    setFresh(null);
    await mutate();
  };
  const set = data?.signal.set;
  // Most people never run a strategy program: until a key exists this is one quiet row at the end of the page.
  if (data && !set && !fresh)
    return (
      <Plate label={t("量化信号")} help={t("自己的程序（QMT、PTrade、脚本）把信号发到这个地址，Antares 推送到你的群里，只提醒，不下单。")}>
        <Row
          title={t("信号接口")}
          note={t("给自己写的量化程序用")}
          action={
            <ActionButton variant="ghost" onAction={make}>
              {t("启用")}
            </ActionButton>
          }
        >
          <p className="flex items-center gap-2 py-2 text-[14px] text-ink-3">
            <Dot on={false} />
            {t("没启用")}
          </p>
        </Row>
      </Plate>
    );
  return (
    <Plate label={t("量化信号")} help={t("自己的程序（QMT、PTrade、脚本）把信号发到这个地址，Antares 推送到你的群里，只提醒，不下单。")}>
      <Row title={t("接口地址")} action={<Copy text={url} />}>
        <code className="block break-all py-2 text-[13px] text-ink-2">POST {url}</code>
      </Row>
      <Row
        title={t("密钥")}
        action={
          <>
            {set && (
              <ActionButton variant="ghost" onAction={drop}>
                {t("停用")}
              </ActionButton>
            )}
            <ActionButton variant="tinted" onAction={make}>
              {set ? t("换一个") : t("生成")}
            </ActionButton>
          </>
        }
      >
        {fresh ? (
          <div className="py-2">
            <p className="flex flex-wrap items-center gap-3">
              <code className="break-all rounded-[8px] border border-ink/40 px-2.5 py-1.5 text-[13px]">{fresh}</code>
              <Copy text={fresh} />
            </p>
            <p className="mt-2 text-[12px] text-ink-3">{t("只显示这一次，复制到你的程序里；旧密钥已失效")}</p>
          </div>
        ) : (
          <p className="flex items-center gap-2 py-2 text-[14px]">
            <Dot on={!!set} />
            {set ? (
              <>
                {t("已启用")} <span className="tabular-nums text-ink-3">{data?.signal.hint}</span>
              </>
            ) : (
              <span className="text-ink-3">{t("没启用")}</span>
            )}
          </p>
        )}
        <Guide
          label={t("怎么接入")}
          steps={[
            t("点「生成」，复制密钥。"),
            t("在你的程序里向上面的地址发 POST 请求，请求头带 x-api-key: 你的密钥，正文是 JSON。"),
            t("JSON 字段：strategy（策略名）、code（6 位代码）、side（buy 或 sell），可选 price、qty、reason。"),
            t("收到后推到你的企业微信或飞书群，并记在提醒页的「策略信号」里。"),
          ]}
        />
      </Row>
    </Plate>
  );
}

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {}
      }}
      className="rounded-full border border-line-2 px-3.5 py-1.5 text-[13px] font-[600] text-ink-2 transition-colors hover:text-ink"
    >
      {done ? t("已复制") : t("复制")}
    </button>
  );
}

/* ---------------------------------------------------------------- 同花顺投资账本 */

type TzzbState = {
  connected: boolean;
  schedule: "close" | "twice" | "off";
  last_sync: string | null;
  last_result: { added: number } | null;
  last_error: string | null;
};

const TZZB_STEPS = [
  msg("在同花顺 App 或电脑版里打开「投资账本」，把券商账户（普通和两融）都添加进去，确认能看到持仓。"),
  msg("点「连接」，在同花顺的页面登录，同意授权。"),
  msg("回到这里会自动同步一次；之后按下面选的频率自动同步。"),
  msg("投资账本只有同花顺从券商取过的成交，同花顺那边很久没刷新时，这里也拿不到最新的。"),
];

/** Fills, holdings and margin debt straight from the user's 同花顺投资账本, on a schedule (backend: app/tzzb.py). */
export function TzzbRow() {
  const { data, mutate } = useApi<TzzbState>("/api/tzzb");
  const [note, setNote] = useState<string | null>(null);
  const sync = async () => {
    try {
      const r = await send<{ added: number }>("/api/tzzb/sync", "POST");
      setNote(t("同步完成，新增 {n} 条", { n: r.added }));
    } finally {
      await mutate();
    }
  };
  // Back from Tonghuashun's sign-in page: sync once, then tidy the address bar.
  useEffect(() => {
    const back = new URLSearchParams(window.location.search).get("tzzb");
    if (back === null) return;
    window.history.replaceState(null, "", window.location.pathname);
    if (back === "ok") sync().catch((e) => setNote((e as Error).message));
    else setNote(back);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const status = data?.last_error
    ? data.last_error
    : data?.last_sync
      ? t("上次同步 {at}，新增 {n} 条", {
          at: `${data.last_sync.slice(5, 10).replace("-", "/")} ${data.last_sync.slice(11, 16)}`,
          n: data.last_result?.added ?? 0,
        })
      : t("还没同步过");

  if (!data?.connected)
    return (
      <Row
        title={t("同花顺投资账本")}
        note={t("自动同步成交和两融")}
        action={
          <ActionButton
            onAction={async () => {
              const r = await send<{ url: string }>(
                "/api/tzzb/connect",
                "POST",
                { origin: window.location.origin },
              );
              window.location.href = r.url;
            }}
          >
            {t("连接")}
          </ActionButton>
        }
      >
        {(note || data?.last_error) && (
          <p className="text-[13px] text-ink-2">{note ?? data?.last_error}</p>
        )}
        <Guide label={t("怎么连接")} steps={TZZB_STEPS.map((s) => t(s))} />
      </Row>
    );
  return (
    <Row title={t("同花顺投资账本")} note={t("已连接")}>
      <div className="flex flex-col items-start gap-3">
        <p className={clsx("flex items-center gap-2 text-[13px] md:pt-2", data.last_error ? "text-ink" : "text-ink-3")}>
          <Dot on={!data.last_error && !!data.last_sync} />
          {note ?? status}
        </p>
        <Segmented
          value={data.schedule}
          onChange={async (v) => {
            await send("/api/tzzb", "PUT", { schedule: v });
            await mutate();
          }}
          options={[
            { value: "close", label: t("收盘后") },
            { value: "twice", label: t("午间+收盘") },
            { value: "off", label: t("手动") },
          ]}
        />
        <div className="flex flex-wrap items-center gap-4">
          <ActionButton variant="tinted" onAction={sync}>
            {t("立即同步")}
          </ActionButton>
          <button
            onClick={async () => {
              await send("/api/tzzb", "DELETE");
              setNote(null);
              await mutate();
            }}
            className="text-[13px] font-[650] text-ink-3 underline decoration-line-2 underline-offset-4 hover:text-ink"
          >
            {t("断开")}
          </button>
        </div>
      </div>
    </Row>
  );
}
