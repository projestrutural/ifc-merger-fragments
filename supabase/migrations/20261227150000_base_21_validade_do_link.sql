-- base_21: validade do link de compartilhamento como recurso Premium. Cada conta pode ter a sua (contas.dias_link, de 1 a 3650 dias);
-- vazia, vale o padrão (merger.config dias_link, 30 de início), que agora também muda na linha Padrão da aba Recursos Premium.
-- Vale para os links criados depois da mudança; os que já existem continuam com a data que tinham.
-- E a lista dos links de compartilhamento que existem, com a validade de cada um: na aba Recursos Premium da Central (premium_contas) e no painel do celular (links_compartilhados).
alter table merger.contas add column dias_link int check (dias_link between 1 and 3650);
comment on column merger.contas.dias_link is 'Dias que um link novo desta conta fica válido. Vazio: merger.config dias_link.';

create function merger.dias_link_de(u uuid) returns int language sql stable security definer set search_path = '' as $$
  select coalesce((select dias_link from merger.contas where uid = u), merger.cfg('dias_link')::int, 30) $$;
revoke execute on function merger.dias_link_de(uuid) from public, anon, authenticated;

/* Igual à da base_7, com a validade da conta. */
create or replace function public.criar_link(p_titulo text, p_arquivos jsonb, p_cena jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare quem uuid := merger.exige_conta(); c text := merger.codigo(); chave text := merger.codigo(); cena jsonb; r jsonb; ct merger.contas; vence timestamptz := now() + make_interval(days => merger.dias_link_de(quem)); begin
  if not merger.eh_equipe() then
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
end $$;

/* Igual à da base_13, com a validade da conta. */
create or replace function public.minha_conta() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('equipe', merger.eh_equipe(), 'diasLink', merger.dias_link_de(auth.uid()), 'limiteArquivoMB', merger.cfg('limite_arquivo_mb'), 'email', (select email from auth.users where id = auth.uid()),
    'limiteLinks', case when not merger.eh_equipe() then coalesce((select limite_links from merger.contas where uid = auth.uid()), merger.cfg('links_por_conta')) end,
    'linksCriados', coalesce((select links_criados from merger.contas where uid = auth.uid()), 0),
    'imagensLargura', merger.largura_da_conta(auth.uid()),
    'imagensServico', (select remetente from merger.computadores where remetente is not null order by visto desc nulls last limit 1),
    'imagensProntas', coalesce((select imagens_prontas from merger.contas where uid = auth.uid()), 0),
    'imagensEnvios', merger.envios_de(auth.uid()),
    'recursos', jsonb_build_object('ifc', merger.tem_recurso('ifc'), 'unreal', merger.tem_recurso('unreal'), 'imagens', merger.tem_recurso('imagens'))) $$;

/* Os links que existem (os vencidos são apagados pela limpeza), do que vence primeiro ao último. */
create function merger.links_lista() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('codigo', l.codigo, 'titulo', l.titulo, 'email', coalesce(u.email, '(conta apagada)'), 'criado', l.criado, 'expira', l.expira, 'pronto', l.pronto,
      'download', l.cena ? 'arquivo', 'tour', coalesce(jsonb_typeof(l.cena -> 'tour') = 'object', false), 'mb', round(coalesce((select sum(f.tamanho) from merger.link_arquivos f where f.link = l.codigo), 0) / 1048576.0, 1),
      'ao_vivo', exists (select 1 from merger.salas s where s.link = l.codigo and s.expira > now())) order by l.expira), '[]')
  from merger.links l left join auth.users u on u.id = l.dono where l.expira > now() $$;
revoke execute on function merger.links_lista() from public, anon, authenticated;
create function public.links_compartilhados() returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin
  if not (merger.eh_equipe() or merger.eh_computador()) then perform merger.erro(403, 'Só a equipe vê os links de compartilhamento.'); end if;
  return merger.links_lista();
end $$;
revoke execute on function public.links_compartilhados() from public, anon; grant execute on function public.links_compartilhados() to authenticated;

/* Iguais às da base_18, com a validade do link. */
create or replace function merger.conta_premium(c merger.contas) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('email', c.email, 'criado', c.criado, 'equipe', exists (select 1 from merger.equipe e where e.uid = c.uid),
    'limite_links', c.limite_links, 'links_criados', c.links_criados, 'limite_mb', c.limite_mb, 'ocupado_mb', round(merger.ocupado_por(c.uid) / 1048576.0, 1), 'cota_mb', merger.cota_mb(c.uid), 'incluir_ifc', c.incluir_ifc, 'unreal', c.unreal, 'imagens', c.imagens,
    'imagens_largura', c.imagens_largura, 'imagens_prontas', c.imagens_prontas, 'sem_marca', c.sem_marca, 'limite_envios', c.limite_envios, 'renovar_dias', c.renovar_dias, 'dias_link', c.dias_link,
    'envios_usados', case when c.imagens_desde > now() - make_interval(days => coalesce(c.renovar_dias, merger.cfg('renovar_dias')::int, 30)) then (select count(*) from merger.pedidos p where p.uid = c.uid and p.estado <> 'falhou' and p.criado >= c.imagens_desde) else 0 end,
    'renova_em', case when c.imagens_desde > now() - make_interval(days => coalesce(c.renovar_dias, merger.cfg('renovar_dias')::int, 30)) then c.imagens_desde + make_interval(days => coalesce(c.renovar_dias, merger.cfg('renovar_dias')::int, 30)) end,
    'pedidos', (select count(*) from merger.pedidos p where p.uid = c.uid), 'ultimo_pedido', (select max(p.criado) from merger.pedidos p where p.uid = c.uid),
    'mudou', (select jsonb_build_object('quando', h.quando, 'computador', h.computador) from merger.premium_historico h where lower(h.email) = lower(c.email) order by h.quando desc limit 1)) $$;

create or replace function public.premium_contas(p_busca text default '') returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a mudar recursos Premium.'); end if;
  return jsonb_build_object('padrao', jsonb_build_object('links', merger.cfg('links_por_conta'), 'mb_por_link', merger.cfg('mb_por_link'), 'largura', merger.cfg('imagens_largura'), 'envios', merger.cfg('imagens_por_mes'), 'dias', coalesce(merger.cfg('renovar_dias'), 30), 'dias_link', coalesce(merger.cfg('dias_link'), 30), 'por_envio', 24, 'imagens_gratis', coalesce(merger.cfg('imagens_gratis'), 0) = 1,
      'ifc', coalesce(merger.cfg('padrao_ifc'), 0) = 1, 'unreal', coalesce(merger.cfg('padrao_unreal'), 0) = 1, 'sem_marca', coalesce(merger.cfg('padrao_sem_marca'), 0) = 1,
      'mudou', (select jsonb_build_object('quando', h.quando, 'computador', h.computador) from merger.premium_historico h where h.email = '(padrão)' order by h.quando desc limit 1)),
    'links', merger.links_lista(),
    'contas', coalesce((select jsonb_agg(merger.conta_premium(c) order by c.criado desc) from (select * from merger.contas c where c.email is not null and c.email ilike '%' || replace(replace(replace(coalesce(trim(p_busca), ''), '\', '\\'), '%', '\%'), '_', '\_') || '%' order by c.criado desc limit 300) c), '[]'));
end $$;

/* Iguais às da base_19, com a validade do link. */
create or replace function public.premium_alterar(p_email text, p_campos jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c merger.contas; k text; ok text[] := array['limite_links', 'limite_mb', 'incluir_ifc', 'unreal', 'imagens', 'imagens_largura', 'sem_marca', 'limite_envios', 'renovar_dias', 'renovar_agora', 'dias_link']; begin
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
  insert into merger.premium_historico (quem, computador, email, mudanca) values (auth.uid(), (select nome from merger.computadores where uid = auth.uid()), c.email, p_campos);
  return merger.conta_premium(c);
end $$;

create or replace function public.premium_padrao(p_campos jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare k text; v jsonb; ch text; mapa jsonb := '{"limite_links":"links_por_conta","mb_por_link":"mb_por_link","limite_envios":"imagens_por_mes","renovar_dias":"renovar_dias","dias_link":"dias_link","imagens_largura":"imagens_largura","imagens":"imagens_gratis","incluir_ifc":"padrao_ifc","unreal":"padrao_unreal","sem_marca":"padrao_sem_marca"}';
  faixa jsonb := '{"limite_links":[0,100000],"mb_por_link":[1,10000000],"limite_envios":[0,100000],"renovar_dias":[1,3650],"dias_link":[1,3650],"imagens_largura":[640,3840]}'; begin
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
