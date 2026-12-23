/**
 * Indian equity trading costs on NSE, Groww-style brokerage. Rates as known in 2026; they change
 * from time to time, so check https://groww.in/pricing and update RATES if they differ.
 *
 * Delivery (CNC) = swing and long-term trades. Intraday (MIS) = trades closed the same day.
 */
export const RATES = {
  brokeragePct: 0.001,        // 0.1% of order value…
  brokerageMax: 20,           // …capped at ₹20 per executed order
  brokerageMin: 5,            // …and at least ₹5
  sttDelivery: 0.001,         // 0.1% on buy and sell
  sttIntradaySell: 0.00025,   // 0.025% on the sell side only
  exchange: 0.0000297,        // NSE transaction charge, 0.00297% of turnover
  sebi: 0.000001,             // ₹10 per crore
  stampDelivery: 0.00015,     // 0.015% on the buy side
  stampIntraday: 0.00003,     // 0.003% on the buy side
  gst: 0.18,                  // on brokerage + exchange + SEBI fees (+ DP)
  dpPerSell: 20,              // demat (DP) charge per stock sold from delivery, before GST
};

export interface Charges {
  brokerage: number; stt: number; exchange: number; sebi: number; stamp: number; gst: number; dp: number; total: number;
}

const brokerage = (value: number) => (value > 0 ? Math.max(RATES.brokerageMin, Math.min(RATES.brokerageMax, value * RATES.brokeragePct)) : 0);
const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Charges for one round trip: buying `buyValue` and selling `sellValue` of a stock.
 * Pass sellValue 0 for a position not yet sold (buy-side charges only).
 */
export function roundTripCharges(buyValue: number, sellValue: number, intraday: boolean): Charges {
  const turnover = buyValue + sellValue;
  const b = brokerage(buyValue) + brokerage(sellValue);
  const stt = intraday ? sellValue * RATES.sttIntradaySell : turnover * RATES.sttDelivery;
  const exchange = turnover * RATES.exchange;
  const sebi = turnover * RATES.sebi;
  const stamp = buyValue * (intraday ? RATES.stampIntraday : RATES.stampDelivery);
  const dp = !intraday && sellValue > 0 ? RATES.dpPerSell : 0;
  const gst = (b + exchange + sebi + dp) * RATES.gst;
  const total = b + stt + exchange + sebi + stamp + gst + dp;
  return { brokerage: r2(b), stt: r2(stt), exchange: r2(exchange), sebi: r2(sebi), stamp: r2(stamp), gst: r2(gst), dp: r2(dp), total: r2(total) };
}

/** Charges for a trade of `qty` shares opened at `entry` and closed (or valued) at `exit`. */
export function tradeCharges(t: { qty: number; horizon: string; target: number; entry: number }, entryPrice: number, exitPrice: number): Charges {
  const long = t.target >= t.entry;
  const a = entryPrice * t.qty, b = exitPrice * t.qty;
  // A short sells first and buys back: the buy leg is the exit.
  return roundTripCharges(long ? a : b, long ? b : a, t.horizon === "intraday");
}

/** Price move per share needed just to pay the round-trip charges. */
export function breakEvenMove(qty: number, price: number, intraday: boolean) {
  if (!(qty > 0)) return 0;
  return roundTripCharges(price * qty, price * qty, intraday).total / qty;
}

/* ---------- income tax estimate (Indian FY, April–March) ---------- */

export const TAX = {
  stcg: 0.20,          // delivery held up to 12 months
  ltcg: 0.125,         // delivery held over 12 months…
  ltcgExempt: 125000,  // …on gains above ₹1.25 lakh a year
  cess: 0.04,          // health & education cess on the tax
};

export interface TaxEstimate {
  fy: string;
  intradayNet: number; stcgNet: number; ltcgNet: number;
  intradayTax: number; stcgTax: number; ltcgTax: number; total: number;
}

/** Indian financial year label for a date, e.g. "2026-27". */
export function fyOf(day: string) {
  const y = +day.slice(0, 4), m = +day.slice(5, 7);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/**
 * Rough tax on realised net gains for one FY. Intraday is speculative business income taxed at
 * your slab rate; losses are only set off within the same bucket here (a simplification).
 */
export function estimateTax(closed: { horizon: string; filledOn?: string; openedOn: string; closedOn?: string; net: number }[], fy: string, slabPct: number): TaxEstimate {
  let intradayNet = 0, stcgNet = 0, ltcgNet = 0;
  for (const t of closed) {
    if (!t.closedOn || fyOf(t.closedOn) !== fy) continue;
    const held = (Date.parse(t.closedOn) - Date.parse(t.filledOn ?? t.openedOn)) / 864e5;
    if (t.horizon === "intraday") intradayNet += t.net;
    else if (held > 365) ltcgNet += t.net;
    else stcgNet += t.net;
  }
  const withCess = (x: number) => Math.max(0, x) * (1 + TAX.cess);
  const intradayTax = withCess(intradayNet * (slabPct / 100));
  const stcgTax = withCess(stcgNet * TAX.stcg);
  const ltcgTax = withCess((ltcgNet - TAX.ltcgExempt) * TAX.ltcg);
  return { fy, intradayNet, stcgNet, ltcgNet, intradayTax: r2(intradayTax), stcgTax: r2(stcgTax), ltcgTax: r2(ltcgTax), total: r2(intradayTax + stcgTax + ltcgTax) };
}
