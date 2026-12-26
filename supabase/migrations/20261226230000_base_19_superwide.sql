-- base_19: resolução SUPERWIDE (5120 × 1440, 32:9). Guardada como imagens_largura = 5120: o formato é fixo, sempre deitada, mesmo de uma captura em pé
-- e a câmera abre mais para os lados. As outras resoluções seguem como antes (o número é a largura da imagem 16:9; o lado menor é largura × 9/16).
-- Uma imagem SUPERWIDE só serve a outro pedido SUPERWIDE, e vice-versa; o computador não reduz a SUPERWIDE (ela é um formato, não só um tamanho).
alter table merger.contas drop constraint if exists contas_imagens_largura_check;
alter table merger.contas add constraint contas_imagens_largura_check check (imagens_largura between 640 and 3840 or imagens_largura = 5120);
comment on column merger.contas.imagens_largura is 'Resolução das imagens: largura da imagem 16:9 (o lado menor é largura × 9/16), ou 5120 para SUPERWIDE (5120 × 1440). Vazio: merger.config imagens_largura.';

-- Resolução de cada imagem, escolhida no envio (no Tour): de início, todas na da conta; cada uma pode ir menor (ou SUPERWIDE, se a conta tem SUPERWIDE).
-- pedidos.larguras: uma por imagem, só quando alguma difere de pedidos.largura (a da conta).
alter table merger.pedidos add column larguras int[];
/* A resolução w cabe na da conta (c)? O lado menor de w não passa o de c; SUPERWIDE (5120, lado menor 1440) só para conta SUPERWIDE, que pode também as de lado menor até 1440. */
create function merger.resolucao_permitida(c int, w int) returns boolean language sql immutable set search_path = '' as $$
  select case when w = 5120 then c = 5120 when w between 640 and 3840 then w <= case when c = 5120 then 2560 else c end else false end $$;

/* Igual à da base_11; SUPERWIDE fica sempre SUPERWIDE. */
create or replace function merger.largura_da_conta(u uuid) returns int language sql stable security definer set search_path = '' as $$
  with a as (select coalesce((select imagens_largura from merger.contas where uid = u), case when merger.eh_equipe() then 3840 end) as contratada),
    c as (select largura, garante from merger.computadores where largura is not null order by visto desc nulls last limit 1)
  select case when a.contratada = 5120 then 5120 when c.largura is null then coalesce(a.contratada, merger.cfg('imagens_largura')::int) when a.contratada is null then c.largura when c.garante then greatest(a.contratada, c.largura) else least(a.contratada, c.largura) end from a left join c on true $$;

/* Igual à da base_12; SUPERWIDE só com SUPERWIDE, e cada imagem com a sua resolução. */
create or replace function merger.achar_vista(g text, v_p float8[], v_giro float8, v_olhar float8, v_campo float8, v_sol float8[], v_corte text, v_mao boolean, larg int, menos text, so uuid default null) returns merger.vistas language sql stable set search_path = '' as $$
  select x.* from merger.vistas x join merger.pedidos q on q.id = x.pedido, lateral (select sqrt((x.p[1] - v_p[1]) ^ 2 + (x.p[2] - v_p[2]) ^ 2 + (x.p[3] - v_p[3]) ^ 2) as longe, abs(atan2(sin(x.giro - v_giro), cos(x.giro - v_giro))) as gira, case when v_mao or x.mao then 0.3 else 1.5 end as m) d
  where x.grupo = g and x.de_pedido is null and x.pedido is distinct from menos and coalesce(q.larguras[x.n], q.largura) >= larg and (coalesce(q.larguras[x.n], q.largura) = 5120) = (larg = 5120) and x.corte = v_corte and d.longe <= d.m and d.gira <= d.m * 0.14 and abs(x.olhar - v_olhar) <= 0.1 and abs(x.campo - v_campo) <= 4
    and abs(x.sol[1] - v_sol[1]) + abs(x.sol[2] - v_sol[2]) + abs(x.sol[3] - v_sol[3]) < 0.12
    and case when so is null then q.estado in ('fila', 'fazendo') or (q.estado = 'pronto' and q.fim > now() - interval '7 days') else q.estado = 'pronto' and q.fim > now() - interval '7 days' and q.computador = so end
  order by d.longe + d.gira * 5 limit 1 $$;

/* Iguais às da base_18, aceitando 5120 (SUPERWIDE). */
create or replace function public.premium_alterar(p_email text, p_campos jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c merger.contas; k text; ok text[] := array['limite_links', 'limite_mb', 'incluir_ifc', 'unreal', 'imagens', 'imagens_largura', 'sem_marca', 'limite_envios', 'renovar_dias', 'renovar_agora']; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a mudar recursos Premium.'); end if;
  if p_campos is null or jsonb_typeof(p_campos) <> 'object' or p_campos = '{}' then perform merger.erro(400, 'Nada para mudar.'); end if;
  for k in select jsonb_object_keys(p_campos) loop if not k = any (ok) then perform merger.erro(400, format('Campo desconhecido: %s.', k)); end if; end loop;
  for k in select unnest(array['incluir_ifc', 'unreal', 'imagens', 'sem_marca', 'renovar_agora']) loop
    if p_campos ? k and jsonb_typeof(p_campos -> k) <> 'boolean' then perform merger.erro(400, format('%s deve ser sim ou não.', k)); end if; end loop;
  if p_campos ? 'limite_links' and (jsonb_typeof(p_campos -> 'limite_links') <> 'number' or (p_campos ->> 'limite_links')::numeric not between 0 and 100000 or (p_campos ->> 'limite_links')::numeric % 1 <> 0) then perform merger.erro(400, 'O total de links vai de 0 a 100000.'); end if;
  if p_campos ? 'limite_mb' and jsonb_typeof(p_campos -> 'limite_mb') <> 'null' and (jsonb_typeof(p_campos -> 'limite_mb') <> 'number' or (p_campos ->> 'limite_mb')::numeric not between 1 and 10000000 or (p_campos ->> 'limite_mb')::numeric % 1 <> 0) then perform merger.erro(400, 'O espaço vai de 1 a 10000000 MB, ou fica vazio.'); end if;
  if p_campos ? 'imagens_largura' and jsonb_typeof(p_campos -> 'imagens_largura') <> 'null' and (jsonb_typeof(p_campos -> 'imagens_largura') <> 'number' or ((p_campos ->> 'imagens_largura')::numeric not between 640 and 3840 and (p_campos ->> 'imagens_largura')::numeric <> 5120) or (p_campos ->> 'imagens_largura')::numeric % 1 <> 0) then perform merger.erro(400, 'A largura das imagens vai de 640 a 3840 pixels, ou 5120 (SUPERWIDE), ou fica vazia.'); end if;
  if p_campos ? 'limite_envios' and jsonb_typeof(p_campos -> 'limite_envios') <> 'null' and (jsonb_typeof(p_campos -> 'limite_envios') <> 'number' or (p_campos ->> 'limite_envios')::numeric not between 0 and 100000 or (p_campos ->> 'limite_envios')::numeric % 1 <> 0) then perform merger.erro(400, 'Os envios por período vão de 0 a 100000, ou ficam vazios.'); end if;
  if p_campos ? 'renovar_dias' and jsonb_typeof(p_campos -> 'renovar_dias') <> 'null' and (jsonb_typeof(p_campos -> 'renovar_dias') <> 'number' or (p_campos ->> 'renovar_dias')::numeric not between 1 and 3650 or (p_campos ->> 'renovar_dias')::numeric % 1 <> 0) then perform merger.erro(400, 'Renovar os limites vai de 1 a 3650 dias, ou fica vazio (30 dias).'); end if;
  update merger.contas set
    limite_envios = case when p_campos ? 'limite_envios' then (p_campos ->> 'limite_envios')::int else limite_envios end,
    renovar_dias = case when p_campos ? 'renovar_dias' then (p_campos ->> 'renovar_dias')::int else renovar_dias end,
    imagens_desde = case when coalesce((p_campos ->> 'renovar_agora')::boolean, false) then null else imagens_desde end,  -- o próximo envio começa um período novo
    limite_links = case when p_campos ? 'limite_links' then (p_campos ->> 'limite_links')::int else limite_links end,
    limite_mb = case when p_campos ? 'limite_mb' then (p_campos ->> 'limite_mb')::int else limite_mb end,
    incluir_ifc = case when p_campos ? 'incluir_ifc' then (p_campos ->> 'incluir_ifc')::boolean else incluir_ifc end,
    unreal = case when p_campos ? 'unreal' then (p_campos ->> 'unreal')::boolean else unreal end,
    imagens = case when p_campos ? 'imagens' then (p_campos ->> 'imagens')::boolean else imagens end,
    imagens_largura = case when p_campos ? 'imagens_largura' then (p_campos ->> 'imagens_largura')::int else imagens_largura end,
    sem_marca = case when p_campos ? 'sem_marca' then (p_campos ->> 'sem_marca')::boolean else sem_marca end
    where lower(email) = lower(trim(p_email)) returning * into c;
  if c.uid is null then perform merger.erro(404, format('Não há conta com o e-mail %s.', p_email)); end if;
  insert into merger.premium_historico (quem, computador, email, mudanca) values (auth.uid(), (select nome from merger.computadores where uid = auth.uid()), c.email, p_campos);
  return merger.conta_premium(c);
end $$;

create or replace function public.premium_padrao(p_campos jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare k text; v jsonb; ch text; mapa jsonb := '{"limite_links":"links_por_conta","mb_por_link":"mb_por_link","limite_envios":"imagens_por_mes","renovar_dias":"renovar_dias","imagens_largura":"imagens_largura","imagens":"imagens_gratis","incluir_ifc":"padrao_ifc","unreal":"padrao_unreal","sem_marca":"padrao_sem_marca"}';
  faixa jsonb := '{"limite_links":[0,100000],"mb_por_link":[1,10000000],"limite_envios":[0,100000],"renovar_dias":[1,3650],"imagens_largura":[640,3840]}'; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a mudar recursos Premium.'); end if;
  if p_campos is null or jsonb_typeof(p_campos) <> 'object' or p_campos = '{}' then perform merger.erro(400, 'Nada para mudar.'); end if;
  for k, v in select * from jsonb_each(p_campos) loop
    ch := mapa ->> k; if ch is null then perform merger.erro(400, format('Campo desconhecido: %s.', k)); end if;
    if faixa ? k then
      if jsonb_typeof(v) <> 'number' or v::text::numeric % 1 <> 0 or (v::text::numeric not between (faixa -> k ->> 0)::numeric and (faixa -> k ->> 1)::numeric and not (k = 'imagens_largura' and v::text::numeric = 5120)) then perform merger.erro(400, format('%s vai de %s a %s.', k, faixa -> k ->> 0, faixa -> k ->> 1)); end if;
      insert into merger.config values (ch, v::text) on conflict (chave) do update set valor = excluded.valor;
    else
      if jsonb_typeof(v) <> 'boolean' then perform merger.erro(400, format('%s deve ser sim ou não.', k)); end if;
      insert into merger.config values (ch, case when v::text = 'true' then '1' else '0' end) on conflict (chave) do update set valor = excluded.valor;
    end if;
  end loop;
  insert into merger.premium_historico (quem, computador, email, mudanca) values (auth.uid(), (select nome from merger.computadores where uid = auth.uid()), '(padrão)', p_campos);
  return public.premium_contas('(nenhuma)') -> 'padrao';
end $$;

/* Iguais às da base_18 e da base_12, com a resolução de cada imagem. */
drop function public.pedir_imagens(text, int, bigint, text, boolean, text, jsonb, boolean[], text);
create function public.pedir_imagens(p_titulo text, p_vistas int, p_tamanho bigint, p_link text default null, p_aceite boolean default false, p_grupo text default null, p_det jsonb default null, p_sem boolean[] default null, p_sala text default null, p_larguras int[] default null) returns jsonb language plpgsql security definer set search_path = '' as $$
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
    if not merger.eh_equipe() and (select count(*) from merger.pedidos q join merger.contas c on c.uid = q.uid where q.uid = quem and q.estado <> 'falhou' and q.criado >= c.imagens_desde) >= merger.envios_limite(quem) then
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
end $$;
revoke execute on function public.pedir_imagens(text, int, bigint, text, boolean, text, jsonb, boolean[], text, int[]) from public, anon; grant execute on function public.pedir_imagens(text, int, bigint, text, boolean, text, jsonb, boolean[], text, int[]) to authenticated;
drop function public.casar_imagens(text, text, jsonb);
create function public.casar_imagens(p_link text, p_grupo text, p_vistas jsonb, p_larguras int[] default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$ declare quem uuid := merger.exige_conta(); begin
  if not merger.tem_recurso('imagens') or not exists (select 1 from merger.computadores where aproveita) then return '[]'; end if;
  if p_link !~ '^[0-9a-f]{32}$' or p_grupo !~ '^[0-9a-f]{16,64}$' or p_link is null or p_grupo is null or jsonb_typeof(p_vistas) is distinct from 'array' or not merger.vistas_validas(p_vistas, jsonb_array_length(p_vistas)) then perform merger.erro(400, 'As vistas do pedido vieram inválidas.'); end if;
  return (select jsonb_agg((merger.achar_vista(p_link || ':' || p_grupo, merger.tres(x -> 'p'), (x ->> 'giro')::float8, (x ->> 'olhar')::float8, (x ->> 'campo')::float8, merger.tres(x -> 'sol'), coalesce(x ->> 'corte', ''), coalesce((x ->> 'mao')::boolean, false), coalesce(p_larguras[i], merger.largura_da_conta(quem)), null)).pedido is not null order by i) from jsonb_array_elements(p_vistas) with ordinality t (x, i));
end $$;
revoke execute on function public.casar_imagens(text, text, jsonb, int[]) from public, anon; grant execute on function public.casar_imagens(text, text, jsonb, int[]) to authenticated;

/* Para a Central: também a resolução de cada imagem (null: todas na do pedido). */
create or replace function public.recursos_do_pedido(p_id text) returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  return coalesce((select jsonb_build_object('sem_marca', coalesce(c.sem_marca, false), 'larguras', to_jsonb(p.larguras)) from merger.pedidos p left join merger.contas c on c.uid = p.uid where p.id = p_id), '{"sem_marca": false, "larguras": null}');
end $$;
