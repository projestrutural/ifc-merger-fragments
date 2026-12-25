-- Uma conta pode fazer outro pedido sem esperar o anterior ficar pronto, dentro do limite de 30 dias. A janela de capturas mostra quantos envios a conta já fez, quantos restam e quando volta a poder enviar.
-- O período de 30 dias começa no primeiro envio; no fim dele o limite volta inteiro, de uma vez.
alter table merger.contas add column imagens_desde timestamptz;
comment on column merger.contas.imagens_desde is 'Primeiro envio de imagens do período de 30 dias em curso.';
update merger.contas c set imagens_desde = p.d from (select uid, min(criado) as d from merger.pedidos where estado in ('fila', 'fazendo', 'pronto') and criado > now() - interval '30 days' group by uid) p where p.uid = c.uid;
insert into merger.contas (uid, email, limite_links, imagens_desde) select p.uid, min(p.email), coalesce(merger.cfg('links_por_conta'), 1), min(p.criado) from merger.pedidos p where p.uid is not null and p.estado in ('fila', 'fazendo', 'pronto') and p.criado > now() - interval '30 days' group by p.uid on conflict (uid) do nothing;
create function merger.envios_de(u uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  with c as (select imagens_desde as desde from merger.contas where uid = u and imagens_desde > now() - interval '30 days'),
    p as (select count(*) as n from merger.pedidos where uid = u and estado in ('fila', 'fazendo', 'pronto') and criado >= coalesce((select desde from c), now() - case when merger.eh_equipe() then interval '30 days' else interval '0' end))
  select jsonb_build_object('usados', p.n, 'limite', case when not merger.eh_equipe() then merger.cfg('imagens_por_mes')::int end, 'andamento', (select count(*) from merger.pedidos where uid = u and estado in ('fila', 'fazendo')),
    'volta', case when p.n > 0 then (select extract(epoch from desde + interval '30 days') from c) end) from p $$;
revoke execute on function merger.envios_de(uuid) from public, anon, authenticated;
create or replace function public.minha_conta() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('equipe', merger.eh_equipe(), 'diasLink', merger.cfg('dias_link'), 'limiteArquivoMB', merger.cfg('limite_arquivo_mb'), 'email', (select email from auth.users where id = auth.uid()),
    'limiteLinks', case when not merger.eh_equipe() then coalesce((select limite_links from merger.contas where uid = auth.uid()), merger.cfg('links_por_conta')) end,
    'linksCriados', coalesce((select links_criados from merger.contas where uid = auth.uid()), 0),
    'imagensLargura', merger.largura_da_conta(auth.uid()),
    'imagensServico', (select remetente from merger.computadores where remetente is not null order by visto desc nulls last limit 1),
    'imagensProntas', coalesce((select imagens_prontas from merger.contas where uid = auth.uid()), 0),
    'imagensEnvios', merger.envios_de(auth.uid()),
    'recursos', jsonb_build_object('ifc', merger.tem_recurso('ifc'), 'unreal', merger.tem_recurso('unreal'), 'imagens', merger.tem_recurso('imagens'))) $$;
/* Só o limite de 30 dias e o tamanho da fila seguram um pedido novo; o anterior pode ainda estar na fila. */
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
  if exists (select 1 from merger.contas c where c.uid = quem and c.imagens_desde > now() - interval '30 days' and exists (select 1 from merger.pedidos q where q.uid = quem and q.estado <> 'falhou' and q.criado >= c.imagens_desde)) then
    if not merger.eh_equipe() and (select count(*) from merger.pedidos q join merger.contas c on c.uid = q.uid where q.uid = quem and q.estado <> 'falhou' and q.criado >= c.imagens_desde) >= merger.cfg('imagens_por_mes') then
      perform merger.erro(409, format('Sua conta já fez os %s envios deste período. O limite será restaurado em %s.', merger.cfg('imagens_por_mes'), (select to_char((imagens_desde + interval '30 days') at time zone 'America/Sao_Paulo', 'DD/MM/YYYY "às" HH24:MI') from merger.contas where uid = quem))); end if;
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
/* Ordem da fila: como na base_12, e cada pedido anterior da mesma conta ainda sem resposta vale 30 minutos a mais, para uma pessoa não segurar a vez das outras.
   Numeração: dois computadores podem calcular pedidos da mesma conta ao mesmo tempo, então conta também o que está sendo feito. */
create or replace function public.pegar_imagens(p_aproveita boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$ declare p merger.pedidos; lixo jsonb; v merger.vistas; d merger.vistas; num int; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.computadores set visto = now(), aproveita = coalesce(p_aproveita, false) where uid = auth.uid();
  delete from merger.pedidos where estado = 'enviando' and criado < now() - interval '1 day'; delete from merger.pedidos where estado in ('pronto', 'falhou') and criado < now() - interval '90 days';
  update merger.pedidos set estado = 'falhou', erro = coalesce(erro, 'sem resposta'), fim = now() where estado = 'fazendo' and inicio < now() - interval '6 hours' and tentativas >= 3;
  select coalesce(jsonb_agg(o.name), '[]') into lixo from storage.objects o where o.bucket_id = 'imagens' and not exists (select 1 from merger.pedidos q where q.id = split_part(o.name, '/', 1) and q.estado in ('enviando', 'fila', 'fazendo'))
    and not exists (select 1 from merger.vistas x join merger.pedidos q on q.id = x.pedido join merger.pedidos s on s.id = x.de_pedido where x.de_pedido = split_part(o.name, '/', 1) and x.sem_cena and q.estado in ('enviando', 'fila', 'fazendo') and s.estado = 'falhou');
  -- chegaram juntos, antes de um saber do outro: o que já ficou pronto serve
  if p_aproveita then for v in select x.* from merger.vistas x join merger.pedidos q on q.id = x.pedido where q.estado = 'fila' and x.de_pedido is null and exists (select 1 from merger.vistas y join merger.pedidos s on s.id = y.pedido where y.grupo = x.grupo and y.pedido <> x.pedido and s.estado = 'pronto') loop
    d := merger.achar_vista(v.grupo, v.p, v.giro, v.olhar, v.campo, v.sol, v.corte, v.mao, (select largura from merger.pedidos where id = v.pedido), v.pedido, auth.uid());
    if d.pedido is not null and not exists (select 1 from merger.vistas y join merger.pedidos s on s.id = y.pedido where y.de_pedido = v.pedido and y.de_n = v.n and s.estado in ('enviando', 'fila', 'fazendo')) then update merger.vistas set de_pedido = d.pedido, de_n = d.n where pedido = v.pedido and n = v.n; end if;
  end loop; end if;
  select q.* into p from merger.pedidos q, lateral (select case when count(*) = 0 then q.vistas else count(*) filter (where x.de_pedido is null) end as novas from merger.vistas x where x.pedido = q.id) c
    where (p_aproveita or not exists (select 1 from merger.vistas x where x.pedido = q.id and x.sem_cena)) and (q.estado = 'fila' or (q.estado = 'fazendo' and q.inicio < now() - interval '6 hours'))
      and (q.criado < now() - interval '1 day' or not exists (select 1 from merger.vistas x join merger.pedidos s on s.id = x.de_pedido where x.pedido = q.id and (s.estado in ('fila', 'fazendo') or (s.computador is not null and s.computador <> auth.uid()))))
    order by c.novas > 0, q.criado + c.novas * interval '3 minutes' + interval '30 minutes' * (select count(*) from merger.pedidos o where o.uid = q.uid and o.id <> q.id and o.estado in ('fila', 'fazendo') and (o.criado, o.id) < (q.criado, q.id)) limit 1 for update of q skip locked;
  if p.id is null then return jsonb_build_object('pedido', null, 'apagar', lixo); end if;
  if p.uid is not null then perform pg_advisory_xact_lock(hashtext('numera ' || p.uid::text)); end if;
  num := greatest(coalesce((select imagens_prontas from merger.contas where uid = p.uid), 0), coalesce((select max(primeira + vistas - 1) from merger.pedidos where uid = p.uid and id <> p.id and estado in ('fazendo', 'pronto')), 0)) + 1;
  update merger.pedidos set estado = 'fazendo', inicio = now(), tentativas = tentativas + 1, primeira = num where id = p.id;
  return jsonb_build_object('pedido', jsonb_build_object('id', p.id, 'email', p.email, 'titulo', p.titulo, 'link', p.link, 'vistas', p.vistas, 'largura', p.largura, 'primeira', num, 'tentativa', p.tentativas + 1, 'arquivo', p.id || '/cena',
    'tambem', coalesce((select jsonb_agg(x.email order by x.email) from merger.destinos x where x.pedido = p.id), '[]'),
    'reuso', coalesce((select jsonb_agg(jsonb_build_object('n', x.n, 'de', x.de_pedido, 'm', x.de_n) order by x.n) from merger.vistas x where p_aproveita and x.pedido = p.id and x.de_pedido is not null), '[]')), 'apagar', lixo);
end $$;
