-- Link de download de um arquivo (o IFC gerado ou o pacote .zip com rascunhos), para o "Enviar…" quando o aparelho não
-- consegue compartilhar o arquivo direto. Mesmo prazo e mesmas regras dos outros links; a cena leva só "arquivo".

create or replace function merger.ler_lista(l jsonb) returns table (sha text, tipo text, tamanho bigint) language plpgsql stable set search_path = '' as $$
begin
  if jsonb_typeof(l) is distinct from 'array' or jsonb_array_length(l) not between 1 and 60 then perform merger.erro(400, 'Lista de arquivos inválida.'); end if;
  if exists (select 1 from jsonb_array_elements(l) x where coalesce(x->>'sha', '') !~ '^[0-9a-f]{64}$' or coalesce(x->>'tipo', '') not in ('ifc', 'frag', 'meta', 'zip') or jsonb_typeof(x->'tamanho') is distinct from 'number' or (x->>'tamanho')::numeric not between 1 and 1e12) then perform merger.erro(400, 'Lista de arquivos inválida.'); end if;
  if exists (select 1 from jsonb_array_elements(l) x where (x->>'tamanho')::numeric > merger.cfg('limite_arquivo_mb') * 1048576) then perform merger.erro(413, format('Um dos modelos passa do limite de %s MB.', merger.cfg('limite_arquivo_mb'))); end if;
  return query select distinct on (x->>'sha') x->>'sha', x->>'tipo', (x->>'tamanho')::numeric::bigint from jsonb_array_elements(l) x;
end $$;

create or replace function merger.ler_partes(v jsonb, permitidos text[]) returns jsonb language plpgsql stable set search_path = '' as $$
declare r jsonb; t jsonb; a jsonb; begin
  if jsonb_typeof(v) is distinct from 'object' then perform merger.erro(400, 'A cena veio vazia ou inválida.'); end if;
  if v ? 'modelos' then
    if jsonb_typeof(v->'modelos') <> 'array' or jsonb_array_length(v->'modelos') not between 1 and 20 then perform merger.erro(400, 'São aceitos de 1 a 20 modelos por link.'); end if;
    if exists (select 1 from jsonb_array_elements(v->'modelos') m where m->>'sha' is null or m->>'frag' is null or not (m->>'sha' = any (permitidos)) or not (m->>'frag' = any (permitidos)) or not coalesce(m->>'meta' = any (permitidos), true)) then perform merger.erro(400, 'A cena cita um arquivo que não foi enviado.'); end if;
  end if;
  t := v->'tour';
  if t is not null and t <> 'null'::jsonb then
    if jsonb_typeof(t) <> 'object' or coalesce(t->>'id', '') !~ '^[A-Za-z0-9_-]{4,40}$' or jsonb_typeof(t->'modelos') is distinct from 'array' or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(t->'modelos') = 'array' then t->'modelos' else '[]' end) m where m->>'sha' is null or not (m->>'sha' = any (permitidos))) then perform merger.erro(400, 'O Tour virtual cita um modelo que não foi enviado.'); end if;
  end if;
  a := v->'arquivo';
  if a is not null then
    if v ? 'modelos' or jsonb_typeof(a) <> 'object' or not coalesce(a->>'sha' = any (permitidos), false) or coalesce(trim(a->>'nome'), '') = '' or length(a->>'nome') > 200 or a->>'nome' ~ '[/\\]' then perform merger.erro(400, 'O arquivo do link veio inválido.'); end if;
    a := jsonb_build_object('sha', a->>'sha', 'nome', trim(a->>'nome'));
  end if;
  select coalesce(jsonb_object_agg(key, value), '{}') into r from jsonb_each(v) where key in ('modelos', 'corte', 'rascunhos', 'geo', 'pareceres', 'tint', 'nivel', 'texturas', 'chao', 'tour');
  if a is not null then r := jsonb_build_object('arquivo', a); end if;
  return r;
end $$;

create or replace function public.criar_link(p_titulo text, p_arquivos jsonb, p_cena jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare quem uuid := merger.exige_equipe(); c text := merger.codigo(); chave text := merger.codigo(); cena jsonb; r jsonb; vence timestamptz := now() + make_interval(days => merger.cfg('dias_link')::int); begin
  cena := merger.ler_partes(p_cena, array(select sha from merger.ler_lista(p_arquivos)));
  if not (cena ? 'modelos' or cena ? 'arquivo') then perform merger.erro(400, 'A cena veio vazia ou inválida.'); end if;
  if cena ? 'arquivo' and jsonb_array_length(p_arquivos) <> 1 then perform merger.erro(400, 'O link de download leva um arquivo só.'); end if;
  r := merger.preparar(p_arquivos, quem);
  insert into merger.links (codigo, apagar, dono, expira, titulo, cena) values (c, merger.resumo(chave), quem, vence, coalesce(nullif(left(trim(p_titulo), 200), ''), 'Projeto'),
    case when cena ? 'arquivo' then cena else cena || jsonb_build_object('vista', p_cena->'vista') end);
  insert into merger.link_arquivos select c, x.* from merger.ler_lista(p_arquivos) x;
  return r || jsonb_build_object('codigo', c, 'apagar', chave, 'expira', vence);
end $$;

-- Quem abre um link com apresentação em andamento já recebe o pedido do código de acesso.
create or replace function public.abrir_link(p_codigo text) returns jsonb language plpgsql security definer set search_path = '' as $$ declare l merger.links := merger.pronto(p_codigo); begin
  insert into merger.acessos values (p_codigo, merger.eu()) on conflict do nothing;
  return jsonb_build_object('titulo', l.titulo, 'expira', l.expira, 'cena', l.cena, 'aoVivo', exists (select 1 from merger.salas s where s.link = p_codigo and s.expira > now()));
end $$;
