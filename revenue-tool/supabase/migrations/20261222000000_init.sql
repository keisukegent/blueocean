-- BlueOcean revenue tool: initial schema.
-- Guest names and free-text notes are intentionally NOT stored.

create extension if not exists pgcrypto;

-- People allowed to use the tool (matched against the logged-in user's email).
create table public.app_members (
  email text primary key,
  created_at timestamptz not null default now()
);

create or replace function public.is_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.app_members
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  property_name text not null,
  room_name text not null,
  label text not null,
  beds24_property_id integer,
  beds24_room_id integer unique,
  active_from date,
  min_price integer check (min_price is null or min_price > 0),
  max_price integer check (max_price is null or max_price > 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (property_name, room_name)
);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('beds24', 'report5')),
  external_ref text not null,
  room_id uuid not null references public.rooms (id) on delete cascade,
  status text not null check (status in ('confirmed', 'cancelled', 'other')),
  check_in date not null,
  check_out date not null check (check_out > check_in),
  adults integer not null default 0,
  children integer not null default 0,
  price numeric(12, 0) not null default 0,
  fee numeric(12, 0) not null default 0,
  channel text not null default '',
  booked_at timestamptz,
  is_block boolean not null default false,
  imported_at timestamptz not null default now(),
  unique (source, external_ref, room_id)
);
create index bookings_check_in_idx on public.bookings (check_in);
create index bookings_room_idx on public.bookings (room_id, check_in);

-- Current daily prices pulled from Beds24.
create table public.room_prices (
  room_id uuid not null references public.rooms (id) on delete cascade,
  date date not null,
  price numeric(12, 0),
  available boolean,
  synced_at timestamptz not null default now(),
  primary key (room_id, date)
);

-- A set of price changes approved in the calendar. Applied to Beds24 later by `npm run apply`.
create table public.price_batches (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by_email text,
  status text not null default 'approved'
    check (status in ('approved', 'applied', 'partially_applied', 'failed', 'cancelled')),
  applied_at timestamptz,
  note text
);

create table public.price_changes (
  id bigserial primary key,
  batch_id uuid not null references public.price_batches (id) on delete cascade,
  room_id uuid not null references public.rooms (id) on delete cascade,
  date date not null,
  current_price numeric(12, 0),
  recommended_price numeric(12, 0) not null,
  approved_price numeric(12, 0) not null check (approved_price > 0),
  status text not null default 'pending' check (status in ('pending', 'applied', 'failed', 'skipped')),
  error text,
  unique (batch_id, room_id, date)
);

create table public.sync_runs (
  id bigserial primary key,
  kind text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  message text,
  stats jsonb
);

-- Row level security: members can read everything; writes go through the server
-- (service role) except room price settings and approving price batches.
alter table public.app_members enable row level security;
alter table public.rooms enable row level security;
alter table public.bookings enable row level security;
alter table public.room_prices enable row level security;
alter table public.price_batches enable row level security;
alter table public.price_changes enable row level security;
alter table public.sync_runs enable row level security;

create policy "members read own membership" on public.app_members
  for select to authenticated using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));

create policy "members read rooms" on public.rooms for select to authenticated using (public.is_member());
create policy "members update room settings" on public.rooms for update to authenticated
  using (public.is_member()) with check (public.is_member());
create policy "members read bookings" on public.bookings for select to authenticated using (public.is_member());
create policy "members read prices" on public.room_prices for select to authenticated using (public.is_member());
create policy "members read batches" on public.price_batches for select to authenticated using (public.is_member());
create policy "members create batches" on public.price_batches for insert to authenticated
  with check (public.is_member() and status = 'approved');
create policy "members cancel batches" on public.price_batches for update to authenticated
  using (public.is_member() and status = 'approved') with check (public.is_member() and status in ('approved', 'cancelled'));
create policy "members read changes" on public.price_changes for select to authenticated using (public.is_member());
create policy "members create changes" on public.price_changes for insert to authenticated
  with check (public.is_member() and status = 'pending');
create policy "members read sync runs" on public.sync_runs for select to authenticated using (public.is_member());
