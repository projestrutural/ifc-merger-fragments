-- IFC Merger no Supabase: links de vista (30 dias), arquivos dos modelos, apresentação ao vivo e classificações.
-- As tabelas ficam no esquema "merger", que a API não expõe: o aplicativo só usa as funções públicas daqui, e cada uma confere quem chama.
-- Quem chama tem sempre uma sessão: pessoas da equipe (e-mail e senha, incluídas em merger.equipe) ou visitantes (sessão anônima).
create schema if not exists merger;
revoke all on schema merger from public;
-- As regras do Storage e do Realtime chamam funções deste esquema; as tabelas continuam fechadas.
grant usage on schema merger to authenticated, service_role;

create table merger.config (chave text primary key, valor text not null);
insert into merger.config values
  ('dias_link', '30'), ('limite_arquivo_mb', '600'),
  ('limite_total_mb', '950'), -- o plano gratuito tem 1 GB; no Pro, aumente aqui
  ('ia_por_hora', '120');
create table merger.equipe (uid uuid primary key references auth.users (id) on delete cascade, nome text, criado timestamptz not null default now());

-- Arquivos prontos, pelo SHA-256 do conteúdo: o mesmo modelo em vários links ocupa espaço uma vez.
create table merger.arquivos (sha text primary key check (sha ~ '^[0-9a-f]{64}$'), caminho text not null unique, gz boolean not null, partes int not null, criado timestamptz not null default now());
-- Autorização de envio: cada pedido grava na própria pasta <sha>/<envio>/, então dois envios nunca se misturam.
create table merger.envios (id text not null, sha text not null, uid uuid not null, criado timestamptz not null default now(), primary key (id, sha));
create index on merger.envios (criado);

create table merger.links (codigo text primary key, apagar bytea not null, dono uuid not null, criado timestamptz not null default now(), expira timestamptz not null, pronto boolean not null default false, titulo text not null, cena jsonb not null);
create table merger.link_arquivos (link text not null references merger.links on delete cascade, sha text not null, tipo text not null, tamanho bigint not null, primary key (link, sha));
create index on merger.link_arquivos (sha);
create table merger.acessos (link text not null references merger.links on delete cascade, uid uuid not null, primary key (link, uid));
create table merger.tentativas (link text primary key references merger.links on delete cascade, n int not null, ate timestamptz);

create table merger.salas (id text primary key, link text not null references merger.links on delete cascade, pin bytea not null, dono bytea not null, expira timestamptz not null, partes jsonb not null, vista jsonb, selecao jsonb, versao int not null default 0, condutor text, visto timestamptz);
create index on merger.salas (link);
create table merger.sala_arquivos (sala text not null references merger.salas on delete cascade, sha text not null, tipo text not null, tamanho bigint not null, primary key (sala, sha));
create index on merger.sala_arquivos (sha);
create table merger.convites (sala text not null references merger.salas on delete cascade, uid uuid not null, primary key (sala, uid)); -- quem acertou o código
create table merger.membros (sala text not null references merger.salas on delete cascade, id text not null, uid uuid not null, nome text not null, anfitriao boolean not null, primary key (sala, id));

create table merger.classificacoes (nome text primary key, itens jsonb not null, uid uuid, quando timestamptz not null default now());
create table merger.uso_ia (uid uuid not null, quando timestamptz not null default now());
create index on merger.uso_ia (quando);

do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname = 'merger' loop
    execute format('alter table merger.%I enable row level security', t.tablename);
    execute format('revoke all on merger.%I from anon, authenticated', t.tablename);
  end loop;
end $$;

-- ---------------------------------------------------------------- apoio
create function merger.cfg(k text) returns bigint language sql stable set search_path = '' as $$ select valor::bigint from merger.config where chave = k $$;
create function merger.resumo(t text) returns bytea language sql immutable set search_path = '' as $$ select sha256(convert_to(t, 'UTF8')) $$;
create function merger.codigo() returns text language sql volatile set search_path = '' as $$ select replace(gen_random_uuid()::text, '-', '') $$;
/* A mensagem chega à tela; o código PTxxx vira o status HTTP. */
create function merger.erro(status int, msg text) returns void language plpgsql set search_path = '' as $$ begin raise exception using errcode = 'PT' || status, message = msg; end $$;
create function merger.eu() returns uuid language plpgsql stable set search_path = '' as $$ begin if auth.uid() is null then perform merger.erro(401, 'Sessão vencida. Recarregue a página.'); end if; return auth.uid(); end $$;
create function merger.eh_equipe() returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from merger.equipe where uid = auth.uid()) $$;
create function merger.exige_equipe() returns uuid language plpgsql stable security definer set search_path = '' as $$ begin if not merger.eh_equipe() then perform merger.erro(403, 'Entre com a conta da equipe para continuar.'); end if; return auth.uid(); end $$;

/* Para o administrador, no SQL Editor: select merger.incluir_na_equipe('pessoa@empresa.com.br', 'Nome'); a conta precisa existir em Authentication → Users. */
create function merger.incluir_na_equipe(p_email text, p_nome text default null) returns text language plpgsql security definer set search_path = '' as $$
declare u uuid; begin
  select id into u from auth.users where lower(email) = lower(trim(p_email));
  if u is null then raise exception 'Crie antes a conta % em Authentication → Users → Add user.', p_email; end if;
  insert into merger.equipe (uid, nome) values (u, p_nome) on conflict (uid) do update set nome = coalesce(excluded.nome, equipe.nome);
  return p_email || ' agora faz parte da equipe.';
end $$;

/* Lista de arquivos do pedido, conferida e sem repetição. */
create function merger.ler_lista(l jsonb) returns table (sha text, tipo text, tamanho bigint) language plpgsql stable set search_path = '' as $$
begin
  if jsonb_typeof(l) is distinct from 'array' or jsonb_array_length(l) not between 1 and 60 then perform merger.erro(400, 'Lista de arquivos inválida.'); end if;
  if exists (select 1 from jsonb_array_elements(l) x where coalesce(x->>'sha', '') !~ '^[0-9a-f]{64}$' or coalesce(x->>'tipo', '') not in ('ifc', 'frag', 'meta') or jsonb_typeof(x->'tamanho') is distinct from 'number' or (x->>'tamanho')::numeric not between 1 and 1e12) then perform merger.erro(400, 'Lista de arquivos inválida.'); end if;
  if exists (select 1 from jsonb_array_elements(l) x where (x->>'tamanho')::numeric > merger.cfg('limite_arquivo_mb') * 1048576) then perform merger.erro(413, format('Um dos modelos passa do limite de %s MB.', merger.cfg('limite_arquivo_mb'))); end if;
  return query select distinct on (x->>'sha') x->>'sha', x->>'tipo', (x->>'tamanho')::numeric::bigint from jsonb_array_elements(l) x;
end $$;
/* Só as partes conhecidas, e cada modelo aponta para arquivos permitidos. */
create function merger.ler_partes(v jsonb, permitidos text[]) returns jsonb language plpgsql stable set search_path = '' as $$
declare r jsonb; t jsonb; begin
  if jsonb_typeof(v) is distinct from 'object' then perform merger.erro(400, 'A cena veio vazia ou inválida.'); end if;
  if v ? 'modelos' then
    if jsonb_typeof(v->'modelos') <> 'array' or jsonb_array_length(v->'modelos') not between 1 and 20 then perform merger.erro(400, 'São aceitos de 1 a 20 modelos por link.'); end if;
    if exists (select 1 from jsonb_array_elements(v->'modelos') m where m->>'sha' is null or m->>'frag' is null or not (m->>'sha' = any (permitidos)) or not (m->>'frag' = any (permitidos)) or not coalesce(m->>'meta' = any (permitidos), true)) then perform merger.erro(400, 'A cena cita um arquivo que não foi enviado.'); end if;
  end if;
  t := v->'tour';
  if t is not null and t <> 'null'::jsonb then
    if jsonb_typeof(t) <> 'object' or coalesce(t->>'id', '') !~ '^[A-Za-z0-9_-]{4,40}$' or jsonb_typeof(t->'modelos') is distinct from 'array' or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(t->'modelos') = 'array' then t->'modelos' else '[]' end) m where m->>'sha' is null or not (m->>'sha' = any (permitidos))) then perform merger.erro(400, 'O Tour virtual cita um modelo que não foi enviado.'); end if;
  end if;
  select coalesce(jsonb_object_agg(key, value), '{}') into r from jsonb_each(v) where key in ('modelos', 'corte', 'rascunhos', 'geo', 'pareceres', 'tint', 'nivel', 'texturas', 'chao', 'tour');
  return r;
end $$;
create function merger.ocupado() returns bigint language sql stable security definer set search_path = '' as $$ select coalesce(sum((metadata->>'size')::bigint), 0)::bigint from storage.objects where bucket_id = 'modelos' $$;
/* Autoriza o envio do que ainda não está guardado. */
create function merger.preparar(l jsonb, quem uuid) returns jsonb language plpgsql set search_path = '' as $$
declare e text := merger.codigo(); f text[]; novo bigint; begin
  select array_agg(x.sha), sum(case when x.tipo = 'frag' then x.tamanho else x.tamanho / 4 end) into f, novo from merger.ler_lista(l) x where not exists (select 1 from merger.arquivos a where a.sha = x.sha);
  if f is null then return jsonb_build_object('envio', e, 'faltam', '[]'::jsonb); end if;
  if merger.ocupado() + novo > merger.cfg('limite_total_mb') * 1048576 then perform merger.erro(507, 'O armazenamento na nuvem está cheio. Apague links antigos e tente de novo.'); end if;
  insert into merger.envios (id, sha, uid) select e, unnest(f), quem;
  return jsonb_build_object('envio', e, 'faltam', to_jsonb(f));
end $$;

-- Até a parte 3 liberar cada função, ninguém de fora chama nada.
revoke execute on all functions in schema merger from public, anon, authenticated;
