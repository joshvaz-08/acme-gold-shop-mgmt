create table if not exists records(id serial primary key,module text not null,data jsonb not null);
create index if not exists records_module on records(module,id);
create unique index if not exists inventory_tag on records((data->>'Tag')) where module='inventory';
create table if not exists audit(id serial primary key,at timestamptz default now(),who text,action text,detail jsonb);
-- immutable audit log: rows can be added, never changed or removed (SRS 4: price override, tag deletion, weight edit)
create or replace function audit_append_only() returns trigger as $f$ begin raise exception 'audit log is append-only'; end $f$ language plpgsql;
drop trigger if exists audit_rows on audit;
create trigger audit_rows before update or delete on audit for each row execute function audit_append_only();
drop trigger if exists audit_trunc on audit;
create trigger audit_trunc before truncate on audit for each statement execute function audit_append_only();
