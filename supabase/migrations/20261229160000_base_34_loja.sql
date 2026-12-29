-- base_34: loja de cotas e recursos Premium. Pacotes (pagos uma vez) e planos (todo mês), pelo Mercado Pago (função "loja").
-- Só vê a loja quem está em merger.loja_acesso, até "loja_aberta" passar a 1 (Dashboard, aba Loja).
create table merger.loja_itens (
  id text primary key, tipo text not null check (tipo in ('pacote', 'plano')), nome text not null, descricao text not null default '', preco int not null check (preco between 100 and 10000000), -- centavos
  concede jsonb not null, ordem int not null default 0, ativo boolean not null default true);
comment on column merger.loja_itens.concede is 'envios e links: somam à conta e não vencem. largura, sem_marca, unreal e dias_link: valem por "dias" (no plano, enquanto for pago; sem "dias", não vencem).';
create table merger.loja_acesso (email text primary key check (email = lower(email)));
create table merger.compras (
  id text primary key default merger.codigo(), uid uuid references auth.users on delete set null, email text not null, item text not null, tipo text not null, nome text not null, preco int not null, concede jsonb not null,
  estado text not null default 'criada' check (estado in ('criada', 'pendente', 'paga', 'recusada', 'devolvida', 'cancelada')), ref text, criado timestamptz not null default now(), pago timestamptz, vence timestamptz);
create index on merger.compras (uid, criado); create index on merger.compras (criado);
create table merger.pagamentos (id text primary key, compra text not null references merger.compras, estado text not null, valor int not null, quando timestamptz not null default now(), mudou timestamptz not null default now());
do $$ declare t text; begin foreach t in array array['loja_itens', 'loja_acesso', 'compras', 'pagamentos'] loop
  execute format('alter table merger.%I enable row level security', t); execute format('revoke all on merger.%I from public, anon, authenticated', t); end loop; end $$;
insert into merger.config values ('loja_aberta', '0') on conflict (chave) do nothing;
insert into merger.loja_acesso values ('projetos@projestrutural.com.br');
insert into merger.loja_itens (id, tipo, nome, descricao, preco, concede, ordem) values
  ('plano-essencial', 'plano', 'Essencial', 'Para mostrar seus projetos com frequência.', 5900, '{"envios": 10, "links": 5, "dias_link": 90}', 1),
  ('plano-profissional', 'plano', 'Profissional', 'Para escritórios que apresentam toda semana.', 14900, '{"envios": 30, "links": 20, "dias_link": 180, "largura": 3840, "sem_marca": 1, "unreal": 1}', 2),
  ('envios-10', 'pacote', '10 envios de imagens', 'Até 24 imagens fotorrealistas em cada envio.', 4900, '{"envios": 10}', 10),
  ('envios-30', 'pacote', '30 envios de imagens', 'Até 24 imagens fotorrealistas em cada envio.', 11900, '{"envios": 30}', 11),
  ('links-5', 'pacote', '5 links', 'Para compartilhar modelos e tours.', 2900, '{"links": 5, "dias_link": 90}', 20),
  ('links-20', 'pacote', '20 links', 'Para compartilhar modelos e tours.', 8900, '{"links": 20, "dias_link": 90}', 21),
  ('acabamento-30', 'pacote', '4K sem marca d''água', 'Imagens em 3840 × 2160, sem a nossa marca.', 3900, '{"largura": 3840, "sem_marca": 1, "dias": 30}', 30),
  ('unreal-30', 'pacote', 'Unreal Engine', 'Abre o tour no Unreal Engine do seu computador.', 4900, '{"unreal": 1, "dias": 30}', 40);

alter table merger.contas add column links_comprados int not null default 0, add column envios_saldo int not null default 0;
alter table merger.pedidos add column extra boolean not null default false;
comment on column merger.pedidos.extra is 'Usou um envio comprado, e não o do período.';
/* O envio comprado volta para o saldo se o pedido falhar ou não chegar a ser enviado. */
create function merger.saldo_do_pedido() returns trigger language plpgsql security definer set search_path = '' as $$ declare d int := 0; quem uuid; begin
  if tg_op <> 'INSERT' then quem := old.uid; if old.extra and old.estado <> 'falhou' then d := d + 1; end if; end if;
  if tg_op <> 'DELETE' then quem := new.uid; if new.extra and new.estado <> 'falhou' then d := d - 1; end if; elsif old.estado <> 'enviando' then return old; end if;
  if d <> 0 then update merger.contas set envios_saldo = envios_saldo + d where uid = quem; end if; return coalesce(new, old); end $$;
revoke execute on function merger.saldo_do_pedido() from public, anon, authenticated;
create trigger merger_saldo_do_pedido after insert or delete or update of extra, estado on merger.pedidos for each row execute function merger.saldo_do_pedido();

create function merger.loja_pode(u uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users x where x.id = u and x.email is not null and x.email_confirmed_at is not null and not coalesce(x.is_anonymous, false) and (coalesce(merger.cfg('loja_aberta'), 0) = 1 or exists (select 1 from merger.loja_acesso a where a.email = lower(x.email)))) $$;
/* O maior valor de um recurso entre as compras que estão valendo; 0 = nenhuma. */
create function merger.comprado(u uuid, campo text) returns int language sql stable security definer set search_path = '' as $$
  select coalesce(max((c.concede ->> campo)::int), 0) from merger.compras c where c.uid = u and c.pago is not null and c.estado in ('paga', 'cancelada') and (c.vence is null or c.vence > now()) $$;
revoke execute on function merger.loja_pode(uuid), merger.comprado(uuid, text) from public, anon, authenticated;

-- As cotas passam a contar o que foi comprado. Cada troca tem de achar o trecho exatamente uma vez.
create function pg_temp.troca(esq text, f text, variadic t text[]) returns void language plpgsql as $f$
declare o oid; d text; i int; begin
  select p.oid into strict o from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = esq and p.proname = f; d := pg_get_functiondef(o);
  for i in 1 .. array_length(t, 1) / 2 loop
    if (length(d) - length(replace(d, t[2 * i - 1], ''))) <> length(t[2 * i - 1]) then raise exception 'base_34: % não tem o trecho % uma vez', f, i; end if;
    d := replace(d, t[2 * i - 1], t[2 * i]); end loop;
  execute d; end $f$;
select pg_temp.troca('merger', 'tem_recurso', $x$ from merger.contas c where c.uid = auth.uid()), false)$x$, $x$ from merger.contas c where c.uid = auth.uid()), false)
    or (r = 'unreal' and merger.comprado(auth.uid(), 'unreal') > 0) or (r = 'imagens' and (merger.comprado(auth.uid(), 'envios') > 0 or exists (select 1 from merger.contas c where c.uid = auth.uid() and c.envios_saldo > 0)))$x$);
select pg_temp.troca('merger', 'cota_mb', $x$coalesce(c.limite_mb, merger.cfg('mb_por_link') * greatest(c.limite_links, 1))$x$, $x$coalesce(c.limite_mb, merger.cfg('mb_por_link') * greatest(c.limite_links, 1)) + merger.cfg('mb_por_link') * greatest(c.links_comprados, 0)$x$);
select pg_temp.troca('merger', 'dias_link_de', 'select coalesce((', 'select greatest(merger.comprado(u, ''dias_link''), coalesce((', $x$merger.cfg('dias_link')::int, 30)$x$, $x$merger.cfg('dias_link')::int, 30))$x$);
select pg_temp.troca('merger', 'largura_da_conta', $x$coalesce((select imagens_largura from merger.contas where uid = u), case when merger.eh_equipe() then 3840 end)$x$, $x$greatest((select imagens_largura from merger.contas where uid = u), case when merger.eh_equipe() and (select imagens_largura from merger.contas where uid = u) is null then 3840 end, nullif(merger.comprado(u, 'largura'), 0))$x$);
-- O limite mostrado inclui os envios comprados: os que restam e os que já foram usados neste período.
select pg_temp.troca('merger', 'envios_de', $x$then merger.envios_limite(u) end$x$, $x$then merger.envios_limite(u) + greatest(0, coalesce((select envios_saldo from merger.contas where uid = u), 0)) + (select count(*) from merger.pedidos e where e.uid = u and e.extra and e.estado in ('fila', 'fazendo', 'pronto') and e.criado >= coalesce((select desde from c), now())) end, 'incluidos', merger.envios_limite(u)$x$);
select pg_temp.troca('public', 'pedir_imagens', 'd merger.vistas; g text; begin', 'd merger.vistas; g text; comprado boolean := false; begin',
  $x$q.estado <> 'falhou' and q.criado >= c.imagens_desde) >= merger.envios_limite(quem) then$x$, $x$q.estado <> 'falhou' and not q.extra and q.criado >= c.imagens_desde) >= merger.envios_limite(quem) then
      if (select envios_saldo from merger.contas where uid = quem) > 0 then comprado := true; else$x$,
  $x$from merger.contas where uid = quem))); end if;$x$, $x$from merger.contas where uid = quem))); end if; end if;$x$,
  '  if p_grupo is not null then
    g :=', '  if comprado then update merger.pedidos set extra = true where id = n; end if;
  if p_grupo is not null then
    g :=');
select pg_temp.troca('public', 'criar_link', 'from merger.contas where uid = quem for update;', 'from merger.contas where uid = quem for update; ct.limite_links := ct.limite_links + ct.links_comprados;');
select pg_temp.troca('public', 'concluir_link', 'links_criados < limite_links;', 'links_criados < limite_links + links_comprados;');
select pg_temp.troca('public', 'minha_conta', '(select limite_links from merger.contas', '(select limite_links + links_comprados from merger.contas',
  $x$'semMarca', coalesce($x$, $x$'loja', merger.loja_pode(auth.uid()), 'semMarca', merger.comprado(auth.uid(), 'sem_marca') > 0 or coalesce($x$);
select pg_temp.troca('public', 'recursos_do_pedido', $x$coalesce(c.sem_marca, false)$x$, $x$coalesce(c.sem_marca, false) or merger.comprado(p.uid, 'sem_marca') > 0$x$);
select pg_temp.troca('merger', 'conta_premium', $x$'links_criados', c.links_criados$x$, $x$'links_criados', c.links_criados, 'links_comprados', c.links_comprados, 'envios_saldo', greatest(c.envios_saldo, 0)$x$);
drop function pg_temp.troca(text, text, text[]);

-- ---- Quem compra ----
create function merger.compra_json(c merger.compras) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'item', c.item, 'tipo', c.tipo, 'nome', c.nome, 'preco', c.preco, 'concede', c.concede, 'estado', c.estado, 'criado', c.criado, 'pago', c.pago, 'vence', c.vence, 'valendo', c.pago is not null and c.estado in ('paga', 'cancelada') and (c.vence is null or c.vence > now())) $$;
create function public.loja_ver() returns jsonb language plpgsql stable security definer set search_path = '' as $$ declare u uuid := auth.uid(); begin
  if not merger.loja_pode(u) then perform merger.erro(403, 'A loja ainda não está aberta para esta conta.'); end if;
  return jsonb_build_object('aberta', coalesce(merger.cfg('loja_aberta'), 0) = 1, 'conta', public.minha_conta() || jsonb_build_object('enviosSaldo', greatest(0, coalesce((select envios_saldo from merger.contas where uid = u), 0))), 'mb_por_link', merger.cfg('mb_por_link'),
    'itens', coalesce((select jsonb_agg(to_jsonb(i) - 'ativo' order by i.ordem, i.preco) from merger.loja_itens i where i.ativo), '[]'),
    'compras', coalesce((select jsonb_agg(merger.compra_json(c) order by c.criado desc) from (select * from merger.compras where uid = u and (estado <> 'criada' or criado > now() - interval '1 day') order by criado desc limit 50) c), '[]')); end $$;
/* A função "loja" chama com a conta de quem compra; o preço é sempre o daqui. */
create function public.loja_pedir(p_item text) returns jsonb language plpgsql security definer set search_path = '' as $$ declare u uuid; i merger.loja_itens; c merger.compras; begin
  if not merger.loja_pode(auth.uid()) then perform merger.erro(403, 'A loja ainda não está aberta para esta conta.'); end if;
  u := auth.uid(); perform pg_advisory_xact_lock(hashtext('loja ' || u::text));
  select * into i from merger.loja_itens where id = p_item and ativo; if i.id is null then perform merger.erro(404, 'Este item não está mais à venda.'); end if;
  if i.tipo = 'plano' and exists (select 1 from merger.compras where uid = u and tipo = 'plano' and estado = 'paga' and vence > now()) then perform merger.erro(409, 'Sua conta já tem um plano. Cancele o atual antes de assinar outro.'); end if;
  if (select count(*) from merger.compras where uid = u and criado > now() - interval '1 day') >= 30 then perform merger.erro(429, 'Muitos pedidos hoje. Tente de novo amanhã.'); end if;
  insert into merger.contas (uid, email, limite_links) select u, email, coalesce(merger.cfg('links_por_conta'), 1) from auth.users where id = u on conflict (uid) do nothing;
  insert into merger.compras (uid, email, item, tipo, nome, preco, concede) select u, email, i.id, i.tipo, i.nome, i.preco, i.concede from auth.users where id = u returning * into c;
  return merger.compra_json(c) || jsonb_build_object('email', c.email); end $$;
create function public.loja_minha(p_compra text) returns jsonb language plpgsql stable security definer set search_path = '' as $$ declare c merger.compras; begin
  select * into c from merger.compras where id = p_compra and uid = auth.uid(); if c.id is null then perform merger.erro(404, 'Compra não encontrada.'); end if;
  return merger.compra_json(c) || jsonb_build_object('ref', c.ref); end $$;

-- ---- Só a função "loja", com a chave de serviço, depois de perguntar ao Mercado Pago ----
create function public.loja_ligar(p_compra text, p_ref text) returns void language sql security definer set search_path = '' as $$ update merger.compras set ref = p_ref where id = p_compra and estado = 'criada' $$;
/* Cada pagamento conta uma vez, quantos avisos chegarem. Devolvido ou contestado, o que ele deu sai da conta. */
create function public.loja_pagamento(p_compra text, p_pagamento text, p_estado text, p_centavos int, p_moeda text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c merger.compras; antes text; e text := case when p_estado = 'approved' then 'aprovado' when p_estado in ('refunded', 'charged_back') then 'devolvido' when p_estado in ('rejected', 'cancelled') then 'recusado' else 'pendente' end; s int := 0; begin
  select * into c from merger.compras where id = p_compra for update; if c.id is null then perform merger.erro(404, 'Compra não encontrada.'); end if;
  if e = 'aprovado' and (p_moeda is distinct from 'BRL' or p_centavos is null or p_centavos < c.preco) then e := 'divergente'; end if;
  select estado into antes from merger.pagamentos where id = p_pagamento; if antes = e or antes = 'devolvido' then return merger.compra_json(c); end if;
  if antes = 'aprovado' and e <> 'devolvido' then return merger.compra_json(c); end if; -- um aviso atrasado não desfaz o pagamento
  insert into merger.pagamentos (id, compra, estado, valor) values (p_pagamento, c.id, e, coalesce(p_centavos, 0)) on conflict (id) do update set estado = excluded.estado, valor = excluded.valor, mudou = now() where merger.pagamentos.compra = excluded.compra;
  if not found then perform merger.erro(409, 'Este pagamento é de outra compra.'); end if;
  if e = 'aprovado' then s := 1; update merger.compras set estado = case when estado = 'cancelada' then estado else 'paga' end, pago = coalesce(pago, now()),
      vence = case when c.tipo = 'plano' then now() + interval '1 month 3 days' when c.concede ? 'dias' then greatest(now(), coalesce((select max(vence) from merger.compras o where o.uid = c.uid and o.item = c.item and o.estado = 'paga'), now())) + make_interval(days => (c.concede ->> 'dias')::int) end where id = c.id returning * into c;
  elsif e = 'devolvido' and (antes = 'aprovado' or (c.pago is null and coalesce(p_centavos, 0) >= c.preco)) then if antes = 'aprovado' then s := -1; end if; update merger.compras set estado = 'devolvida', vence = now() where id = c.id returning * into c;
  elsif e <> 'devolvido' and c.pago is null then update merger.compras set estado = case e when 'recusado' then 'recusada' else 'pendente' end where id = c.id returning * into c; end if;
  if s <> 0 and c.uid is not null then update merger.contas set links_comprados = greatest(0, links_comprados + s * coalesce((c.concede ->> 'links')::int, 0)), envios_saldo = envios_saldo + s * coalesce((c.concede ->> 'envios')::int, 0) where uid = c.uid;
    insert into merger.premium_historico (quem, computador, email, mudanca) values (c.uid, 'loja', c.email, jsonb_build_object(case when s > 0 then 'comprou' else 'devolveu' end, c.nome)); end if;
  return merger.compra_json(c); end $$;
/* Plano cancelado vale até o fim do que já foi pago. */
create function public.loja_cancelada(p_compra text) returns jsonb language plpgsql security definer set search_path = '' as $$ declare c merger.compras; begin
  update merger.compras set estado = case when pago is null then 'recusada' else 'cancelada' end where id = p_compra and tipo = 'plano' and estado in ('criada', 'pendente', 'paga') returning * into c;
  if c.id is null then select * into c from merger.compras where id = p_compra; end if; return merger.compra_json(c); end $$;

-- ---- A gestão, na dashboard: a pessoa da equipe que pode editar o Premium ----
create function public.loja_gestao() returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin
  if not merger.autoriza_premium() then perform merger.erro(403, 'Sua conta não administra a loja.'); end if;
  return jsonb_build_object('aberta', coalesce(merger.cfg('loja_aberta'), 0) = 1, 'acesso', coalesce((select jsonb_agg(email order by email) from merger.loja_acesso), '[]'), 'itens', (select jsonb_agg(to_jsonb(i) order by i.ordem, i.preco) from merger.loja_itens i),
    'recebido_30', coalesce((select sum(valor) from merger.pagamentos where estado = 'aprovado' and quando > now() - interval '30 days'), 0), 'planos', (select count(*) from merger.compras where tipo = 'plano' and estado = 'paga' and vence > now()),
    'divergentes', (select count(*) from merger.pagamentos where estado = 'divergente'), 'espaco_mb', merger.cfg('limite_contas_mb'), 'espaco_usado_mb', round(merger.ocupado_contas() / 1048576.0, 1),
    'vendas', coalesce((select jsonb_agg(merger.compra_json(c) || jsonb_build_object('email', c.email) order by c.criado desc) from (select * from merger.compras order by criado desc limit 100) c), '[]')); end $$;
create function public.loja_item(p_id text, p_campos jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$ declare k text; v jsonb; n jsonb; begin
  if not merger.autoriza_premium() then perform merger.erro(403, 'Sua conta não administra a loja.'); end if;
  select concede into n from merger.loja_itens where id = p_id for update; if n is null then perform merger.erro(404, 'Item não encontrado.'); end if;
  if jsonb_typeof(p_campos) is distinct from 'object' then perform merger.erro(400, 'Nada para mudar.'); end if;
  for k, v in select * from jsonb_each(p_campos) loop
    if k in ('nome', 'descricao') then if jsonb_typeof(v) <> 'string' or length(v #>> '{}') not between (case k when 'nome' then 1 else 0 end) and (case k when 'nome' then 60 else 200 end) then perform merger.erro(400, 'Texto vazio ou longo demais.'); end if;
    elsif k = 'ativo' then if jsonb_typeof(v) <> 'boolean' then perform merger.erro(400, 'Ativo deve ser sim ou não.'); end if;
    elsif k = 'preco' then if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric not between 100 and 10000000 or (v #>> '{}')::numeric % 1 <> 0 then perform merger.erro(400, 'O preço vai de R$ 1,00 a R$ 100.000,00.'); end if;
    elsif k in ('envios', 'links', 'dias', 'dias_link') and n ? k then if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric not between 1 and 3650 or (v #>> '{}')::numeric % 1 <> 0 then perform merger.erro(400, 'Use um número de 1 a 3650.'); end if; n := n || jsonb_build_object(k, v);
    else perform merger.erro(400, format('Campo desconhecido: %s.', k)); end if; end loop;
  update merger.loja_itens set nome = coalesce(p_campos ->> 'nome', nome), descricao = coalesce(p_campos ->> 'descricao', descricao), preco = coalesce((p_campos ->> 'preco')::int, preco), ativo = coalesce((p_campos ->> 'ativo')::boolean, ativo), concede = n where id = p_id;
  return public.loja_gestao(); end $$;
create function public.loja_abrir(p_aberta boolean, p_emails text[]) returns jsonb language plpgsql security definer set search_path = '' as $$ begin
  if not merger.autoriza_premium() then perform merger.erro(403, 'Sua conta não administra a loja.'); end if;
  if p_aberta is null or p_emails is null or cardinality(p_emails) > 200 or exists (select 1 from unnest(p_emails) e where e is null or e !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then perform merger.erro(400, 'Há um e-mail inválido na lista.'); end if;
  delete from merger.loja_acesso where true; insert into merger.loja_acesso select distinct lower(e) from unnest(p_emails) e; update merger.config set valor = case when p_aberta then '1' else '0' end where chave = 'loja_aberta';
  return public.loja_gestao(); end $$;
revoke execute on function merger.compra_json(merger.compras) from public, anon, authenticated;
do $$ declare f text; begin
  foreach f in array array['loja_ver()', 'loja_pedir(text)', 'loja_minha(text)', 'loja_gestao()', 'loja_item(text, jsonb)', 'loja_abrir(boolean, text[])'] loop execute 'revoke execute on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop;
  foreach f in array array['loja_ligar(text, text)', 'loja_pagamento(text, text, text, int, text)', 'loja_cancelada(text)'] loop execute 'revoke execute on function public.' || f || ' from public, anon, authenticated'; execute 'grant execute on function public.' || f || ' to service_role'; end loop; end $$;
notify pgrst, 'reload schema';
