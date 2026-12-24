-- Financial statements (決算書): one row per fiscal year. Only the standard totals of the P&L and
-- balance sheet and the SG&A breakdown are stored; 内訳書 (which name people and companies) are not.

create table public.financial_statements (
  fy integer primary key,            -- start year of the fiscal year (2025 = 2025-07〜2026-06)
  period integer,                    -- 第N期
  date_from date not null,
  date_to date not null,
  pl jsonb not null default '{}',
  bs jsonb not null default '{}',
  sga jsonb not null default '{}',
  source_file text,
  imported_at timestamptz not null default now()
);

alter table public.financial_statements enable row level security;
create policy "members read statements" on public.financial_statements for select to authenticated using (public.is_member());
