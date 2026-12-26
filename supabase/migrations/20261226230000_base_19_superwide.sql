-- base_19: resolução SUPERWIDE (5120 × 1440, 32:9). Guardada como imagens_largura = 5120: o formato é fixo, sempre deitada, mesmo de uma captura em pé
-- e a câmera abre mais para os lados. As outras resoluções seguem como antes (o número é a largura da imagem 16:9; o lado menor é largura × 9/16).
-- Uma imagem SUPERWIDE só serve a outro pedido SUPERWIDE, e vice-versa; o computador não reduz a SUPERWIDE (ela é um formato, não só um tamanho).
alter table merger.contas drop constraint if exists contas_imagens_largura_check;
alter table merger.contas add constraint contas_imagens_largura_check check (imagens_largura between 640 and 3840 or imagens_largura = 5120);
comment on column merger.contas.imagens_largura is 'Resolução das imagens: largura da imagem 16:9 (o lado menor é largura × 9/16), ou 5120 para SUPERWIDE (5120 × 1440). Vazio: merger.config imagens_largura.';

/* Igual à da base_11; SUPERWIDE fica sempre SUPERWIDE. */
create or replace function merger.largura_da_conta(u uuid) returns int language sql stable security definer set search_path = '' as $$
  with a as (select coalesce((select imagens_largura from merger.contas where uid = u), case when merger.eh_equipe() then 3840 end) as contratada),
    c as (select largura, garante from merger.computadores where largura is not null order by visto desc nulls last limit 1)
  select case when a.contratada = 5120 then 5120 when c.largura is null then coalesce(a.contratada, merger.cfg('imagens_largura')::int) when a.contratada is null then c.largura when c.garante then greatest(a.contratada, c.largura) else least(a.contratada, c.largura) end from a left join c on true $$;

/* Igual à da base_12; SUPERWIDE só com SUPERWIDE. */
create or replace function merger.achar_vista(g text, v_p float8[], v_giro float8, v_olhar float8, v_campo float8, v_sol float8[], v_corte text, v_mao boolean, larg int, menos text, so uuid default null) returns merger.vistas language sql stable set search_path = '' as $$
  select x.* from merger.vistas x join merger.pedidos q on q.id = x.pedido, lateral (select sqrt((x.p[1] - v_p[1]) ^ 2 + (x.p[2] - v_p[2]) ^ 2 + (x.p[3] - v_p[3]) ^ 2) as longe, abs(atan2(sin(x.giro - v_giro), cos(x.giro - v_giro))) as gira, case when v_mao or x.mao then 0.3 else 1.5 end as m) d
  where x.grupo = g and x.de_pedido is null and x.pedido is distinct from menos and q.largura >= larg and (q.largura = 5120) = (larg = 5120) and x.corte = v_corte and d.longe <= d.m and d.gira <= d.m * 0.14 and abs(x.olhar - v_olhar) <= 0.1 and abs(x.campo - v_campo) <= 4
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
