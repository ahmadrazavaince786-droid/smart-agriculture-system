begin;
-- Serialize planting changes for one farmer on their profile row. Run
-- with the caller's existing row policies, including for profile upserts.
create or replace function public.check_farm_acres() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  capacity numeric;
  peak numeric;
  starts date;
  ends date;
begin
  if tg_table_name = 'farm_fields' then
    select acres into capacity from public.farm_profiles where owner=new.owner for update;
    if capacity is null then
      raise exception 'Set total farm acres in Profile before adding plantings.';
    end if;
    starts := new.planted;
    ends := new.harvested;
    -- Permit gradual corrections of older overbooked plantings.
    if tg_op='UPDATE' and new.owner=old.owner and new.planted>=old.planted
       and coalesce(new.harvested,'infinity'::date)<=coalesce(old.harvested,'infinity'::date)
       and new.acres<=old.acres and (new.acres<old.acres or new.planted>old.planted
         or new.harvested is distinct from old.harvested) then return new; end if;
  else
    capacity := new.acres;
    -- Older farms may have planted before a size was recorded. Let them
    -- establish the first limit, then correct any pre-existing overage.
    if (tg_op='INSERT' or old.acres is null) and capacity>0 and capacity<>'NaN'::numeric then
      return new;
    end if;
    if capacity is null and not exists(select 1 from public.farm_fields where owner=new.owner)
      then return new; end if;
  end if;
  if capacity is null or capacity='NaN'::numeric or new.acres='NaN'::numeric then
    raise exception 'Enter valid farm and planting acres.';
  end if;
  -- Harvest day still occupies the land. Group changes on the same day.
  with changes as (
    select v.day, v.delta from public.farm_fields f
    cross join lateral (values (greatest(f.planted,starts), f.acres),
                               (f.harvested+1, -f.acres)) v(day,delta)
    where f.owner=new.owner and v.day is not null
      and (starts is null or f.harvested is null or f.harvested>=starts)
      and (ends is null or f.planted<=ends)
  ), usage_by_day as (
    select sum(sum(delta)) over(order by day) as used from changes group by day
  )
  select max(used) into peak from usage_by_day;
  if peak>capacity then
    raise exception 'Overlapping plantings use % acres. Farm limit is % acres.',peak,capacity;
  end if;
  return new;
end $$;
create or replace trigger check_planting_area after insert or update on public.farm_fields
  for each row execute function public.check_farm_acres();
create or replace trigger check_profile_area after insert or update on public.farm_profiles
  for each row execute function public.check_farm_acres();
commit;
