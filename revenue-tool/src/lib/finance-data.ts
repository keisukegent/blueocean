import "server-only";
import { cache } from "react";
import { fetchAll } from "./data";
import { todayJST } from "./dates";
import { demoBank } from "./demo";
import { isDemo } from "./env";
import { defaultGroup, type BankGroup, type BankRow } from "./finance";
import { createUserClient } from "./supabase/server";

export interface FinanceData {
  rows: BankRow[];
  /** Saved group per category; categories not saved use defaultGroup(). */
  saved: Record<string, BankGroup>;
}

export const getFinance = cache(async (): Promise<FinanceData> => {
  if (isDemo()) return { rows: demoBank(todayJST()), saved: {} };
  const client = await createUserClient();
  const [rows, groups] = await Promise.all([
    fetchAll<{ date: string; time: string | null; direction: "in" | "out"; amount: number; balance: number | null; category: string }>(
      client, "bank_transactions", "date,time,direction,amount,balance,category", (q) => q.order("date").order("id")),
    fetchAll<{ category: string; grp: BankGroup }>(client, "bank_category_groups", "category,grp"),
  ]);
  return {
    rows: rows.map((r) => ({ ...r, amount: Number(r.amount), balance: r.balance == null ? null : Number(r.balance) })),
    saved: Object.fromEntries(groups.map((g) => [g.category, g.grp])),
  };
});

export const groupResolver = (saved: Record<string, BankGroup>) => (category: string): BankGroup =>
  saved[category] ?? defaultGroup(category);
