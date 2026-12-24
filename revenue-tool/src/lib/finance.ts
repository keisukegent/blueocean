// Bank cash-flow analysis and what-if simulation (hiring, new rooms, investment, price/occupancy).
import { addDays, addMonths, monthEnd } from "./dates";

export type BankGroup = "revenue" | "owner" | "variable" | "payroll" | "fixed" | "loan" | "other" | "excluded";

export const GROUP_LABEL: Record<BankGroup, string> = {
  revenue: "宿泊の入金",
  owner: "オーナー支払い",
  variable: "変動費（清掃など）",
  payroll: "人件費",
  fixed: "固定費",
  loan: "借入・返済",
  other: "その他（未設定）",
  excluded: "集計しない",
};
export const GROUP_ORDER: BankGroup[] = ["revenue", "owner", "variable", "payroll", "fixed", "loan", "other", "excluded"];

export interface BankRow {
  date: string;
  time: string | null;
  direction: "in" | "out";
  amount: number;
  balance: number | null;
  category: string;
}

const RULES: [BankGroup, RegExp][] = [
  ["excluded", /間違|清算|還付|引き出し|振替|ぎんこう|銀行|口座間/],
  ["owner", /オーナー/],
  ["payroll", /給与|給料|賞与|社会保険|社労士|源泉|労働保険/],
  ["loan", /借入|利息|返済|融資/],
  ["variable", /清掃|シーツ|リネン|ゴミ|手数料|アスクル|ｱｽｸﾙ|ｱﾏｿﾞﾝ|アマゾン|amazon|消耗|備品|洗濯/i],
  ["revenue", /airbnb|booking|宿泊|カード決済|楽天|じゃらん|expedia|agoda/i],
  ["fixed", /家賃|電気|水道|ガス|スマホ|携帯|kintone|アプリ|サブスク|税理士|サーバー|保険料|駐車場|クレジットカード|パートナー|通信|リース/i],
];

/** Default group for a bank category name. Unknown names (and blanks) are "other". */
export function defaultGroup(category: string): BankGroup {
  for (const [g, re] of RULES) if (re.test(category)) return g;
  return "other";
}

export interface FinanceMonth {
  month: string;
  /** Net amount per group: inflow positive, outflow negative. */
  net: Record<BankGroup, number>;
  /** 会社の取り分 = revenue + owner + variable + payroll + fixed + other (loan and excluded not included). */
  operating: number;
  endBalance: number | null;
  count: number;
  /** Date of the last transaction in the month. */
  lastDate: string;
  /** The data covers the whole month (it reaches the last 3 days, or a later month has data). */
  complete: boolean;
}

const emptyNet = (): Record<BankGroup, number> =>
  Object.fromEntries(GROUP_ORDER.map((g) => [g, 0])) as Record<BankGroup, number>;

export function monthlyFinance(rows: BankRow[], groupOf: (category: string) => BankGroup): FinanceMonth[] {
  const sorted = [...rows].sort((a, b) => (a.date + (a.time ?? "")).localeCompare(b.date + (b.time ?? "")));
  const map = new Map<string, FinanceMonth>();
  for (const r of sorted) {
    const month = r.date.slice(0, 7);
    let m = map.get(month);
    if (!m) map.set(month, (m = { month, net: emptyNet(), operating: 0, endBalance: null, count: 0, lastDate: r.date, complete: false }));
    const g = groupOf(r.category);
    m.net[g] += r.direction === "in" ? r.amount : -r.amount;
    if (r.balance != null) m.endBalance = r.balance;
    m.count++;
    if (r.date > m.lastDate) m.lastDate = r.date;
  }
  const out = [...map.values()].sort((a, b) => a.month.localeCompare(b.month));
  out.forEach((m, i) => {
    m.operating = m.net.revenue + m.net.owner + m.net.variable + m.net.payroll + m.net.fixed + m.net.other;
    m.complete = i < out.length - 1 || m.lastDate >= addDays(monthEnd(m.month), -4);
  });
  return out;
}

/** Monthly averages (costs as positive numbers) over the given months. */
export interface FinanceBase {
  months: string[];
  revenue: number;
  owner: number;
  variable: number;
  payroll: number;
  fixed: number;
  other: number;
  loan: number;
  balance: number;
}

/** Averages over the last `n` complete months (a month the data only partly covers is left out). */
export function baseFrom(months: FinanceMonth[], n = 6): FinanceBase | null {
  const use = months.filter((m) => m.complete).slice(-n);
  if (!use.length) return null;
  const avg = (f: (m: FinanceMonth) => number) => use.reduce((s, m) => s + f(m), 0) / use.length;
  const last = [...months].reverse().find((m) => m.endBalance != null);
  return {
    months: use.map((m) => m.month),
    revenue: avg((m) => m.net.revenue),
    owner: avg((m) => -m.net.owner),
    variable: avg((m) => -m.net.variable),
    payroll: avg((m) => -m.net.payroll),
    fixed: avg((m) => -m.net.fixed),
    other: avg((m) => -m.net.other),
    loan: avg((m) => -m.net.loan),
    balance: last?.endBalance ?? 0,
  };
}

/** Level monthly payment of a loan (元利均等返済). */
export function annuityPayment(principal: number, annualRatePct: number, years: number): number {
  const n = Math.round(years * 12);
  if (principal <= 0 || n <= 0) return 0;
  const r = annualRatePct / 100 / 12;
  if (r === 0) return principal / n;
  return (principal * r) / (1 - (1 + r) ** -n);
}

export interface SimInputs {
  /** Month the simulation starts (first simulated month, YYYY-MM). */
  start: string;
  months: number;
  hires: { count: number; monthlySalary: number; startOffset: number }[];
  /** Employer social insurance on top of salary (0.15 = 15%). */
  socialRate: number;
  newRooms: { count: number; monthlyRevenue: number; startOffset: number };
  investment: { initial: number; loan: number; ratePct: number; years: number; startOffset: number };
  pricePct: number;
  occupancyPt: number;
  /** Current occupancy (0-1), needed to turn the occupancy change into a ratio. */
  baseOccupancy: number;
  /** Revenue seasonality index per calendar month (index 0 = January, average 1). */
  seasonal?: number[];
}

export interface SimMonth {
  month: string;
  revenue: number;
  costs: number;
  profit: number;
  baseProfit: number;
  balance: number;
  baseBalance: number;
}

export interface SimResult {
  rows: SimMonth[];
  lowest: { month: string; balance: number };
  /** First month in which the scenario's cumulative cash (incl. the initial outlay) catches up with doing nothing. */
  payback: string | null;
  monthlyLoanPayment: number;
  totalProfit: number;
  totalBaseProfit: number;
}

export function simulate(base: FinanceBase, inp: SimInputs): SimResult {
  const ownerRate = base.revenue > 0 ? base.owner / base.revenue : 0;
  const variableRate = base.revenue > 0 ? base.variable / base.revenue : 0;
  const occFactor = inp.baseOccupancy > 0 ? Math.max(0, inp.baseOccupancy + inp.occupancyPt / 100) / inp.baseOccupancy : 1;
  const priceFactor = 1 + inp.pricePct / 100;
  const loanPay = annuityPayment(inp.investment.loan, inp.investment.ratePct, inp.investment.years);
  const loanMonths = Math.round(inp.investment.years * 12);

  const rows: SimMonth[] = [];
  let balance = base.balance, baseBalance = base.balance, cumDelta = 0;
  let payback: string | null = null;
  let lowest = { month: inp.start, balance: Infinity };
  for (let i = 0; i < inp.months; i++) {
    const month = addMonths(inp.start, i);
    const season = inp.seasonal?.[Number(month.slice(5, 7)) - 1] ?? 1;
    const fixedAll = base.payroll + base.fixed + base.other + base.loan;

    // Do nothing.
    const baseRev = base.revenue * season;
    const baseProfit = baseRev - baseRev * ownerRate - baseRev * variableRate - fixedAll;

    // Scenario.
    const coreRev = baseRev * priceFactor * occFactor;
    const coreOwner = coreRev * ownerRate;
    // Cleaning follows nights sold, not the price.
    const coreVar = baseRev * occFactor * variableRate;
    const roomsOn = i >= inp.newRooms.startOffset ? inp.newRooms.count : 0;
    const newRev = roomsOn * inp.newRooms.monthlyRevenue * season;
    const hireCost = inp.hires.reduce((s, h) => s + (i >= h.startOffset ? h.count * h.monthlySalary * (1 + inp.socialRate) : 0), 0);
    const inv = inp.investment;
    const loanCost = i >= inv.startOffset && i < inv.startOffset + loanMonths ? loanPay : 0;
    const revenue = coreRev + newRev;
    const costs = coreOwner + coreVar + newRev * (ownerRate + variableRate) + fixedAll + hireCost + loanCost;
    const profit = revenue - costs;
    const capital = i === inv.startOffset ? inv.loan - inv.initial : 0;

    balance += profit + capital;
    baseBalance += baseProfit;
    cumDelta += profit - baseProfit - (i === inv.startOffset ? inv.initial : 0);
    if (!payback && i >= inv.startOffset && inv.initial > 0 && cumDelta >= 0) payback = month;
    if (balance < lowest.balance) lowest = { month, balance };
    rows.push({ month, revenue, costs, profit, baseProfit, balance, baseBalance });
  }
  return {
    rows,
    lowest,
    payback,
    monthlyLoanPayment: loanPay,
    totalProfit: rows.reduce((s, r) => s + r.profit, 0),
    totalBaseProfit: rows.reduce((s, r) => s + r.baseProfit, 0),
  };
}
