-- base_27: a aba Recursos Premium também na dashboard. A equipe inteira vê; só muda quem tem merger.equipe.premium (ou um computador autorizado, como antes).
-- Quem já é da equipe hoje recebe a permissão. Quem entrar depois (toda conta @projestrutural.com.br entra sozinha, base_23) só vê, até o administrador liberar:
--   update merger.equipe set premium = true where uid = (select id from auth.users where email = 'pessoa@projestrutural.com.br');
alter table merger.equipe add column premium boolean not null default false;
comment on column merger.equipe.premium is 'Pode mudar os recursos Premium das contas pela dashboard.';
update merger.equipe set premium = true;

create function merger.edita_premium() returns boolean language sql stable security definer set search_path = '' as $$
  select merger.eh_computador() or exists (select 1 from merger.equipe where uid = auth.uid() and premium) $$;
/* O nome que fica no histórico: o do computador, ou "dashboard" e a conta. */
create function merger.quem_muda_premium() returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select nome from merger.computadores where uid = auth.uid()), 'dashboard · ' || (select split_part(email, '@', 1) from auth.users where id = auth.uid())) $$;
revoke execute on function merger.edita_premium(), merger.quem_muda_premium() from public, anon, authenticated;

/* Iguais às da base_21 (e o histórico, à da base_18), com a permissão nova. */
create or replace function public.premium_contas(p_busca text default '') returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin
  if not (merger.eh_computador() or merger.eh_equipe()) then perform merger.erro(403, 'Só a equipe vê os recursos Premium.'); end if;
  return jsonb_build_object('pode_editar', merger.edita_premium(), 'padrao', jsonb_build_object('links', merger.cfg('links_por_conta'), 'mb_por_link', merger.cfg('mb_por_link'), 'largura', merger.cfg('imagens_largura'), 'envios', merger.cfg('imagens_por_mes'), 'dias', coalesce(merger.cfg('renovar_dias'), 30), 'dias_link', coalesce(merger.cfg('dias_link'), 30), 'por_envio', 24, 'imagens_gratis', coalesce(merger.cfg('imagens_gratis'), 0) = 1,
      'ifc', coalesce(merger.cfg('padrao_ifc'), 0) = 1, 'unreal', coalesce(merger.cfg('padrao_unreal'), 0) = 1, 'sem_marca', coalesce(merger.cfg('padrao_sem_marca'), 0) = 1,
      'mudou', (select jsonb_build_object('quando', h.quando, 'computador', h.computador) from merger.premium_historico h where h.email = '(padrão)' order by h.quando desc limit 1)),
    'links', merger.links_lista(),
    'contas', coalesce((select jsonb_agg(merger.conta_premium(c) order by c.criado desc) from (select * from merger.contas c where c.email is not null and c.email ilike '%' || replace(replace(replace(coalesce(trim(p_busca), ''), '\', '\\'), '%', '\%'), '_', '\_') || '%' order by c.criado desc limit 300) c), '[]'));
end $$;

create or replace function public.premium_alterar(p_email text, p_campos jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c merger.contas; k text; ok text[] := array['limite_links', 'limite_mb', 'incluir_ifc', 'unreal', 'imagens', 'imagens_largura', 'sem_marca', 'limite_envios', 'renovar_dias', 'renovar_agora', 'dias_link']; begin
  if not merger.edita_premium() then perform merger.erro(403, 'Sua conta vê os recursos Premium, mas não está autorizada a mudar.'); end if;
  if p_campos is null or jsonb_typeof(p_campos) <> 'object' or p_campos = '{}' then perform merger.erro(400, 'Nada para mudar.'); end if;
  for k in select jsonb_object_keys(p_campos) loop if not k = any (ok) then perform merger.erro(400, format('Campo desconhecido: %s.', k)); end if; end loop;
  for k in select unnest(array['incluir_ifc', 'unreal', 'imagens', 'sem_marca', 'renovar_agora']) loop
    if p_campos ? k and jsonb_typeof(p_campos -> k) <> 'boolean' then perform merger.erro(400, format('%s deve ser sim ou não.', k)); end if; end loop;
  if p_campos ? 'limite_links' and (jsonb_typeof(p_campos -> 'limite_links') <> 'number' or (p_campos ->> 'limite_links')::numeric not between 0 and 100000 or (p_campos ->> 'limite_links')::numeric % 1 <> 0) then perform merger.erro(400, 'O total de links vai de 0 a 100000.'); end if;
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
    limite_links = case when p_campos ? 'limite_links' then (p_campos ->> 'limite_links')::int else limite_links end,
    limite_mb = case when p_campos ? 'limite_mb' then (p_campos ->> 'limite_mb')::int else limite_mb end,
    incluir_ifc = case when p_campos ? 'incluir_ifc' then (p_campos ->> 'incluir_ifc')::boolean else incluir_ifc end,
    unreal = case when p_campos ? 'unreal' then (p_campos ->> 'unreal')::boolean else unreal end,
    imagens = case when p_campos ? 'imagens' then (p_campos ->> 'imagens')::boolean else imagens end,
    imagens_largura = case when p_campos ? 'imagens_largura' then (p_campos ->> 'imagens_largura')::int else imagens_largura end,
    sem_marca = case when p_campos ? 'sem_marca' then (p_campos ->> 'sem_marca')::boolean else sem_marca end
    where lower(email) = lower(trim(p_email)) returning * into c;
  if c.uid is null then perform merger.erro(404, format('Não há conta com o e-mail %s.', p_email)); end if;
  insert into merger.premium_historico (quem, computador, email, mudanca) values (auth.uid(), merger.quem_muda_premium(), c.email, p_campos);
  return merger.conta_premium(c);
end $$;

create or replace function public.premium_padrao(p_campos jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare k text; v jsonb; ch text; mapa jsonb := '{"limite_links":"links_por_conta","mb_por_link":"mb_por_link","limite_envios":"imagens_por_mes","renovar_dias":"renovar_dias","dias_link":"dias_link","imagens_largura":"imagens_largura","imagens":"imagens_gratis","incluir_ifc":"padrao_ifc","unreal":"padrao_unreal","sem_marca":"padrao_sem_marca"}';
  faixa jsonb := '{"limite_links":[0,100000],"mb_por_link":[1,10000000],"limite_envios":[0,100000],"renovar_dias":[1,3650],"dias_link":[1,3650],"imagens_largura":[640,3840]}'; begin
  if not merger.edita_premium() then perform merger.erro(403, 'Sua conta vê os recursos Premium, mas não está autorizada a mudar.'); end if;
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
  insert into merger.premium_historico (quem, computador, email, mudanca) values (auth.uid(), merger.quem_muda_premium(), '(padrão)', p_campos);
  return public.premium_contas('(nenhuma)') -> 'padrao';
end $$;

create or replace function public.premium_historico(p_email text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin
  if not (merger.eh_computador() or merger.eh_equipe()) then perform merger.erro(403, 'Só a equipe vê os recursos Premium.'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('quando', h.quando, 'computador', h.computador, 'email', h.email, 'mudanca', h.mudanca) order by h.quando desc)
    from (select * from merger.premium_historico h where p_email is null or lower(h.email) = lower(trim(p_email)) order by h.quando desc limit 100) h), '[]');
end $$;
