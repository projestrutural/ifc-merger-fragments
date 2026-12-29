-- base_31: a dashboard libera quem da equipe pode mudar os recursos Premium (antes, só pelo SQL Editor) e ajusta os recursos de cada pessoa da equipe.
-- Só libera ou bloqueia uma pessoa da equipe que já tem a permissão. Ninguém muda a própria (sempre sobra alguém autorizado)
-- nem a dos computadores da Central, que podem por serem a Central.
create function merger.autoriza_premium() returns boolean language sql stable security definer set search_path = '' as $$
  select not merger.eh_computador() and exists (select 1 from merger.equipe where uid = auth.uid() and premium) $$;
revoke execute on function merger.autoriza_premium() from public, anon, authenticated;

create function public.premium_equipe() returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin
  if not merger.eh_equipe() then perform merger.erro(403, 'Só a equipe vê os recursos Premium.'); end if;
  return jsonb_build_object('pode', merger.autoriza_premium(), 'pessoas', coalesce((select jsonb_agg(jsonb_build_object('email', u.email, 'nome', e.nome,
      'computador', c.nome, 'eh_computador', c.uid is not null, 'premium', e.premium or c.uid is not null, 'voce', e.uid = auth.uid()) order by c.uid is not null, lower(u.email))
    from merger.equipe e join auth.users u on u.id = e.uid left join merger.computadores c on c.uid = e.uid where u.email is not null), '[]'));
end $$;

create function public.premium_autorizar(p_email text, p_premium boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare alvo uuid; nome_email text; begin
  lock table merger.equipe in share row exclusive mode; -- duas pessoas não se bloqueiam ao mesmo tempo
  if not merger.autoriza_premium() then perform merger.erro(403, 'Sua conta não está autorizada a liberar outras pessoas.'); end if;
  if p_premium is null then perform merger.erro(400, 'Diga se a pessoa pode ou não mudar.'); end if;
  select e.uid, u.email into alvo, nome_email from merger.equipe e join auth.users u on u.id = e.uid where lower(u.email) = lower(trim(p_email));
  if alvo is null then perform merger.erro(404, format('Não há ninguém da equipe com o e-mail %s.', p_email)); end if;
  if alvo = auth.uid() then perform merger.erro(409, 'Você não muda a própria permissão. Peça a outra pessoa autorizada.'); end if;
  if exists (select 1 from merger.computadores where uid = alvo) then perform merger.erro(409, 'Esta é a conta de um computador da Central, que sempre pode mudar.'); end if;
  update merger.equipe set premium = p_premium where uid = alvo and premium is distinct from p_premium;
  if found then insert into merger.premium_historico (quem, computador, email, mudanca) values (auth.uid(), merger.quem_muda_premium(), nome_email, jsonb_build_object('editar_premium', p_premium)); end if;
  return public.premium_equipe();
end $$;
do $$ declare f text; begin foreach f in array array['premium_equipe()', 'premium_autorizar(text, boolean)'] loop
  execute 'revoke execute on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop; end $$;

-- ---- Cada conta da equipe pode ser ajustada ----
-- A equipe continua com tudo liberado e sem limites; "ajustes" diz quais campos foram ajustados só para esta pessoa. O valor fica em
-- merger.contas, como em qualquer conta. Validade do link, renovação, resolução e marca d'água já vinham de merger.contas.
alter table merger.equipe add column ajustes text[] not null default '{}';
comment on column merger.equipe.ajustes is 'Campos que esta pessoa da equipe não tem liberados por ser da equipe: vale o que está em merger.contas.';
create function merger.livre(u uuid, campo text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from merger.equipe where uid = u and not campo = any (ajustes)) $$;
revoke execute on function merger.livre(uuid, text) from public, anon, authenticated;
-- Até aqui os links da equipe não eram contados.
update merger.contas c set links_criados = greatest(c.links_criados, (select count(*) from merger.links l where l.dono = c.uid and l.pronto)) where exists (select 1 from merger.equipe e where e.uid = c.uid);
CREATE OR REPLACE FUNCTION merger.tem_recurso(r text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select merger.livre(auth.uid(), case r when 'ifc' then 'incluir_ifc' else r end) or coalesce((select case r when 'ifc' then c.incluir_ifc when 'unreal' then c.unreal when 'imagens' then c.imagens end from merger.contas c where c.uid = auth.uid()), false)
    or (r = 'imagens' and coalesce(merger.cfg('imagens_gratis'), 0) = 1 and exists (select 1 from auth.users u where u.id = auth.uid() and u.email is not null and u.email_confirmed_at is not null and not coalesce(u.is_anonymous, false))) $function$;
CREATE OR REPLACE FUNCTION merger.cota_mb(quem uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when merger.livre(quem, 'limite_mb') then null
    else coalesce((select coalesce(c.limite_mb, merger.cfg('mb_por_link') * greatest(c.limite_links, 1)) from merger.contas c where c.uid = quem), merger.cfg('mb_visitante')) end $function$;
CREATE OR REPLACE FUNCTION merger.envios_de(u uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with c as (select imagens_desde as desde from merger.contas where uid = u and imagens_desde > now() - make_interval(days => merger.dias_de(u))),
    p as (select count(*) as n from merger.pedidos where uid = u and estado in ('fila', 'fazendo', 'pronto') and criado >= coalesce((select desde from c), now() - case when merger.eh_equipe() then make_interval(days => merger.dias_de(u)) else interval '0' end))
  select jsonb_build_object('usados', p.n, 'limite', case when not merger.livre(u, 'limite_envios') then merger.envios_limite(u) end, 'andamento', (select count(*) from merger.pedidos where uid = u and estado in ('fila', 'fazendo')),
    'volta', case when p.n > 0 then (select extract(epoch from desde + make_interval(days => merger.dias_de(u))) from c) end) from p $function$;
CREATE OR REPLACE FUNCTION public.pedir_imagens(p_titulo text, p_vistas integer, p_tamanho bigint, p_link text DEFAULT NULL::text, p_aceite boolean DEFAULT false, p_grupo text DEFAULT NULL::text, p_det jsonb DEFAULT NULL::jsonb, p_sem boolean[] DEFAULT NULL::boolean[], p_sala text DEFAULT NULL::text, p_larguras integer[] DEFAULT NULL::integer[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare quem uuid := merger.exige_conta(); n text := merger.codigo(); e text; larg int; x jsonb; i int; d merger.vistas; g text; begin
  if not merger.tem_recurso('imagens') then perform merger.erro(403, 'Receber imagens por e-mail é um recurso Premium. Peça a liberação ao administrador.'); end if;
  if p_vistas is null or p_vistas not between 1 and 24 then perform merger.erro(400, 'Escolha de 1 a 24 imagens.'); end if;
  if p_aceite is not true then perform merger.erro(400, 'Para enviar, é preciso concordar que as imagens não são privadas e podem ser usadas na divulgação do aplicativo. Recarregue a página e tente de novo.'); end if;
  if p_tamanho is null or p_tamanho < 1 or p_tamanho > merger.cfg('imagens_mb') * 1048576 then perform merger.erro(413, format('A cena passa de %s MB. Desligue algum modelo e tente de novo.', merger.cfg('imagens_mb'))); end if;
  if p_link is not null and p_link !~ '^[0-9a-f]{32}$' then perform merger.erro(400, 'O link do pedido veio inválido.'); end if;
  if p_grupo is not null and (p_link is null or p_grupo !~ '^[0-9a-f]{16,64}$' or not merger.vistas_validas(p_det, p_vistas)) or (p_sem is not null and (p_grupo is null or cardinality(p_sem) <> p_vistas)) then perform merger.erro(400, 'As vistas do pedido vieram inválidas.'); end if;
  if p_larguras is not null and (cardinality(p_larguras) <> p_vistas or array_position(p_larguras, null) is not null) then perform merger.erro(400, 'As resoluções do pedido vieram inválidas.'); end if;
  perform pg_advisory_xact_lock(hashtext('pedido ' || quem::text));
  delete from merger.pedidos where uid = quem and estado = 'enviando';
  if exists (select 1 from merger.contas c where c.uid = quem and c.imagens_desde > now() - make_interval(days => merger.dias_de(quem)) and exists (select 1 from merger.pedidos q where q.uid = quem and q.estado <> 'falhou' and q.criado >= c.imagens_desde)) then
    if not merger.livre(quem, 'limite_envios') and (select count(*) from merger.pedidos q join merger.contas c on c.uid = q.uid where q.uid = quem and q.estado <> 'falhou' and q.criado >= c.imagens_desde) >= merger.envios_limite(quem) then
      perform merger.erro(409, format('Sua conta já fez os %s envios deste período. O limite será restaurado em %s.', merger.envios_limite(quem), (select to_char((imagens_desde + make_interval(days => merger.dias_de(quem))) at time zone 'America/Sao_Paulo', 'DD/MM/YYYY "às" HH24:MI') from merger.contas where uid = quem))); end if;
  else insert into merger.contas (uid, email, limite_links, imagens_desde) select quem, u.email, coalesce(merger.cfg('links_por_conta'), 1), now() from auth.users u where u.id = quem on conflict (uid) do update set imagens_desde = now(); end if;
  if (select coalesce(sum(tamanho), 0) from merger.pedidos where estado in ('enviando', 'fila', 'fazendo')) + p_tamanho > merger.cfg('imagens_fila_mb') * 1048576 then perform merger.erro(507, 'Há muitos pedidos na fila agora. Tente de novo mais tarde.'); end if;
  select email into e from auth.users where id = quem; larg := merger.largura_da_conta(quem);
  if p_larguras is not null and exists (select 1 from unnest(p_larguras) w where not merger.resolucao_permitida(larg, w)) then perform merger.erro(403, 'Uma das resoluções escolhidas passa da resolução da sua conta. Recarregue a página e escolha de novo.'); end if;
  insert into merger.pedidos (id, uid, email, titulo, link, vistas, tamanho, largura, aceite, larguras) values (n, quem, e, coalesce(nullif(left(trim(p_titulo), 200), ''), 'Projeto'), p_link, p_vistas, p_tamanho, larg, now(), case when p_larguras is not null and exists (select 1 from unnest(p_larguras) w where w <> larg) then p_larguras end);
  if p_grupo is not null then
    g := p_link || ':' || p_grupo;
    for x, i in select t.x, t.i from jsonb_array_elements(p_det) with ordinality t (x, i) loop
      d := null; if exists (select 1 from merger.computadores where aproveita) then d := merger.achar_vista(g, merger.tres(x -> 'p'), (x ->> 'giro')::float8, (x ->> 'olhar')::float8, (x ->> 'campo')::float8, merger.tres(x -> 'sol'), coalesce(x ->> 'corte', ''), coalesce((x ->> 'mao')::boolean, false), coalesce(p_larguras[i], larg), n); end if;
      if d.pedido is null and coalesce(p_sem[i], false) then perform merger.erro(409, 'A fila mudou enquanto o pedido era preparado. Clique em Enviar pedido de novo.'); end if;
      insert into merger.vistas values (n, i, g, merger.tres(x -> 'p'), (x ->> 'giro')::float8, (x ->> 'olhar')::float8, (x ->> 'campo')::float8, merger.tres(x -> 'sol'), coalesce(x ->> 'corte', ''), coalesce((x ->> 'mao')::boolean, false), d.pedido, d.n, coalesce(p_sem[i], false));
    end loop;
  end if;
  if p_sala is not null and exists (select 1 from merger.plateia where sala = p_sala and uid = quem and dono) then insert into merger.destinos (pedido, uid, email) select n, uid, email from merger.plateia where sala = p_sala and uid <> quem and not dono order by entrou limit 100; end if;
  return jsonb_build_object('id', n, 'arquivo', n || '/cena', 'email', e);
end $function$;
CREATE OR REPLACE FUNCTION public.criar_link(p_titulo text, p_arquivos jsonb, p_cena jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare quem uuid := merger.exige_conta(); c text := merger.codigo(); chave text := merger.codigo(); cena jsonb; r jsonb; ct merger.contas; vence timestamptz := now() + make_interval(days => merger.dias_link_de(quem)); begin
  if not merger.livre(quem, 'limite_links') then
    select * into ct from merger.contas where uid = quem for update;
    if ct.links_criados >= ct.limite_links then perform merger.erro(409, case when ct.limite_links = 0 then 'Sua conta está sem permissão para criar links. Fale com o administrador.' when ct.limite_links = 1 then 'Sua conta já criou o link permitido. Peça ao administrador a liberação de mais links.' else format('Sua conta já criou os %s links permitidos. Peça ao administrador a liberação de mais links.', ct.limite_links) end); end if;
    delete from merger.links where dono = quem and not pronto; -- uma tentativa interrompida não ocupa a vez
  end if;
  cena := merger.ler_partes(p_cena, array(select sha from merger.ler_lista(p_arquivos)));
  if not (cena ? 'modelos' or cena ? 'arquivo') then perform merger.erro(400, 'A cena veio vazia ou inválida.'); end if;
  if cena ? 'modelos' and not merger.tem_recurso('ifc') and exists (select 1 from merger.ler_lista(p_arquivos) x where x.tipo = 'ifc') then perform merger.erro(403, 'Incluir o arquivo IFC no link é um recurso Premium. Peça a liberação ao administrador, ou crie o link só com o 3D.'); end if;
  if cena ? 'arquivo' and jsonb_array_length(p_arquivos) <> 1 then perform merger.erro(400, 'O link de download leva um arquivo só.'); end if;
  r := merger.preparar(p_arquivos, quem);
  insert into merger.links (codigo, apagar, dono, expira, titulo, cena) values (c, merger.resumo(chave), quem, vence, coalesce(nullif(left(trim(p_titulo), 200), ''), 'Projeto'),
    case when cena ? 'arquivo' then cena else cena || jsonb_build_object('vista', p_cena->'vista') end);
  insert into merger.link_arquivos select c, x.* from merger.ler_lista(p_arquivos) x;
  return r || jsonb_build_object('codigo', c, 'apagar', chave, 'expira', vence);
end $function$;
CREATE OR REPLACE FUNCTION public.concluir_link(p_codigo text, p_apagar text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ declare l merger.links; begin
  perform merger.do_dono(p_codigo, p_apagar); select * into l from merger.links where codigo = p_codigo for update;
  if l.pronto then return; end if;
  if exists (select 1 from merger.link_arquivos f where f.link = p_codigo and not exists (select 1 from merger.arquivos a where a.sha = f.sha)) then perform merger.erro(409, 'Ainda falta enviar um dos arquivos.'); end if;
  if merger.livre(l.dono, 'limite_links') then update merger.contas set links_criados = links_criados + 1 where uid = l.dono;
  else
    update merger.contas set links_criados = links_criados + 1 where uid = l.dono and links_criados < limite_links;
    if not found then perform merger.erro(409, 'Sua conta já criou os links permitidos. Peça ao administrador a liberação de mais links.'); end if;
  end if;
  update merger.links set pronto = true where codigo = p_codigo;
end $function$;
CREATE OR REPLACE FUNCTION public.minha_conta()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('equipe', merger.eh_equipe(), 'diasLink', merger.dias_link_de(auth.uid()), 'limiteArquivoMB', merger.cfg('limite_arquivo_mb'), 'email', (select email from auth.users where id = auth.uid()),
    'limiteLinks', case when not merger.livre(auth.uid(), 'limite_links') then coalesce((select limite_links from merger.contas where uid = auth.uid()), merger.cfg('links_por_conta')) end,
    'linksCriados', coalesce((select links_criados from merger.contas where uid = auth.uid()), 0),
    'imagensLargura', merger.largura_da_conta(auth.uid()),
    'imagensServico', (select remetente from merger.computadores where remetente is not null order by visto desc nulls last limit 1),
    'imagensProntas', coalesce((select imagens_prontas from merger.contas where uid = auth.uid()), 0),
    'imagensEnvios', merger.envios_de(auth.uid()),
    'recursos', jsonb_build_object('ifc', merger.tem_recurso('ifc'), 'unreal', merger.tem_recurso('unreal'), 'imagens', merger.tem_recurso('imagens'))) $function$;
/* Para a equipe, o que vale: sem limite = null, recurso liberado = true. */
CREATE OR REPLACE FUNCTION merger.conta_premium(c merger.contas)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('email', c.email, 'criado', c.criado, 'equipe', exists (select 1 from merger.equipe e where e.uid = c.uid),
    'limite_links', case when not merger.livre(c.uid, 'limite_links') then c.limite_links end, 'links_criados', c.links_criados, 'limite_mb', case when not merger.livre(c.uid, 'limite_mb') then c.limite_mb end, 'ocupado_mb', round(merger.ocupado_por(c.uid) / 1048576.0, 1), 'cota_mb', merger.cota_mb(c.uid), 'incluir_ifc', c.incluir_ifc or merger.livre(c.uid, 'incluir_ifc'), 'unreal', c.unreal or merger.livre(c.uid, 'unreal'), 'imagens', c.imagens or merger.livre(c.uid, 'imagens'),
    'imagens_largura', c.imagens_largura, 'imagens_prontas', c.imagens_prontas, 'sem_marca', c.sem_marca, 'limite_envios', case when not merger.livre(c.uid, 'limite_envios') then c.limite_envios end, 'renovar_dias', c.renovar_dias, 'dias_link', c.dias_link,
    'envios_usados', case when c.imagens_desde > now() - make_interval(days => coalesce(c.renovar_dias, merger.cfg('renovar_dias')::int, 30)) then (select count(*) from merger.pedidos p where p.uid = c.uid and p.estado <> 'falhou' and p.criado >= c.imagens_desde) else 0 end,
    'renova_em', case when c.imagens_desde > now() - make_interval(days => coalesce(c.renovar_dias, merger.cfg('renovar_dias')::int, 30)) then c.imagens_desde + make_interval(days => coalesce(c.renovar_dias, merger.cfg('renovar_dias')::int, 30)) end,
    'pedidos', (select count(*) from merger.pedidos p where p.uid = c.uid), 'ultimo_pedido', (select max(p.criado) from merger.pedidos p where p.uid = c.uid),
    'mudou', (select jsonb_build_object('quando', h.quando, 'computador', h.computador) from merger.premium_historico h where lower(h.email) = lower(c.email) order by h.quando desc limit 1)) $function$;
CREATE OR REPLACE FUNCTION public.premium_alterar(p_email text, p_campos jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c merger.contas; da_equipe boolean := exists (select 1 from merger.equipe e join auth.users u on u.id = e.uid where lower(u.email) = lower(trim(p_email))); k text; ok text[] := array['limite_links', 'limite_mb', 'incluir_ifc', 'unreal', 'imagens', 'imagens_largura', 'sem_marca', 'limite_envios', 'renovar_dias', 'renovar_agora', 'dias_link']; begin
  if not merger.edita_premium() then perform merger.erro(403, 'Sua conta vê os recursos Premium, mas não está autorizada a mudar.'); end if;
  if p_campos is null or jsonb_typeof(p_campos) <> 'object' or p_campos = '{}' then perform merger.erro(400, 'Nada para mudar.'); end if;
  for k in select jsonb_object_keys(p_campos) loop if not k = any (ok) then perform merger.erro(400, format('Campo desconhecido: %s.', k)); end if; end loop;
  for k in select unnest(array['incluir_ifc', 'unreal', 'imagens', 'sem_marca', 'renovar_agora']) loop
    if p_campos ? k and jsonb_typeof(p_campos -> k) <> 'boolean' then perform merger.erro(400, format('%s deve ser sim ou não.', k)); end if; end loop;
  if p_campos ? 'limite_links' and not (da_equipe and jsonb_typeof(p_campos -> 'limite_links') = 'null') and (jsonb_typeof(p_campos -> 'limite_links') <> 'number' or (p_campos ->> 'limite_links')::numeric not between 0 and 100000 or (p_campos ->> 'limite_links')::numeric % 1 <> 0) then perform merger.erro(400, 'O total de links vai de 0 a 100000.'); end if;
  if p_campos ? 'limite_mb' and jsonb_typeof(p_campos -> 'limite_mb') <> 'null' and (jsonb_typeof(p_campos -> 'limite_mb') <> 'number' or (p_campos ->> 'limite_mb')::numeric not between 1 and 10000000 or (p_campos ->> 'limite_mb')::numeric % 1 <> 0) then perform merger.erro(400, 'O espaço vai de 1 a 10000000 MB, ou fica vazio.'); end if;
  if p_campos ? 'imagens_largura' and jsonb_typeof(p_campos -> 'imagens_largura') <> 'null' and (jsonb_typeof(p_campos -> 'imagens_largura') <> 'number' or ((p_campos ->> 'imagens_largura')::numeric not between 640 and 3840 and (p_campos ->> 'imagens_largura')::numeric <> 5120) or (p_campos ->> 'imagens_largura')::numeric % 1 <> 0) then perform merger.erro(400, 'A largura das imagens vai de 640 a 3840 pixels, ou 5120 (SUPERWIDE), ou fica vazia.'); end if;
  if p_campos ? 'limite_envios' and jsonb_typeof(p_campos -> 'limite_envios') <> 'null' and (jsonb_typeof(p_campos -> 'limite_envios') <> 'number' or (p_campos ->> 'limite_envios')::numeric not between 0 and 100000 or (p_campos ->> 'limite_envios')::numeric % 1 <> 0) then perform merger.erro(400, 'Os envios por período vão de 0 a 100000, ou ficam vazios.'); end if;
  if p_campos ? 'renovar_dias' and jsonb_typeof(p_campos -> 'renovar_dias') <> 'null' and (jsonb_typeof(p_campos -> 'renovar_dias') <> 'number' or (p_campos ->> 'renovar_dias')::numeric not between 1 and 3650 or (p_campos ->> 'renovar_dias')::numeric % 1 <> 0) then perform merger.erro(400, 'Renovar os limites vai de 1 a 3650 dias, ou fica vazio (30 dias).'); end if;
  if p_campos ? 'dias_link' and jsonb_typeof(p_campos -> 'dias_link') <> 'null' and (jsonb_typeof(p_campos -> 'dias_link') <> 'number' or (p_campos ->> 'dias_link')::numeric not between 1 and 3650 or (p_campos ->> 'dias_link')::numeric % 1 <> 0) then perform merger.erro(400, 'A validade do link vai de 1 a 3650 dias, ou fica vazia (padrão).'); end if;
  update merger.contas set
    limite_envios = case when p_campos ? 'limite_envios' then (p_campos ->> 'limite_envios')::int else limite_envios end,
    renovar_dias = case when p_campos ? 'renovar_dias' then (p_campos ->> 'renovar_dias')::int else renovar_dias end,
    dias_link = case when p_campos ? 'dias_link' then (p_campos ->> 'dias_link')::int else dias_link end,
    imagens_desde = case when coalesce((p_campos ->> 'renovar_agora')::boolean, false) then null else imagens_desde end,  -- o próximo envio começa um período novo
    limite_links = case when p_campos ? 'limite_links' then coalesce((p_campos ->> 'limite_links')::int, merger.cfg('links_por_conta')::int, 1) else limite_links end,
    limite_mb = case when p_campos ? 'limite_mb' then (p_campos ->> 'limite_mb')::int else limite_mb end,
    incluir_ifc = case when p_campos ? 'incluir_ifc' then (p_campos ->> 'incluir_ifc')::boolean else incluir_ifc end,
    unreal = case when p_campos ? 'unreal' then (p_campos ->> 'unreal')::boolean else unreal end,
    imagens = case when p_campos ? 'imagens' then (p_campos ->> 'imagens')::boolean else imagens end,
    imagens_largura = case when p_campos ? 'imagens_largura' then (p_campos ->> 'imagens_largura')::int else imagens_largura end,
    sem_marca = case when p_campos ? 'sem_marca' then (p_campos ->> 'sem_marca')::boolean else sem_marca end
    where lower(email) = lower(trim(p_email)) returning * into c;
  if c.uid is null then perform merger.erro(404, format('Não há conta com o e-mail %s.', p_email)); end if;
  -- na equipe: vazio ou liberado volta a valer "tudo liberado"; um número ou um bloqueio vale só para esta pessoa
  if da_equipe then update merger.equipe e set ajustes = array(select a from unnest(array['limite_links', 'limite_mb', 'limite_envios', 'incluir_ifc', 'unreal', 'imagens']) a
    where case when p_campos ? a then p_campos -> a not in ('null'::jsonb, 'true'::jsonb) else a = any (e.ajustes) end) where e.uid = c.uid; end if;
  insert into merger.premium_historico (quem, computador, email, mudanca) values (auth.uid(), merger.quem_muda_premium(), c.email, p_campos);
  return merger.conta_premium(c);
end $function$;
