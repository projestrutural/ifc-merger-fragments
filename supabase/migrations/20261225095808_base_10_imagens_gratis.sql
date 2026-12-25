-- Imagens realistas liberadas para toda conta confirmada, enquanto merger.config imagens_gratis = 1. Com 0, voltam a depender de contas.imagens.
insert into merger.config values ('imagens_gratis', '1') on conflict (chave) do update set valor = '1';
create or replace function merger.tem_recurso(r text) returns boolean language sql stable security definer set search_path = '' as $$
  select merger.eh_equipe() or coalesce((select case r when 'ifc' then c.incluir_ifc when 'unreal' then c.unreal when 'imagens' then c.imagens end from merger.contas c where c.uid = auth.uid()), false)
    or (r = 'imagens' and coalesce(merger.cfg('imagens_gratis'), 0) = 1 and exists (select 1 from auth.users u where u.id = auth.uid() and u.email is not null and u.email_confirmed_at is not null and not coalesce(u.is_anonymous, false))) $$;
/* Quem envia concorda que as imagens não são privadas e podem ser usadas na divulgação do aplicativo (texto em src/server/about-photos.tsx); fica a data. */
alter table merger.pedidos add column aceite timestamptz;
drop function public.pedir_imagens(text, int, bigint, text);
create function public.pedir_imagens(p_titulo text, p_vistas int, p_tamanho bigint, p_link text default null, p_aceite boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare quem uuid := merger.exige_conta(); n text := merger.codigo(); e text; begin
  if not merger.tem_recurso('imagens') then perform merger.erro(403, 'Receber imagens por e-mail é um recurso Premium. Peça a liberação ao administrador.'); end if;
  if p_vistas is null or p_vistas not between 1 and 24 then perform merger.erro(400, 'Escolha de 1 a 24 imagens.'); end if;
  if p_aceite is not true then perform merger.erro(400, 'Para enviar, é preciso concordar que as imagens não são privadas e podem ser usadas na divulgação do aplicativo. Recarregue a página e tente de novo.'); end if;
  if p_tamanho is null or p_tamanho < 1 or p_tamanho > merger.cfg('imagens_mb') * 1048576 then perform merger.erro(413, format('A cena passa de %s MB. Desligue algum modelo e tente de novo.', merger.cfg('imagens_mb'))); end if;
  if p_link is not null and p_link !~ '^[0-9a-f]{32}$' then perform merger.erro(400, 'O link do pedido veio inválido.'); end if;
  perform pg_advisory_xact_lock(hashtext('pedido ' || quem::text));
  delete from merger.pedidos where uid = quem and estado = 'enviando';
  if exists (select 1 from merger.pedidos where uid = quem and estado in ('fila', 'fazendo')) then perform merger.erro(409, 'Você já tem um pedido em andamento. Espere o e-mail dele chegar.'); end if;
  if not merger.eh_equipe() and (select count(*) from merger.pedidos where uid = quem and estado <> 'falhou' and criado > now() - interval '30 days') >= merger.cfg('imagens_por_mes') then perform merger.erro(409, format('Sua conta já fez os %s pedidos dos últimos 30 dias.', merger.cfg('imagens_por_mes'))); end if;
  if (select coalesce(sum(tamanho), 0) from merger.pedidos where estado in ('enviando', 'fila', 'fazendo')) + p_tamanho > merger.cfg('imagens_fila_mb') * 1048576 then perform merger.erro(507, 'Há muitos pedidos na fila agora. Tente de novo mais tarde.'); end if;
  select email into e from auth.users where id = quem;
  insert into merger.pedidos (id, uid, email, titulo, link, vistas, tamanho, largura, aceite) values (n, quem, e, coalesce(nullif(left(trim(p_titulo), 200), ''), 'Projeto'), p_link, p_vistas, p_tamanho, merger.largura_da_conta(quem), now());
  return jsonb_build_object('id', n, 'arquivo', n || '/cena', 'email', e);
end $$;
revoke execute on function public.pedir_imagens(text, int, bigint, text, boolean) from public, anon; grant execute on function public.pedir_imagens(text, int, bigint, text, boolean) to authenticated;

/* Numeração das imagens de cada conta: a próxima é sempre imagens_prontas + 1 (há um pedido por vez). Também diz quantas a pessoa já processou. */
alter table merger.contas add column imagens_prontas int not null default 0;
comment on column merger.contas.imagens_prontas is 'Quantas imagens fotorrealistas esta conta já recebeu; numera os arquivos.';
alter table merger.pedidos add column primeira int;
insert into merger.contas (uid, email, limite_links) select distinct on (p.uid) p.uid, p.email, coalesce(merger.cfg('links_por_conta'), 1) from merger.pedidos p where p.estado = 'pronto' and p.uid is not null on conflict (uid) do nothing;
update merger.contas c set imagens_prontas = s.n from (select uid, sum(vistas)::int n from merger.pedidos where estado = 'pronto' group by uid) s where s.uid = c.uid;
create or replace function public.minha_conta() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('equipe', merger.eh_equipe(), 'diasLink', merger.cfg('dias_link'), 'limiteArquivoMB', merger.cfg('limite_arquivo_mb'), 'email', (select email from auth.users where id = auth.uid()),
    'limiteLinks', case when not merger.eh_equipe() then coalesce((select limite_links from merger.contas where uid = auth.uid()), merger.cfg('links_por_conta')) end,
    'linksCriados', coalesce((select links_criados from merger.contas where uid = auth.uid()), 0),
    'imagensLargura', merger.largura_da_conta(auth.uid()),
    'imagensProntas', coalesce((select imagens_prontas from merger.contas where uid = auth.uid()), 0),
    'recursos', jsonb_build_object('ifc', merger.tem_recurso('ifc'), 'unreal', merger.tem_recurso('unreal'), 'imagens', merger.tem_recurso('imagens'))) $$;
create or replace function public.pegar_imagens() returns jsonb language plpgsql security definer set search_path = '' as $$ declare p merger.pedidos; lixo jsonb; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.computadores set visto = now() where uid = auth.uid();
  delete from merger.pedidos where estado = 'enviando' and criado < now() - interval '1 day'; delete from merger.pedidos where estado in ('pronto', 'falhou') and criado < now() - interval '90 days';
  update merger.pedidos set estado = 'falhou', erro = coalesce(erro, 'sem resposta'), fim = now() where estado = 'fazendo' and inicio < now() - interval '6 hours' and tentativas >= 3;
  select coalesce(jsonb_agg(o.name), '[]') into lixo from storage.objects o where o.bucket_id = 'imagens' and not exists (select 1 from merger.pedidos q where q.id = split_part(o.name, '/', 1) and q.estado in ('enviando', 'fila', 'fazendo'));
  select * into p from merger.pedidos where estado = 'fila' or (estado = 'fazendo' and inicio < now() - interval '6 hours') order by criado limit 1 for update skip locked;
  if p.id is null then return jsonb_build_object('pedido', null, 'apagar', lixo); end if;
  update merger.pedidos set estado = 'fazendo', inicio = now(), tentativas = tentativas + 1, primeira = coalesce((select imagens_prontas from merger.contas where uid = p.uid), 0) + 1 where id = p.id;
  return jsonb_build_object('pedido', jsonb_build_object('id', p.id, 'email', p.email, 'titulo', p.titulo, 'link', p.link, 'vistas', p.vistas, 'largura', p.largura, 'primeira', coalesce((select imagens_prontas from merger.contas where uid = p.uid), 0) + 1, 'tentativa', p.tentativas + 1, 'arquivo', p.id || '/cena'), 'apagar', lixo);
end $$;
create or replace function public.fila_imagens() returns jsonb language plpgsql security definer set search_path = '' as $$ declare r jsonb; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.computadores set visto = now() where uid = auth.uid();
  select coalesce(jsonb_agg(to_jsonb(x) order by x.criado), '[]') into r from (
    select p.id, p.email, p.titulo, p.link, p.vistas, p.largura, p.primeira, coalesce(ct.imagens_prontas, 0) as total, p.tamanho, p.estado, p.tentativas, p.erro, p.id || '/cena' as arquivo, extract(epoch from p.criado) as criado, extract(epoch from p.inicio) as inicio, extract(epoch from p.fim) as fim,
      p.computador is not distinct from auth.uid() as meu, coalesce(c.nome, '') as computador
    from merger.pedidos p left join merger.computadores c on c.uid = p.computador left join merger.contas ct on ct.uid = p.uid where p.estado <> 'enviando' order by (p.estado in ('fila', 'fazendo')) desc, p.criado desc limit 500) x;
  return r;
end $$;
create or replace function public.terminar_imagens(p_id text, p_ok boolean, p_erro text default null) returns text language plpgsql security definer set search_path = '' as $$ declare e text; q merger.pedidos; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.pedidos set estado = case when p_ok then 'pronto' when tentativas >= 3 then 'falhou' else 'fila' end, erro = case when p_ok then null else left(p_erro, 500) end, fim = now() where id = p_id and estado = 'fazendo' returning * into q; e := q.estado;
  if e = 'pronto' and q.uid is not null then insert into merger.contas (uid, email, limite_links, imagens_prontas) values (q.uid, q.email, coalesce(merger.cfg('links_por_conta'), 1), q.vistas) on conflict (uid) do update set imagens_prontas = merger.contas.imagens_prontas + q.vistas; end if;
  return e;
end $$;
