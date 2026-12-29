-- Só para testes em um Postgres comum: o mínimo do que o Supabase já traz (papéis, auth, storage, realtime).
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
create schema auth; create schema storage; create schema realtime;
grant usage on schema auth, storage, realtime, public to anon, authenticated, service_role;
create table auth.users (last_sign_in_at timestamptz, id uuid primary key default gen_random_uuid(), email text, senha text, is_anonymous boolean not null default false, created_at timestamptz not null default now(), email_confirmed_at timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets, name text, metadata jsonb, owner_id text default auth.uid()::text, created_at timestamptz default now(), unique (bucket_id, name));
alter table storage.objects enable row level security; grant select, insert, update, delete on storage.objects to authenticated, anon;
create table realtime.messages (id bigserial, topic text, extension text, event text, payload jsonb, private boolean, inserted_at timestamptz default now());
alter table realtime.messages enable row level security; grant select, insert on realtime.messages to authenticated, anon; grant usage on sequence realtime.messages_id_seq to authenticated, anon;
create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql security definer as $$ insert into realtime.messages (topic, extension, event, payload, private) values (topic, 'broadcast', event, payload, private); select pg_notify('realtime', '') $$;
