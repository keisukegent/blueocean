-- Bank account transactions for cash-flow analysis and simulations.
-- The description (摘要) is intentionally NOT stored: it holds the names of people paid.

create table public.bank_transactions (
  id bigserial primary key,
  date date not null,
  time text,
  direction text not null check (direction in ('in', 'out')),
  amount numeric not null check (amount >= 0),
  balance numeric,
  category text not null default '',
  dedupe_key text not null unique,
  source_file text,
  imported_at timestamptz not null default now()
);
create index bank_transactions_date_idx on public.bank_transactions (date);

-- Which analysis group each bank category (分類) belongs to. Editable on the data page.
create table public.bank_category_groups (
  category text primary key,
  grp text not null check (grp in ('revenue', 'owner', 'variable', 'payroll', 'fixed', 'loan', 'other', 'excluded')),
  updated_at timestamptz not null default now()
);

alter table public.bank_transactions enable row level security;
alter table public.bank_category_groups enable row level security;

create policy "members read bank" on public.bank_transactions for select to authenticated using (public.is_member());
create policy "members read bank groups" on public.bank_category_groups for select to authenticated using (public.is_member());
create policy "members set bank groups" on public.bank_category_groups for insert to authenticated with check (public.is_member());
create policy "members change bank groups" on public.bank_category_groups for update to authenticated
  using (public.is_member()) with check (public.is_member());
