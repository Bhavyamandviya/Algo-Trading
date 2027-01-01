import type { PatternHit, Zone } from "./patterns";

export type Horizon = "intraday" | "1-3m" | "4-6m" | "6-12m" | "1y+";

export const HORIZONS: Record<Horizon, { label: string; prompt: string }> = {
  intraday: { label: "Intraday", prompt: "intraday trade (enter and exit the same session)" },
  "1-3m": { label: "1–3 months", prompt: "short-term swing trade, 1-3 months" },
  "4-6m": { label: "4–6 months", prompt: "positional trade, 4-6 months" },
  "6-12m": { label: "6–12 months", prompt: "medium-term holding, 6-12 months" },
  "1y+": { label: "1 year+", prompt: "long-term investment, 1 year or more" },
};
export const HORIZON_KEYS = Object.keys(HORIZONS) as Horizon[];

export type Signal = "Bullish" | "Bearish" | "Neutral" | "Caution" | "Good" | "Poor" | string;

export interface MetricRow {
  label: string;
  value: string;
  signal: Signal;
  note?: string;
}

export interface Candle {
  date: string; // YYYY-MM-DD (IST)
  time?: string; // HH:mm (IST), intraday candles only
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface QuarterRow { period: string; revenueCr: number | null; profitCr: number | null; revenueYoY: number | null; profitYoY: number | null; marginPct: number | null }

export interface DeliveryInfo { date: string; pct: number; avgPct: number | null; days: number }

/** F&O picture of one stock or index at the last published close (NSE's end-of-day file). */
export interface FnoInfo {
  symbol: string; date: string; spot: number; lot: number;
  future: { expiry: string; close: number; pricePct: number; oi: number; oiPct: number; buildup: string; signal: string; note: string } | null;
  options: {
    expiry: string; pcrOi: number | null; pcrVol: number | null; maxPain: number;
    callWalls: { strike: number; oi: number }[]; putWalls: { strike: number; oi: number }[];
    chain: { strike: number; ceOi: number; ceChg: number; cePx: number; peOi: number; peChg: number; pePx: number }[];
  } | null;
}

export interface FeedItem { kind: "News" | "Results" | "Corporate action"; date: string; title: string; url?: string; source: string; upcoming?: boolean }

export interface Setup {
  entry: number;
  stop: number;
  target: number;
  rationale: string;
}

export interface LiveQuote {
  price: number | null;
  change: number | null;
  changePct: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  volume: number | null;
  avgPrice: number | null; // the day's volume-weighted average price
  upperCircuit: number | null;
  lowerCircuit: number | null;
  totalBuyQty: number | null;
  totalSellQty: number | null;
  week52High: number | null;
  week52Low: number | null;
  depth: { buy: { price: number; quantity: number }[]; sell: { price: number; quantity: number }[] };
  time: string | null;
}

export interface IntradayView {
  date: string;
  interval: string;
  candles: Candle[];
  vwap: number[];
  orHigh: number; // first 15 minutes
  orLow: number;
  dayHigh: number;
  dayLow: number;
  last: number;
  prevDay: { date: string; high: number; low: number; close: number } | null;
  /** VWAP ± 1 and 2 volume-weighted standard deviations. */
  bands?: { up1: number[]; lo1: number[]; up2: number[]; lo2: number[] };
  source?: string;
}

/** A line drawn on a chart, in candle-index space of the candles shown. */
export interface ChartLine { label: string; x1: number; y1: number; x2: number; y2: number; kind: "Support" | "Resistance"; broken: boolean }

export interface Scenario {
  name: string;
  bias: string;
  trigger: string;
  entry: number;
  stop: number;
  target: number;
  /** Reward ÷ risk, worked out by the app. */
  rr: number;
  invalidation: string;
  odds: string;
}

export interface Analysis {
  symbol: string; // Yahoo symbol, e.g. RELIANCE.NS
  ticker: string; // NSE/BSE code, e.g. RELIANCE
  exchange: "NSE" | "BSE";
  name: string;
  sector: string;
  industry: string;
  price: number;
  changePct: number | null;
  asOf: string;
  horizon: Horizon;
  candles: Candle[];
  overlays: {
    sma20: (number | null)[]; sma50: (number | null)[];
    ema200?: (number | null)[]; bbUpper?: (number | null)[]; bbLower?: (number | null)[]; supertrend?: (number | null)[];
  };
  /** Chart reading done in code (src/lib/patterns.ts), not by the AI. */
  chartRead?: { hits: PatternHit[]; zones: Zone[]; lines: ChartLine[]; structure: string; stage: string | null };
  weekly?: { candles: Candle[]; sma10: (number | null)[]; sma30: (number | null)[] };
  /** Bullish and bearish paths with levels; the analysis gives these instead of a buy/sell call. */
  scenarios?: Scenario[];
  confidence?: string;
  uncertainty?: string[];
  quarters?: QuarterRow[];
  fno?: FnoInfo;
  feed?: FeedItem[];
  setups?: SetupRecord[];
  bias: string;
  scores: { technical: number; fundamental: number | null; moneyFlow: number | null };
  technicals: MetricRow[];
  fundamentals: MetricRow[];
  moneyFlow: MetricRow[];
  bull: string[];
  bear: string[];
  view: string;
  patterns: string[];
  catalysts: string[];
  sentiment: string;
  news: { date: string; headline: string; impact: string; url?: string }[];
  peers: { name: string; pe: string; roe: string; chg1y: string }[];
  setup: Setup;
  sources: { title: string; url: string }[];
  aiError?: string;
  ruleWarnings?: string[];
  researchBy?: string;
  live?: LiveQuote;
  intraday?: IntradayView;
  growwError?: string;
}

export interface Trade {
  id: string;
  ticker: string;
  symbol: string;
  name: string;
  exchange: string;
  horizon: Horizon;
  openedOn: string;
  sector?: string;
  openedAt?: string; // YYYY-MM-DD HH:mm IST; lets 5-minute candles show what happened after the trade was added
  entry: number;
  stop: number;
  target: number;
  qty: number;
  /** pending: waiting for price to reach entry; cancelled: never filled (expired or cancelled by you). */
  status: "pending" | "open" | "closed" | "cancelled";
  /** Which way price must move to fill: "below" fills when it falls to entry, "above" when it rises to it. */
  trigger?: "below" | "above";
  expiresOn?: string; // last session the order can fill (YYYY-MM-DD)
  fillPrice?: number; // actual fill; better than entry if the price gapped through it
  filledOn?: string;
  filledAt?: string; // YYYY-MM-DD HH:mm IST, or the date alone when only daily bars were available
  bias: string;
  scores: Analysis["scores"];
  thesis: string;
  /** Intraday desk trades: who picked it, and Nifty's change (%) at that moment. Used to learn from results. */
  desk?: { by: "AI" | "Rules"; niftyPct: number | null; news?: boolean; tape?: string };
  /** Research agent trades: sell at the close of this many trading days, counting the day it was bought. */
  maxSessions?: number;
  signals: { technical: MetricRow[]; fundamental: MetricRow[]; moneyFlow: MetricRow[] };
  lastPrice: number | null;
  lastChecked: string | null;
  exit?: number;
  closedOn?: string;
  exitReason?: "Target hit" | "Stop hit" | "Manual exit" | "Intraday close" | "Time up" | "Not filled" | "Cancelled";
}

export interface Review {
  week: string;
  createdOn: string;
  grade: string;
  summary: string;
  marketContext: string;
  wentRight: string[];
  wentWrong: string[];
  lessons: string[];
  nextWeekRules: string[];
}

export interface PrepStock {
  ticker: string;
  name: string;
  source: "watchlist" | "discovered";
  focusScore: number | null;
  reason: string;
  resultsDate: string | null;
  event: string;
  news: string[];
  newsSentiment: string;
  trend: string;
  rsi: number | null;
  support: number | null;
  resistance: number | null;
  price: number | null;
  technical: string;
  bias: string;
  horizon: Horizon;
  horizonWhy: string;
}

export interface Prep {
  week: string;
  createdOn: string;
  outlook: string;
  stocks: PrepStock[];
}

export interface Lesson {
  id: string;
  text: string;
  /** record: worked out from your trades; review: a weekly review rule; you: added by you; book: built-in rule from trading books */
  source: "record" | "review" | "you" | "book";
  week?: string;
  /** Win-rate lessons only: how many closed trades it is based on. */
  basedOn?: number;
  createdOn: string;
  active: boolean;
}

export interface Settings {
  capital: number;
  riskPct: number;
  watchlist: string[];
  /** Run the intraday scan by itself each trading morning and place its paper orders. */
  intradayAuto: boolean;
  /** Risk per intraday trade, % of capital (separate from swing trades). */
  intradayRiskPct: number;
  /** Save the desk's intraday picks and follow them without placing any trade (see deskScore.ts). */
  intradayRecord?: boolean;
  /** Most intraday trades open (or waiting to fill) at once. */
  intradayMax: number;
  /** Most intraday trades in one day. */
  intradayPerDay: number;
  /** Your income-tax slab, % (intraday profit is taxed as business income at this rate). */
  taxSlabPct: number;
  /** Place paper orders for the research agent's picks by itself. Off unless you switch it on. */
  researchAuto?: boolean;
  /** Let the F&O rule place one paper trade at a time by itself. Off unless you switch it on. */
  fnoAuto?: boolean;
  /** Also send fired alerts by email. Off unless you switch it on (needs keys in .env). */
  alertEmail?: boolean;
}

/** One setup followed on new days without trading it (see candleWatch.ts). */
export interface WatchSignal {
  ticker: string; pattern: string;
  /** Day of the confirming close, where the count starts. */
  date: string;
  entry: number; stop: number; target: number;
  status: "Open" | "Stop" | "Target" | "Time up"; days: number;
  /** Result so far in R after charges, and how much better than any stock bought at the same close (before charges). */
  r: number; extra: number | null;
  /** 20 sessions have passed since, so every setup of that day has finished. */
  full: boolean;
}
export interface CandleWatch { from: string; session: string; ranAt: string; stocks: number; signals: WatchSignal[] }

export type TradeVerdict = "Still valid" | "Weaker" | "Broken";
/** One open multi-day trade, checked against the reason it was taken. */
export interface TradeCheck {
  tradeId: string; ticker: string;
  verdict: TradeVerdict;
  /** From price rules in code. */
  flags: string[];
  /** The AI's reading of the original reason against the facts and news. Empty when it wasn't available. */
  reasons: string[];
  /** The strongest point against the trade. */
  against: string;
  watch: string;
  facts: MetricRow[];
  news: { title: string; url: string; source: string }[];
}
export interface MorningNote {
  date: string; ranAt: string; by: string;
  topCall: string;
  points: string[];
  /** Overnight markets and today's events: real data, no AI. */
  markets: MetricRow[]; events: string[];
  watch: { ticker: string; why: string }[];
  checks: TradeCheck[];
  headlines: { title: string; url: string; source: string }[];
  /** Set when the AI part didn't finish, so the next check tries again. */
  error?: string;
}

export interface Watchlist { id: string; name: string; tickers: string[] }

export type AlertKind = "price_above" | "price_below" | "day_up" | "day_down" | "rsi_above" | "rsi_below" | "ma_above" | "ma_below" | "setup";
export interface Alert {
  id: string; ticker: string; kind: AlertKind;
  /** Price, %, RSI level, or moving-average length. Unused for "setup". */
  value: number;
  note?: string; createdAt: string; active: boolean;
  firedAt?: string; firedText?: string; seen?: boolean;
}

export interface ResearchPick {
  ticker: string; symbol: string; name: string; industry: string;
  setup: string; setupName: string; firedOn: string;
  entry: number; stop: number; target: number;
  why: string[]; risks: string[]; conviction: string; facts: MetricRow[]; techScore?: number; tradeId?: string;
  outcome?: { status: "Waiting" | "Open" | "Target" | "Stop" | "Time up" | "Other exit"; r: number | null; days: number };
}
export interface ResearchRun {
  id: string; session: string; ranAt: string; by: string; marketUp: boolean; marketNote: string;
  screened: number; fired: number; picks: ResearchPick[]; passed: { ticker: string; reason: string }[]; note?: string;
}

export interface IntradayPick {
  ticker: string;
  side: "Long" | "Short";
  entry: number;
  stop: number;
  target: number;
  rationale: string;
  tradeId?: string;
  skipped?: string;
  /** Time (IST) of the scan that made this pick. */
  at?: string;
}

/** An intraday pick that was saved and followed, never traded (see deskScore.ts). */
export interface RecordedPick {
  id: string; arm: "ai" | "rule" | "random"; date: string;
  /** When it was saved, "YYYY-MM-DD HH:mm" IST. */
  at: string;
  ticker: string; side: "Long" | "Short"; entry: number; stop: number; target: number; qty: number;
  why: string;
  /** The AI model, for AI picks. */
  by?: string;
  /** Set if the price still had to reach the entry. */
  trigger?: "above" | "below";
  status: "waiting" | "open" | "done" | "unfilled";
  fill?: number; filledAt?: string; last?: number; exit?: number; exitReason?: string;
  /** Result in ₹ after charges and slippage, and as a multiple of the planned risk. */
  net?: number; r?: number;
}

export interface DeskRecord { days: string[]; picks: RecordedPick[] }

export interface IntradayDay {
  date: string;
  ranAt: string;
  by: string;
  note: string;
  scanned: string[];
  picks: IntradayPick[];
  /** Times (IST) the desk scanned today; it scans again while intraday slots are free. */
  runs?: string[];
}

export interface BtTrade {
  ticker: string; setup: string; side: "Long" | "Short"; entryDate: string; exitDate: string;
  entryTime?: string; exitTime?: string; entry: number; stop: number; exit: number; qty: number;
  /** After charges and slippage. */
  net: number; charges: number;
  /** Net result in units of the planned risk. */
  r: number;
  reason: string;
}

export interface BacktestStats {
  trades: number; winRate: number; avgR: number;
  /** 95% range for the true average R. If it includes 0, the result could be luck. */
  rLow: number | null; rHigh: number | null;
  profitFactor: number | null; net: number; gross: number; charges: number; returnPct: number; maxDrawdownPct: number; maxDrawdown: number;
}

export interface BacktestResult {
  kind: "swing" | "intraday"; ranAt: string; from: string; to: string; stocks: number; sessions: number; capital: number;
  settings: string[]; notes: string[];
  main: BacktestStats; equity: { date: string; value: number }[]; trades: BtTrade[];
  /** Swing: each setup, first/later half. Intraday: rule variants. */
  tables: { title: string; note: string; rows: { label: string; stats: BacktestStats }[] }[];
  /** Swing: account return, %, across 40 random orders of taking the same signals (10th, 50th and 90th of 100). */
  luck?: { low: number; mid: number; high: number };
  benchmark?: { label: string; returnPct: number; maxDrawdownPct: number };
}

/** How one mechanical swing setup has done, in this stock and across all stored stocks. */
export interface SetupRecord { id: string; name: string; rule: string; firedOn: string | null; stock: BacktestStats | null; market: BacktestStats | null; anyDay: BacktestStats | null }
