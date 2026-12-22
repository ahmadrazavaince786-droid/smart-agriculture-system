begin;
create table public.farm_profiles (
  owner uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  village text, acres numeric(10,2) check (acres > 0)
);
create table public.farm_fields (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  crop text not null check (length(trim(crop)) > 0),
  field text not null check (length(trim(field)) > 0),
  acres numeric(10,2) not null check (acres > 0),
  planted date not null, harvested date check (harvested >= planted),
  unique (owner,id), unique (owner,crop,field,planted)
);
create table public.farm_entries (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  planting uuid not null, day date not null,
  category text not null check (length(trim(category)) > 0),
  amount numeric(13,2) not null check (amount > 0), note text,
  foreign key (owner,planting) references public.farm_fields(owner,id) on delete restrict
);
create table public.farm_bills (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  month date not null check (extract(day from month)=1),
  units numeric(9,2) not null check (units >= 0),
  rate numeric(9,2) not null check (rate > 0),
  total numeric generated always as (round(units*rate,2)) stored,
  unique(owner,month)
);
create index farm_entries_by_planting on public.farm_entries(owner,planting);
do $$
declare t text;
begin
  foreach t in array array['farm_profiles','farm_fields','farm_entries','farm_bills'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select,insert,update,delete on public.%I to authenticated',t);
    execute format('create policy own_records on public.%I for all to authenticated
      using (owner = (select auth.uid())) with check (owner = (select auth.uid()))',t);
  end loop;
end $$;
commit;
