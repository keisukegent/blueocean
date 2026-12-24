export const yen = (n: number | null | undefined) => {
  if (n == null) return "—";
  const r = Math.round(n);
  return r < 0 ? `−¥${(-r).toLocaleString("ja-JP")}` : `¥${(r === 0 ? 0 : r).toLocaleString("ja-JP")}`;
};

export const yenShort = (n: number | null | undefined) => {
  if (n == null) return "—";
  if (Math.abs(n) >= 1_000_000) return `¥${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 10_000) return `¥${(n / 1000).toFixed(0)}k`;
  return yen(n);
};

export const pct = (n: number | null | undefined, digits = 1) => (n == null ? "—" : `${(n * 100).toFixed(digits)}%`);

/** Signed change, e.g. +12.4% */
export const signedPct = (n: number | null | undefined, digits = 1) =>
  n == null ? "—" : `${n >= 0 ? "+" : "−"}${Math.abs(n * 100).toFixed(digits)}%`;

/** Signed percentage-point change for rates, e.g. +3.1pt */
export const signedPt = (a: number | null | undefined, b: number | null | undefined) =>
  a == null || b == null ? "—" : `${a - b >= 0 ? "+" : "−"}${Math.abs((a - b) * 100).toFixed(1)}pt`;

export const tone = (n: number | null | undefined) =>
  n == null ? "text-muted" : n >= 0 ? "text-good" : "text-bad";

export const monthJa = (m: string) => `${Number(m.slice(0, 4))}年${Number(m.slice(5, 7))}月`;
