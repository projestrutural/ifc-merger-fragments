-- base_18: aba "Recursos Premium" da Central de imagens. Lista as contas e muda, conta a conta, o que cada uma pode: links e espaço, IFC no link,
-- Unreal Engine, imagens por e-mail, resolução das imagens e imagens sem marca d'água (novo). Só as contas autorizadas a calcular imagens
-- (merger.computadores) usam estas funções; cada mudança fica anotada em merger.premium_historico, com quem mudou e quando.
alter table merger.contas add column sem_marca boolean not null default false;
comment on column merger.contas.sem_marca is 'Premium: as imagens realistas saem sem a marca d''água da J B Dorr.';
-- Limites que renovam: os envios de imagens voltam a zero a cada período, que começa no primeiro envio e dura renovar_dias (antes, 30 dias para todos).
-- Cada conta pode ter o seu limite de envios e o seu período; vazio vale merger.config imagens_por_mes e renovar_dias. Links são total (não renovam);
-- o espaço é o ocupado ao mesmo tempo; a resolução vale para cada imagem.
insert into merger.config values ('renovar_dias', '30') on conflict (chave) do nothing;
alter table merger.contas add column limite_envios int check (limite_envios between 0 and 100000), add column renovar_dias int check (renovar_dias between 1 and 3650);
comment on column merger.contas.limite_envios is 'Envios de imagens por período. Vazio: merger.config imagens_por_mes.';
comment on column merger.contas.renovar_dias is 'Dias do período em que os envios renovam (começa no primeiro envio). Vazio: merger.config renovar_dias (30).';
create function merger.dias_de(u uuid) returns int language sql stable security definer set search_path = '' as $$
  select coalesce((select renovar_dias from merger.contas where uid = u), merger.cfg('renovar_dias')::int, 30) $$;
create function merger.envios_limite(u uuid) returns int language sql stable security definer set search_path = '' as $$
  select coalesce((select limite_envios from merger.contas where uid = u), merger.cfg('imagens_por_mes')::int) $$;
/* Iguais às da base_13, com o período e o limite de cada conta. */
create or replace function merger.envios_de(u uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with c as (select imagens_desde as desde from merger.contas where uid = u and imagens_desde > now() - make_interval(days => merger.dias_de(u))),
    p as (select count(*) as n from merger.pedidos where uid = u and estado in ('fila', 'fazendo', 'pronto') and criado >= coalesce((select desde from c), now() - case when merger.eh_equipe() then make_interval(days => merger.dias_de(u)) else interval '0' end))
  select jsonb_build_object('usados', p.n, 'limite', case when not merger.eh_equipe() then merger.envios_limite(u) end, 'andamento', (select count(*) from merger.pedidos where uid = u and estado in ('fila', 'fazendo')),
    'volta', case when p.n > 0 then (select extract(epoch from desde + make_interval(days => merger.dias_de(u))) from c) end) from p $$;
create or replace function public.pedir_imagens(p_titulo text, p_vistas int, p_tamanho bigint, p_link text default null, p_aceite boolean default false, p_grupo text default null, p_det jsonb default null, p_sem boolean[] default null, p_sala text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare quem uuid := merger.exige_conta(); n text := merger.codigo(); e text; larg int; x jsonb; i int; d merger.vistas; g text; begin
  if not merger.tem_recurso('imagens') then perform merger.erro(403, 'Receber imagens por e-mail é um recurso Premium. Peça a liberação ao administrador.'); end if;
  if p_vistas is null or p_vistas not between 1 and 24 then perform merger.erro(400, 'Escolha de 1 a 24 imagens.'); end if;
  if p_aceite is not true then perform merger.erro(400, 'Para enviar, é preciso concordar que as imagens não são privadas e podem ser usadas na divulgação do aplicativo. Recarregue a página e tente de novo.'); end if;
  if p_tamanho is null or p_tamanho < 1 or p_tamanho > merger.cfg('imagens_mb') * 1048576 then perform merger.erro(413, format('A cena passa de %s MB. Desligue algum modelo e tente de novo.', merger.cfg('imagens_mb'))); end if;
  if p_link is not null and p_link !~ '^[0-9a-f]{32}$' then perform merger.erro(400, 'O link do pedido veio inválido.'); end if;
  if p_grupo is not null and (p_link is null or p_grupo !~ '^[0-9a-f]{16,64}$' or not merger.vistas_validas(p_det, p_vistas)) or (p_sem is not null and (p_grupo is null or cardinality(p_sem) <> p_vistas)) then perform merger.erro(400, 'As vistas do pedido vieram inválidas.'); end if;
  perform pg_advisory_xact_lock(hashtext('pedido ' || quem::text));
  delete from merger.pedidos where uid = quem and estado = 'enviando';
  if exists (select 1 from merger.contas c where c.uid = quem and c.imagens_desde > now() - make_interval(days => merger.dias_de(quem)) and exists (select 1 from merger.pedidos q where q.uid = quem and q.estado <> 'falhou' and q.criado >= c.imagens_desde)) then
    if not merger.eh_equipe() and (select count(*) from merger.pedidos q join merger.contas c on c.uid = q.uid where q.uid = quem and q.estado <> 'falhou' and q.criado >= c.imagens_desde) >= merger.envios_limite(quem) then
      perform merger.erro(409, format('Sua conta já fez os %s envios deste período. O limite será restaurado em %s.', merger.envios_limite(quem), (select to_char((imagens_desde + make_interval(days => merger.dias_de(quem))) at time zone 'America/Sao_Paulo', 'DD/MM/YYYY "às" HH24:MI') from merger.contas where uid = quem))); end if;
  else insert into merger.contas (uid, email, limite_links, imagens_desde) select quem, u.email, coalesce(merger.cfg('links_por_conta'), 1), now() from auth.users u where u.id = quem on conflict (uid) do update set imagens_desde = now(); end if;
  if (select coalesce(sum(tamanho), 0) from merger.pedidos where estado in ('enviando', 'fila', 'fazendo')) + p_tamanho > merger.cfg('imagens_fila_mb') * 1048576 then perform merger.erro(507, 'Há muitos pedidos na fila agora. Tente de novo mais tarde.'); end if;
  select email into e from auth.users where id = quem; larg := merger.largura_da_conta(quem);
  insert into merger.pedidos (id, uid, email, titulo, link, vistas, tamanho, largura, aceite) values (n, quem, e, coalesce(nullif(left(trim(p_titulo), 200), ''), 'Projeto'), p_link, p_vistas, p_tamanho, larg, now());
  if p_grupo is not null then
    g := p_link || ':' || p_grupo;
    for x, i in select t.x, t.i from jsonb_array_elements(p_det) with ordinality t (x, i) loop
      d := null; if exists (select 1 from merger.computadores where aproveita) then d := merger.achar_vista(g, merger.tres(x -> 'p'), (x ->> 'giro')::float8, (x ->> 'olhar')::float8, (x ->> 'campo')::float8, merger.tres(x -> 'sol'), coalesce(x ->> 'corte', ''), coalesce((x ->> 'mao')::boolean, false), larg, n); end if;
      if d.pedido is null and coalesce(p_sem[i], false) then perform merger.erro(409, 'A fila mudou enquanto o pedido era preparado. Clique em Enviar pedido de novo.'); end if;
      insert into merger.vistas values (n, i, g, merger.tres(x -> 'p'), (x ->> 'giro')::float8, (x ->> 'olhar')::float8, (x ->> 'campo')::float8, merger.tres(x -> 'sol'), coalesce(x ->> 'corte', ''), coalesce((x ->> 'mao')::boolean, false), d.pedido, d.n, coalesce(p_sem[i], false));
    end loop;
  end if;
  if p_sala is not null and exists (select 1 from merger.plateia where sala = p_sala and uid = quem and dono) then insert into merger.destinos (pedido, uid, email) select n, uid, email from merger.plateia where sala = p_sala and uid <> quem and not dono order by entrou limit 100; end if;
  return jsonb_build_object('id', n, 'arquivo', n || '/cena', 'email', e);
end $$;
revoke execute on function merger.dias_de(uuid), merger.envios_limite(uuid) from public, anon, authenticated;

-- Valores padrão, editados na primeira linha da aba: os números valem para toda conta com o campo vazio (links: para as contas novas, que nascem com ele);
-- as chaves IFC, Unreal e sem marca valem para as contas novas; "imagens por e-mail" é imagens_gratis (toda conta confirmada).
insert into merger.config values ('padrao_ifc', '0'), ('padrao_unreal', '0'), ('padrao_sem_marca', '0') on conflict (chave) do nothing;
create function merger.conta_nova() returns trigger language plpgsql security definer set search_path = '' as $$ begin
  new.incluir_ifc := new.incluir_ifc or coalesce(merger.cfg('padrao_ifc'), 0) = 1; new.unreal := new.unreal or coalesce(merger.cfg('padrao_unreal'), 0) = 1;
  new.sem_marca := new.sem_marca or coalesce(merger.cfg('padrao_sem_marca'), 0) = 1; return new;
exception when others then raise warning 'merger.conta_nova: %', sqlerrm; return new; end $$;
create trigger merger_conta_nova before insert on merger.contas for each row execute function merger.conta_nova();

create table merger.premium_historico (id bigserial primary key, quando timestamptz not null default now(), quem uuid, computador text, email text not null, mudanca jsonb not null);
create index on merger.premium_historico (email, quando desc);
alter table merger.premium_historico enable row level security; revoke all on merger.premium_historico from public, anon, authenticated;

create function merger.conta_premium(c merger.contas) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('email', c.email, 'criado', c.criado, 'equipe', exists (select 1 from merger.equipe e where e.uid = c.uid),
    'limite_links', c.limite_links, 'links_criados', c.links_criados, 'limite_mb', c.limite_mb, 'ocupado_mb', round(merger.ocupado_por(c.uid) / 1048576.0, 1), 'cota_mb', merger.cota_mb(c.uid), 'incluir_ifc', c.incluir_ifc, 'unreal', c.unreal, 'imagens', c.imagens,
    'imagens_largura', c.imagens_largura, 'imagens_prontas', c.imagens_prontas, 'sem_marca', c.sem_marca, 'limite_envios', c.limite_envios, 'renovar_dias', c.renovar_dias,
    'envios_usados', case when c.imagens_desde > now() - make_interval(days => coalesce(c.renovar_dias, merger.cfg('renovar_dias')::int, 30)) then (select count(*) from merger.pedidos p where p.uid = c.uid and p.estado <> 'falhou' and p.criado >= c.imagens_desde) else 0 end,
    'renova_em', case when c.imagens_desde > now() - make_interval(days => coalesce(c.renovar_dias, merger.cfg('renovar_dias')::int, 30)) then c.imagens_desde + make_interval(days => coalesce(c.renovar_dias, merger.cfg('renovar_dias')::int, 30)) end,
    'pedidos', (select count(*) from merger.pedidos p where p.uid = c.uid), 'ultimo_pedido', (select max(p.criado) from merger.pedidos p where p.uid = c.uid),
    'mudou', (select jsonb_build_object('quando', h.quando, 'computador', h.computador) from merger.premium_historico h where lower(h.email) = lower(c.email) order by h.quando desc limit 1)) $$;

/* As contas (as mais novas primeiro, até 300), filtradas pelo e-mail, e os valores que valem quando um campo da conta está vazio. */
create function public.premium_contas(p_busca text default '') returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a mudar recursos Premium.'); end if;
  return jsonb_build_object('padrao', jsonb_build_object('links', merger.cfg('links_por_conta'), 'mb_por_link', merger.cfg('mb_por_link'), 'largura', merger.cfg('imagens_largura'), 'envios', merger.cfg('imagens_por_mes'), 'dias', coalesce(merger.cfg('renovar_dias'), 30), 'por_envio', 24, 'imagens_gratis', coalesce(merger.cfg('imagens_gratis'), 0) = 1,
      'ifc', coalesce(merger.cfg('padrao_ifc'), 0) = 1, 'unreal', coalesce(merger.cfg('padrao_unreal'), 0) = 1, 'sem_marca', coalesce(merger.cfg('padrao_sem_marca'), 0) = 1,
      'mudou', (select jsonb_build_object('quando', h.quando, 'computador', h.computador) from merger.premium_historico h where h.email = '(padrão)' order by h.quando desc limit 1)),
    'contas', coalesce((select jsonb_agg(merger.conta_premium(c) order by c.criado desc) from (select * from merger.contas c where c.email is not null and c.email ilike '%' || replace(replace(replace(coalesce(trim(p_busca), ''), '\', '\\'), '%', '\%'), '_', '\_') || '%' order by c.criado desc limit 300) c), '[]'));
end $$;

/* Muda só os campos enviados. Vazio (null) em limite_mb e imagens_largura volta ao valor padrão. */
create function public.premium_alterar(p_email text, p_campos jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c merger.contas; k text; ok text[] := array['limite_links', 'limite_mb', 'incluir_ifc', 'unreal', 'imagens', 'imagens_largura', 'sem_marca', 'limite_envios', 'renovar_dias', 'renovar_agora']; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a mudar recursos Premium.'); end if;
  if p_campos is null or jsonb_typeof(p_campos) <> 'object' or p_campos = '{}' then perform merger.erro(400, 'Nada para mudar.'); end if;
  for k in select jsonb_object_keys(p_campos) loop if not k = any (ok) then perform merger.erro(400, format('Campo desconhecido: %s.', k)); end if; end loop;
  for k in select unnest(array['incluir_ifc', 'unreal', 'imagens', 'sem_marca', 'renovar_agora']) loop
    if p_campos ? k and jsonb_typeof(p_campos -> k) <> 'boolean' then perform merger.erro(400, format('%s deve ser sim ou não.', k)); end if; end loop;
  if p_campos ? 'limite_links' and (jsonb_typeof(p_campos -> 'limite_links') <> 'number' or (p_campos ->> 'limite_links')::numeric not between 0 and 100000 or (p_campos ->> 'limite_links')::numeric % 1 <> 0) then perform merger.erro(400, 'O total de links vai de 0 a 100000.'); end if;
  if p_campos ? 'limite_mb' and jsonb_typeof(p_campos -> 'limite_mb') <> 'null' and (jsonb_typeof(p_campos -> 'limite_mb') <> 'number' or (p_campos ->> 'limite_mb')::numeric not between 1 and 10000000 or (p_campos ->> 'limite_mb')::numeric % 1 <> 0) then perform merger.erro(400, 'O espaço vai de 1 a 10000000 MB, ou fica vazio.'); end if;
  if p_campos ? 'imagens_largura' and jsonb_typeof(p_campos -> 'imagens_largura') <> 'null' and (jsonb_typeof(p_campos -> 'imagens_largura') <> 'number' or (p_campos ->> 'imagens_largura')::numeric not between 640 and 3840 or (p_campos ->> 'imagens_largura')::numeric % 1 <> 0) then perform merger.erro(400, 'A largura das imagens vai de 640 a 3840 pixels, ou fica vazia.'); end if;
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

/* Muda os valores padrão (a primeira linha da aba). */
create function public.premium_padrao(p_campos jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare k text; v jsonb; ch text; mapa jsonb := '{"limite_links":"links_por_conta","mb_por_link":"mb_por_link","limite_envios":"imagens_por_mes","renovar_dias":"renovar_dias","imagens_largura":"imagens_largura","imagens":"imagens_gratis","incluir_ifc":"padrao_ifc","unreal":"padrao_unreal","sem_marca":"padrao_sem_marca"}';
  faixa jsonb := '{"limite_links":[0,100000],"mb_por_link":[1,10000000],"limite_envios":[0,100000],"renovar_dias":[1,3650],"imagens_largura":[640,3840]}'; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a mudar recursos Premium.'); end if;
  if p_campos is null or jsonb_typeof(p_campos) <> 'object' or p_campos = '{}' then perform merger.erro(400, 'Nada para mudar.'); end if;
  for k, v in select * from jsonb_each(p_campos) loop
    ch := mapa ->> k; if ch is null then perform merger.erro(400, format('Campo desconhecido: %s.', k)); end if;
    if faixa ? k then
      if jsonb_typeof(v) <> 'number' or v::text::numeric % 1 <> 0 or v::text::numeric not between (faixa -> k ->> 0)::numeric and (faixa -> k ->> 1)::numeric then perform merger.erro(400, format('%s vai de %s a %s.', k, faixa -> k ->> 0, faixa -> k ->> 1)); end if;
      insert into merger.config values (ch, v::text) on conflict (chave) do update set valor = excluded.valor;
    else
      if jsonb_typeof(v) <> 'boolean' then perform merger.erro(400, format('%s deve ser sim ou não.', k)); end if;
      insert into merger.config values (ch, case when v::text = 'true' then '1' else '0' end) on conflict (chave) do update set valor = excluded.valor;
    end if;
  end loop;
  insert into merger.premium_historico (quem, computador, email, mudanca) values (auth.uid(), (select nome from merger.computadores where uid = auth.uid()), '(padrão)', p_campos);
  return public.premium_contas('(nenhuma)') -> 'padrao';
end $$;

/* As últimas mudanças, de uma conta ou de todas. */
create function public.premium_historico(p_email text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a mudar recursos Premium.'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('quando', h.quando, 'computador', h.computador, 'email', h.email, 'mudanca', h.mudanca) order by h.quando desc)
    from (select * from merger.premium_historico h where p_email is null or lower(h.email) = lower(trim(p_email)) order by h.quando desc limit 100) h), '[]');
end $$;

/* Para a Central, ao calcular um pedido: os recursos Premium de quem pediu que mudam o cálculo. */
create function public.recursos_do_pedido(p_id text) returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  return jsonb_build_object('sem_marca', coalesce((select c.sem_marca from merger.pedidos p join merger.contas c on c.uid = p.uid where p.id = p_id), false));
end $$;

revoke execute on function merger.conta_premium(merger.contas) from public, anon, authenticated;
revoke execute on function merger.conta_nova() from public, anon, authenticated;
revoke execute on function public.premium_padrao(jsonb) from public, anon; grant execute on function public.premium_padrao(jsonb) to authenticated;
revoke execute on function public.premium_contas(text), public.premium_alterar(text, jsonb), public.premium_historico(text), public.recursos_do_pedido(text) from public, anon;
grant execute on function public.premium_contas(text), public.premium_alterar(text, jsonb), public.premium_historico(text), public.recursos_do_pedido(text) to authenticated;
