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
  overlays: { sma20: (number | null)[]; sma50: (number | null)[] };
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
  signals: { technical: MetricRow[]; fundamental: MetricRow[]; moneyFlow: MetricRow[] };
  lastPrice: number | null;
  lastChecked: string | null;
  exit?: number;
  closedOn?: string;
  exitReason?: "Target hit" | "Stop hit" | "Manual exit" | "Intraday close" | "Not filled" | "Cancelled";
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
  /** record: worked out from your trades; review: a weekly review rule; you: added by you */
  source: "record" | "review" | "you";
  week?: string;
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
  /** Most intraday orders placed per day. */
  intradayMax: number;
  /** Your income-tax slab, % (intraday profit is taxed as business income at this rate). */
  taxSlabPct: number;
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
}

export interface IntradayDay {
  date: string;
  ranAt: string;
  by: string;
  note: string;
  scanned: string[];
  picks: IntradayPick[];
}
