begin;
alter table public.farm_fields add column if not exists variety text not null default '';
create unique index if not exists farm_planting_variety
  on public.farm_fields(owner,crop,field,planted,variety);
alter table public.farm_fields drop constraint if exists farm_fields_owner_crop_field_planted_key;

-- Both parts of the key are checked, so a bill cannot target another farm.
alter table public.farm_bills add column if not exists planting uuid;
alter table public.farm_bills add column if not exists separate boolean not null default false;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.farm_bills'::regclass
                 and conname='farm_bill_planting') then
    alter table public.farm_bills add constraint farm_bill_planting
      foreign key(owner,planting) references public.farm_fields(owner,id) on delete restrict,
      add constraint farm_bill_assignment check (not separate or planting is null);
  end if;
end $$;
notify pgrst, 'reload schema';
commit;
