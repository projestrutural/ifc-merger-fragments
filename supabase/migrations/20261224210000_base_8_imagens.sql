-- Imagens realistas do Tour virtual por e-mail (Premium). O tour guarda os melhores momentos do passeio; quem tem o recurso pede as imagens;
-- um computador do escritório ou da nuvem (pasta imagens/ do repositório) pega o pedido, calcula no Blender e envia o e-mail.
-- O computador entra com uma conta própria, autorizada com merger.autorizar_computador('conta@exemplo.com'): não precisa da chave secreta.
insert into merger.config values ('imagens_por_mes', '10'), ('imagens_mb', '48'), ('imagens_fila_mb', '400') on conflict (chave) do nothing;
insert into storage.buckets (id, name, public, file_size_limit) values ('imagens', 'imagens', false, 50331648) on conflict (id) do nothing;

alter table merger.contas add column imagens boolean not null default false;
comment on column merger.contas.imagens is 'Premium: pode pedir imagens realistas do Tour virtual por e-mail.';
create or replace function merger.tem_recurso(r text) returns boolean language sql stable security definer set search_path = '' as $$
  select merger.eh_equipe() or coalesce((select case r when 'ifc' then c.incluir_ifc when 'unreal' then c.unreal when 'imagens' then c.imagens end from merger.contas c where c.uid = auth.uid()), false) $$;
drop function merger.liberar_premium(text, boolean, boolean);
/* Para o administrador, no SQL Editor. Sem dizer quais, libera todos; false retira. */
create function merger.liberar_premium(p_email text, p_ifc boolean default true, p_unreal boolean default true, p_imagens boolean default true) returns text language plpgsql security definer set search_path = '' as $$ declare c merger.contas; begin
  update merger.contas set incluir_ifc = p_ifc, unreal = p_unreal, imagens = p_imagens where lower(email) = lower(trim(p_email)) returning * into c;
  if c.uid is null then raise exception 'Não há conta com o e-mail %.', p_email; end if;
  return format('%s: IFC no link %s; Unreal Engine %s; imagens por e-mail %s.', c.email, case when c.incluir_ifc then 'liberado' else 'bloqueado' end, case when c.unreal then 'liberado' else 'bloqueado' end, case when c.imagens then 'liberado' else 'bloqueado' end);
end $$;
create or replace function public.minha_conta() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('equipe', merger.eh_equipe(), 'diasLink', merger.cfg('dias_link'), 'limiteArquivoMB', merger.cfg('limite_arquivo_mb'), 'email', (select email from auth.users where id = auth.uid()),
    'limiteLinks', case when not merger.eh_equipe() then coalesce((select limite_links from merger.contas where uid = auth.uid()), merger.cfg('links_por_conta')) end,
    'linksCriados', coalesce((select links_criados from merger.contas where uid = auth.uid()), 0),
    'recursos', jsonb_build_object('ifc', merger.tem_recurso('ifc'), 'unreal', merger.tem_recurso('unreal'), 'imagens', merger.tem_recurso('imagens'))) $$;

create table merger.computadores (uid uuid primary key references auth.users (id) on delete cascade, nome text, visto timestamptz, criado timestamptz not null default now());
create table merger.pedidos (
  id text primary key, uid uuid not null references auth.users (id) on delete cascade, email text not null, titulo text not null, link text, vistas int not null, tamanho bigint not null,
  estado text not null default 'enviando' check (estado in ('enviando', 'fila', 'fazendo', 'pronto', 'falhou')), tentativas int not null default 0, erro text,
  criado timestamptz not null default now(), inicio timestamptz, fim timestamptz);
create index on merger.pedidos (estado, criado); create index on merger.pedidos (uid, criado);
alter table merger.computadores enable row level security; alter table merger.pedidos enable row level security; revoke all on merger.computadores, merger.pedidos from public, anon, authenticated;

/* Para o administrador, no SQL Editor. */
create function merger.autorizar_computador(p_email text, p_nome text default null) returns text language plpgsql security definer set search_path = '' as $$ declare u uuid; begin
  select id into u from auth.users where lower(email) = lower(trim(p_email)); if u is null then raise exception 'Não há conta com o e-mail %.', p_email; end if;
  insert into merger.computadores (uid, nome) values (u, p_nome) on conflict (uid) do update set nome = coalesce(excluded.nome, computadores.nome); return format('%s pode calcular imagens.', p_email);
end $$;
create function merger.eh_computador() returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from merger.computadores where uid = auth.uid()) $$;

/* O endereço é sempre o da conta, já confirmado: ninguém pede imagens em nome de outra pessoa. */
create function public.pedir_imagens(p_titulo text, p_vistas int, p_tamanho bigint, p_link text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare quem uuid := merger.exige_conta(); n text := merger.codigo(); e text; begin
  if not merger.tem_recurso('imagens') then perform merger.erro(403, 'Receber imagens por e-mail é um recurso Premium. Peça a liberação ao administrador.'); end if;
  if p_vistas is null or p_vistas not between 1 and 12 then perform merger.erro(400, 'Escolha de 1 a 12 momentos.'); end if;
  if p_tamanho is null or p_tamanho < 1 or p_tamanho > merger.cfg('imagens_mb') * 1048576 then perform merger.erro(413, format('A cena passa de %s MB. Desligue algum modelo e tente de novo.', merger.cfg('imagens_mb'))); end if;
  if p_link is not null and p_link !~ '^[0-9a-f]{32}$' then perform merger.erro(400, 'O link do pedido veio inválido.'); end if;
  perform pg_advisory_xact_lock(hashtext('pedido ' || quem::text));
  delete from merger.pedidos where uid = quem and estado = 'enviando';
  if exists (select 1 from merger.pedidos where uid = quem and estado in ('fila', 'fazendo')) then perform merger.erro(409, 'Você já tem um pedido em andamento. Espere o e-mail dele chegar.'); end if;
  if not merger.eh_equipe() and (select count(*) from merger.pedidos where uid = quem and estado <> 'falhou' and criado > now() - interval '30 days') >= merger.cfg('imagens_por_mes') then perform merger.erro(409, format('Sua conta já fez os %s pedidos dos últimos 30 dias.', merger.cfg('imagens_por_mes'))); end if;
  if (select coalesce(sum(tamanho), 0) from merger.pedidos where estado in ('enviando', 'fila', 'fazendo')) + p_tamanho > merger.cfg('imagens_fila_mb') * 1048576 then perform merger.erro(507, 'Há muitos pedidos na fila agora. Tente de novo mais tarde.'); end if;
  select email into e from auth.users where id = quem;
  insert into merger.pedidos (id, uid, email, titulo, link, vistas, tamanho) values (n, quem, e, coalesce(nullif(left(trim(p_titulo), 200), ''), 'Projeto'), p_link, p_vistas, p_tamanho);
  return jsonb_build_object('id', n, 'arquivo', n || '/cena', 'email', e);
end $$;
create function public.confirmar_imagens(p_id text) returns void language plpgsql security definer set search_path = '' as $$ begin
  if not exists (select 1 from storage.objects where bucket_id = 'imagens' and name = p_id || '/cena') then perform merger.erro(409, 'A cena não chegou inteira. Tente de novo.'); end if;
  update merger.pedidos set estado = 'fila' where id = p_id and uid = merger.eu() and estado = 'enviando'; if not found then perform merger.erro(404, 'Pedido não encontrado.'); end if;
end $$;

-- ---------------------------------------------------------------- só para o computador
/* Entrega um pedido por vez. Um que ficou 6 horas sem resposta volta para a fila; depois de 3 tentativas, desiste. `apagar` = arquivos sem uso. */
create function public.pegar_imagens() returns jsonb language plpgsql security definer set search_path = '' as $$ declare p merger.pedidos; lixo jsonb; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.computadores set visto = now() where uid = auth.uid();
  delete from merger.pedidos where estado = 'enviando' and criado < now() - interval '1 day'; delete from merger.pedidos where estado in ('pronto', 'falhou') and criado < now() - interval '90 days';
  update merger.pedidos set estado = 'falhou', erro = coalesce(erro, 'sem resposta'), fim = now() where estado = 'fazendo' and inicio < now() - interval '6 hours' and tentativas >= 3;
  select coalesce(jsonb_agg(o.name), '[]') into lixo from storage.objects o where o.bucket_id = 'imagens' and not exists (select 1 from merger.pedidos q where q.id = split_part(o.name, '/', 1) and q.estado in ('enviando', 'fila', 'fazendo'));
  select * into p from merger.pedidos where estado = 'fila' or (estado = 'fazendo' and inicio < now() - interval '6 hours') order by criado limit 1 for update skip locked;
  if p.id is null then return jsonb_build_object('pedido', null, 'apagar', lixo); end if;
  update merger.pedidos set estado = 'fazendo', inicio = now(), tentativas = tentativas + 1 where id = p.id;
  return jsonb_build_object('pedido', jsonb_build_object('id', p.id, 'email', p.email, 'titulo', p.titulo, 'link', p.link, 'vistas', p.vistas, 'tentativa', p.tentativas + 1, 'arquivo', p.id || '/cena'), 'apagar', lixo);
end $$;
create function public.terminar_imagens(p_id text, p_ok boolean, p_erro text default null) returns text language plpgsql security definer set search_path = '' as $$ declare e text; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.pedidos set estado = case when p_ok then 'pronto' when tentativas >= 3 then 'falhou' else 'fila' end, erro = case when p_ok then null else left(p_erro, 500) end, fim = now() where id = p_id and estado = 'fazendo' returning estado into e; return e;
end $$;

create function merger.meu_pedido(nome text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from merger.pedidos p where nome = p.id || '/cena' and p.uid = auth.uid() and p.estado = 'enviando') $$;
create policy "merger: enviar a cena das imagens" on storage.objects for insert to authenticated with check (bucket_id = 'imagens' and merger.meu_pedido(name));
create policy "merger: computador lê a cena" on storage.objects for select to authenticated using (bucket_id = 'imagens' and merger.eh_computador());
create policy "merger: computador apaga a cena" on storage.objects for delete to authenticated using (bucket_id = 'imagens' and merger.eh_computador());

revoke execute on function merger.tem_recurso(text), merger.liberar_premium(text, boolean, boolean, boolean), merger.autorizar_computador(text, text), merger.eh_computador(), merger.meu_pedido(text) from public, anon, authenticated;
grant execute on function merger.eh_computador(), merger.meu_pedido(text) to authenticated;
do $$ declare f text; begin foreach f in array array['pedir_imagens(text, int, bigint, text)', 'confirmar_imagens(text)', 'pegar_imagens()', 'terminar_imagens(text, boolean, text)'] loop
  execute 'revoke execute on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop; end $$;
