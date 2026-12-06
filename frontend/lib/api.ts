import useSWR from "swr";
import { t } from "./i18n";

export async function fetcher<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) {
    let detail = `${r.status}`;
    try {
      detail = (await r.json()).detail ?? detail;
    } catch {}
    throw new Error(detail);
  }
  return r.json();
}

export async function send<T>(url: string, method: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body instanceof FormData ? undefined : { "content-type": "application/json" },
    body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.detail ?? t("请求失败（{status}）", { status: r.status }));
  return data as T;
}

/** `keep`: while a new URL loads, keep showing the last answer (for a view that only changes its range). */
export function useApi<T>(url: string | null, refreshMs = 0, keep = false) {
  return useSWR<T>(url, fetcher, { refreshInterval: refreshMs, revalidateOnFocus: true, keepPreviousData: keep });
}

export type Position = {
  code: string;
  name: string;
  qty: number;
  avg_cost: number;
  price: number;
  mv: number;
  pnl: number;
  pnl_pct: number;
  day_pct: number | null;
  day_pnl: number | null;
  hold_days: number | null;
  share_of_net: number | null;
  /** The round being held now: since the first buy after the position was last empty. */
  round?: { opened: string; buys: number; sells: number; adds_below_cost: number; realized: number } | null;
  /** Earlier, already cleared rounds in this stock. */
  history?: { rounds: number; wins: number; pnl: number };
  plan?: { stop: number; target: number | null; buy: number; time_stop: string | null } | null;
};

export type Margin = {
  as_of: string | null;
  source?: string | null; // "manual" = typed in from the broker app
  rolled_days?: number; // trading days rolled forward since as_of
  interest_paid?: number;
  liability: number;
  cash?: number;
  total_asset: number;
  net_asset: number;
  leverage: number | null;
  maintenance_ratio: number | null;
};

/** Cumulative P&L over a period against the same money held in the CSI 300 ETF each day. */
export type Versus = {
  period: string;
  days: string[];
  actual: number[];
  benchmark: number[];
  excess: number;
  avg_mv: number;
};

export type Dashboard = {
  as_of: string;
  today_pnl: number;
  today_pnl_pct: number | null;
  total_mv: number;
  position_count: number;
  top_share: number | null;
  margin: Margin;
  movers: { best: Position | null; worst: Position | null; best_pnl: Position | null; worst_pnl: Position | null };
  star: { size: number; brightness: number; ring_tilt: number; day_return: number };
  prices?: { running: boolean; last_done: string | null };
  pnl_missing?: string[];
};

/** One round of a stock: from the first buy with no shares held to the sale that clears it. */
export type ArchiveRound = {
  id: string;
  code: string;
  name: string;
  opened: string;
  closed: string | null;
  hold_days: number;
  buys: number;
  sells: number;
  peak_cost: number;
  pnl: number;
  ret: number | null;
  /** Fills in this round carrying each habit tag (lib/tags HABIT_TAGS); missing keys are zero. */
  tags: Record<string, number>;
  /** How the price moved in the trading days after the clearing sale (null while holding or history missing). */
  after_sell: { max: number; end: number; days: number } | null;
};

export type ArchiveStock = { code: string; name: string; rounds: number; wins: number; pnl: number; holding: boolean; first: string; last: string };

export type Archive = {
  summary: { rounds: number; win_rate: number | null; realized: number; avg_hold_days: number | null; since: string | null; interest_paid: number };
  rounds: ArchiveRound[];
  stocks: ArchiveStock[];
};

export type ArchiveDetail = {
  code: string;
  name: string;
  closes: { date: string; close: number }[];
  fills: { date: string; side: "buy" | "sell"; price: number; qty: number; tags: string[] }[];
  cost_steps: { date: string; avg_cost: number | null }[];
  rounds: { opened: string; closed: string | null; pnl: number }[];
  history_pending: boolean;
};

export type IndexQuote = { code: string; name: string; price: number; pct: number };
export type LimitStock = { code: string; name: string; industry: string };
export type MarketMood = {
  as_of: string;
  day: string;
  trading: boolean;
  indices: IndexQuote[];
  breadth: { up: number; down: number; flat: number } | null;
  turnover: number | null;
  data_day: string | null; // the day the index figures are about: before the open, still the last session's
  source: string | null;
  distribution: { key: number; label: string; count: number }[];
  saved_at: string | null; // set when the site is down and these are the last numbers kept on disk
  limits: {
    zt: number;
    dt: number;
    zb: number;
    seal_rate: number | null;
    max_streak: number;
    first_board: number;
    ladder: { streak: number; count: number; stocks: LimitStock[] }[];
    hot_industries: { name: string; count: number }[];
  } | null;
};

export type Board = { code: string; name: string; pct: number; inflow?: number | null; up?: number | null; down?: number | null; leader?: string | null; leader_pct?: number | null };
export type HeldBoard = { code: string; name: string; pct: number | null; industry: string | null; board: { code: string; pct: number; rank: number; of: number } | null };
export type MarketBoards = { l1: Board[]; l2: Board[]; concepts_up: Board[]; concepts_down: Board[]; holdings: HeldBoard[]; source: string | null; saved_at: string | null };

export type MoodDay = { day: string; up: number | null; down: number | null; flat: number | null; turnover: number | null; zt: number | null; dt: number | null; zb: number | null; max_streak: number | null; seal_rate: number | null };
export type MarketHistory = { mood: MoodDay[]; rotation: { days: string[]; boards: { name: string; pcts: (number | null)[]; recent: number }[] } };

export type ReviewFill = { seq: number; time: string; code: string; name: string; side: string; price: number; qty: number; amount: number; tags: string[] };
export type DailyReview = {
  day: string;
  source: "ai" | "rules";
  model: string;
  note: string;
  created_at: string;
  text: string;
  facts: { pnl: number | null; pnl_pct: number | null; loss_limit: number | null; fills: ReviewFill[]; alerts: string[] };
};
export type AiStatus = { configured: boolean; provider: string | null; model: string | null; base_url: string | null };
export type ReviewIndex = { ai: AiStatus; items: { day: string; source: "ai" | "rules" }[] };
/** /api/connections: whether each push robot and the review model are set. Secrets never come back, only their last four characters. */
export type ConnectionsState = {
  wecom: { set: boolean; hint: string | null };
  feishu: { set: boolean; hint: string | null };
  push: { close_review: boolean; weekly: boolean };
  llm: { provider: string | null; base_url: string | null; model: string | null; key_set: boolean; key_hint: string | null; ready: boolean };
  signal: { set: boolean; hint: string | null };
};

/* ---------------------------------------------------------------- review: habits (/api/leaks) */

/** Intel (services.news_payload / heat_payload / flows_payload): facts and counts, no picks. */
export type NewsItem = {
  id: string;
  at: string;
  title: string;
  body: string;
  source: string;
  stocks: { code: string; name: string; held: boolean }[];
  boards: { code: string; name: string }[];
};
export type IntelNews = { items: NewsItem[]; held: string[] };
export type HeatRow = { code: string; name: string; count: number; previous: number; daily: number[]; held?: boolean };
export type IntelHeat = { days: number; items: number; stocks: HeatRow[]; boards: HeatRow[] };
export type FlowBoard = { code: string; name: string; pct: number; inflow: number; inflow5: number | null; inflow10: number | null; held: boolean };
export type IntelFlows = {
  level: "l1" | "l2" | "concept";
  source: string | null;
  recorded_days: number;
  curves: (FlowBoard & { minutes: [string, number][] })[];
  today: { in: FlowBoard[]; out: FlowBoard[] };
  days5: { in: FlowBoard[]; out: FlowBoard[] };
  days10: { in: FlowBoard[]; out: FlowBoard[] };
};
export type MoveRow = { time: string; code: string; name: string; kind: number; label: string; price: number | null; pct: number | null; held: boolean };
export type IntelMoves = { day: string | null; items: MoveRow[] };
export type BillboardRow = {
  code: string;
  name: string;
  pct: number | null;
  close: number | null;
  turnover_rate: number | null;
  net: number | null;
  buy: number | null;
  sell: number | null;
  org_net: number | null;
  reasons: string[];
  held: boolean;
};
export type IntelBillboard = { day: string | null; items: BillboardRow[] };
export type KeywordCount = { id: number; word: string; enabled: boolean; day: number; week: number };
/** The user's crowding rule (rule 6) for one share (services.crowding_payload). */
export type Crowding = {
  code: string;
  hit: boolean;
  checks: { key: "board_gain" | "margin_pct" | "org_sell"; value: number | null; line?: number; hit: boolean; known: boolean; board?: string | null; days?: number }[];
};
export type GlobalQuote = { code: string; name: string; price: number; pct: number | null; at: string | null };
/** A push rule as /api/rules lists it. */
export type Rule = { id: number; kind: string; label: string; code: string; threshold: number; note: string; enabled: boolean; price: number | null; name: string | null };

/** [ISO day, value] */
export type Pt = [string, number];
type Trend = { now: number | null; ma: number | null; above: boolean | null; series: Pt[]; ma_series: Pt[] };
/** The market environment card (engine/env.environment): rule 4's conditions and caps, and context readings. */
export type MarketEnv = {
  as_of: string | null;
  tier: "weak" | "neutral" | "strong";
  weak: boolean;
  conditions: { key: string; hit: boolean; known: boolean }[];
  caps: { single: number; total: number | null };
  spread: { now: number | null; percentile: number | null; pe: number | null; y10: number | null; series: Pt[] };
  cyb: Trend;
  hs300: Trend;
  relative: { change20: number | null; series: Pt[] };
  margin: { now: number | null; change5: number | null; change20: number | null; falling: boolean | null; series: Pt[] };
  temperature: { now: number | null; series: Pt[] };
  turnover: { now: number | null; ratio20: number | null; series: Pt[] };
  /** 中证全指 P/E, percentile over five years */
  valuation: { now: number | null; percentile: number | null; series: Pt[] };
  /** financing balance / float market value (percent), percentile over one year */
  crowding: { now: number | null; percentile: number | null; series: Pt[] };
  /** China − US 10-year yield (percentage points) */
  rate_gap: { now: number | null; cn: number | null; us: number | null; series: Pt[] };
  /** whole-market turnover / float market value (percent), percentile over five years */
  turnover_rate: { now: number | null; percentile: number | null; series: Pt[] };
};

export type DrawdownState = "normal" | "cooling" | "reduce_only";
/** The user's own risk rules applied to the account now (services.risk_payload). */
export type Risk = {
  net: number;
  holdings_share: number | null;
  risk_pct: number;
  state: DrawdownState;
  drawdown: number;
  peak_day: string | null;
  days_left: number;
  prev_state: DrawdownState;
  /** the cooling-off push rule is on; off means no banner and no halved risk */
  enabled: boolean;
  risk_mult: number;
  weak: boolean;
  single_cap: number;
  total_cap: number | null;
};
/** Shares for a plan (engine/risk.position_size), with the rules it was sized by. */
export type PositionSize = { budget: number; shares: number; cost: number; share_of_net: number; capped: boolean; holdings_after: number | null; risk: Risk };

export type LeakBucket = { bucket: string; count: number; win_rate: number; avg_win: number; avg_loss: number; payoff_ratio: number | null; expectancy: number; total_pnl: number };
export type Leaks = {
  trade_stats: { overall: Omit<LeakBucket, "bucket">; by_hold_days: LeakBucket[]; worst: { code: string; name: string; closed: string; pnl: number; ret: number }[] };
  disposition: { pgr: number | null; plr: number | null; disposition: number | null };
  add_to_loser: { buys: number; adds_below_cost: number; rate_of_all_buys: number | null; recent: { day: string; code: string; price: number; avg_cost: number }[] };
  tilt: { avg_buy_after_loss: number; avg_buy_after_win: number; ratio: number | null };
  deposits_after_drawdown: { count: number; items: { day: string; amount: number; drawdown: number; state: DrawdownState }[] };
  sold_too_early: { horizon_days: number; sells: number; median_move_after_sell: number | null; share_rose_more_than_5pct: number | null };
  /** Closed rounds with each habit tag against those without (engine/review.tag_stats). */
  habit_tags: { tag: string; rounds: number; win_rate: number | null; pnl: number; avg: number | null; other_rounds: number; other_win_rate: number | null; other_avg: number | null; gap: number | null }[];
};
