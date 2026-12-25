-- Visita guiada: as imagens que o apresentador pede vão também para quem assiste com a conta conectada; o pedido e a cota são só dele.
-- E muita gente do mesmo link pede as mesmas vistas. Cada vista é calculada uma vez só; os outros pedidos recebem a mesma imagem,
-- com a legenda e os dados de cada um. O aplicativo pergunta antes (casar_imagens) e nem envia o modelo das vistas que já existem.
alter table merger.computadores add column aproveita boolean not null default false;
comment on column merger.computadores.aproveita is 'O programa deste computador sabe usar de novo uma imagem pronta. Enquanto nenhum souber, todo pedido leva o modelo e é calculado inteiro.';
create table merger.vistas (
  pedido text not null references merger.pedidos (id) on delete cascade, n int not null, grupo text not null, p float8[] not null, giro float8 not null, olhar float8 not null, campo float8 not null, sol float8[] not null, corte text not null default '', mao boolean not null,
  de_pedido text, de_n int, sem_cena boolean not null default false, primary key (pedido, n));
create index on merger.vistas (grupo) where de_pedido is null; create index on merger.vistas (de_pedido) where de_pedido is not null;
comment on table merger.vistas is 'Vistas de cada pedido feito a partir de um link. de_pedido/de_n: a vista de outro pedido cuja imagem serve; sem_cena: o modelo não veio neste pedido.';
alter table merger.vistas enable row level security; revoke all on merger.vistas from public, anon, authenticated;

create function merger.vistas_validas(v jsonb, quantas int) returns boolean language plpgsql immutable set search_path = '' as $$ begin
  if v is null or jsonb_typeof(v) <> 'array' or jsonb_array_length(v) <> quantas or quantas not between 1 and 24 or length(v::text) > 20000 then return false; end if;
  return not exists (select 1 from jsonb_array_elements(v) x where jsonb_typeof(x) <> 'object' or jsonb_typeof(x -> 'p') is distinct from 'array' or jsonb_array_length(x -> 'p') <> 3 or jsonb_typeof(x -> 'sol') is distinct from 'array' or jsonb_array_length(x -> 'sol') <> 3
    or jsonb_typeof(x -> 'giro') is distinct from 'number' or jsonb_typeof(x -> 'olhar') is distinct from 'number' or jsonb_typeof(x -> 'campo') is distinct from 'number' or length(coalesce(x ->> 'corte', '')) > 200
    or exists (select 1 from jsonb_array_elements((x -> 'p') || (x -> 'sol')) c where jsonb_typeof(c) <> 'number'));
end $$;
create function merger.tres(a jsonb) returns float8[] language sql immutable set search_path = '' as $$ select array[(a ->> 0)::float8, (a ->> 1)::float8, (a ->> 2)::float8] $$;
/* A imagem de outro pedido que serve para esta vista: mesmo link e mesmos acabamentos, quase o mesmo lugar e a mesma direção. Uma foto feita à mão tem o enquadramento de quem a fez: só serve se for praticamente igual.
   `so`: só imagens prontas deste computador. */
create function merger.achar_vista(g text, v_p float8[], v_giro float8, v_olhar float8, v_campo float8, v_sol float8[], v_corte text, v_mao boolean, larg int, menos text, so uuid default null) returns merger.vistas language sql stable set search_path = '' as $$
  select x.* from merger.vistas x join merger.pedidos q on q.id = x.pedido, lateral (select sqrt((x.p[1] - v_p[1]) ^ 2 + (x.p[2] - v_p[2]) ^ 2 + (x.p[3] - v_p[3]) ^ 2) as longe, abs(atan2(sin(x.giro - v_giro), cos(x.giro - v_giro))) as gira, case when v_mao or x.mao then 0.3 else 1.5 end as m) d
  where x.grupo = g and x.de_pedido is null and x.pedido is distinct from menos and q.largura >= larg and x.corte = v_corte and d.longe <= d.m and d.gira <= d.m * 0.14 and abs(x.olhar - v_olhar) <= 0.1 and abs(x.campo - v_campo) <= 4
    and abs(x.sol[1] - v_sol[1]) + abs(x.sol[2] - v_sol[2]) + abs(x.sol[3] - v_sol[3]) < 0.12
    and case when so is null then q.estado in ('fila', 'fazendo') or (q.estado = 'pronto' and q.fim > now() - interval '7 days') else q.estado = 'pronto' and q.fim > now() - interval '7 days' and q.computador = so end
  order by d.longe + d.gira * 5 limit 1 $$;

/* Antes de preparar o pedido: quais destas vistas já têm imagem, pronta ou na fila. */
create function public.casar_imagens(p_link text, p_grupo text, p_vistas jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$ declare quem uuid := merger.exige_conta(); begin
  if not merger.tem_recurso('imagens') or not exists (select 1 from merger.computadores where aproveita) then return '[]'; end if;
  if p_link !~ '^[0-9a-f]{32}$' or p_grupo !~ '^[0-9a-f]{16,64}$' or p_link is null or p_grupo is null or jsonb_typeof(p_vistas) is distinct from 'array' or not merger.vistas_validas(p_vistas, jsonb_array_length(p_vistas)) then perform merger.erro(400, 'As vistas do pedido vieram inválidas.'); end if;
  return (select jsonb_agg((merger.achar_vista(p_link || ':' || p_grupo, merger.tres(x -> 'p'), (x ->> 'giro')::float8, (x ->> 'olhar')::float8, (x ->> 'campo')::float8, merger.tres(x -> 'sol'), coalesce(x ->> 'corte', ''), coalesce((x ->> 'mao')::boolean, false), merger.largura_da_conta(quem), null)).pedido is not null order by i) from jsonb_array_elements(p_vistas) with ordinality t (x, i));
end $$;

/* Quem participou de cada apresentação com a conta conectada. Sem ligação com merger.salas: o apresentador pode enviar logo depois de encerrar. */
create table merger.plateia (sala text not null, uid uuid not null references auth.users (id) on delete cascade, email text not null, dono boolean not null, entrou timestamptz not null default now(), primary key (sala, uid));
create table merger.destinos (pedido text not null references merger.pedidos (id) on delete cascade, uid uuid not null references auth.users (id) on delete cascade, email text not null, primary key (pedido, uid));
alter table merger.plateia enable row level security; alter table merger.destinos enable row level security; revoke all on merger.plateia, merger.destinos from public, anon, authenticated;
comment on table merger.destinos is 'Participantes da apresentação que recebem as imagens do pedido, além de quem pediu. Não conta na cota deles.';
/* A conta desta aba está na apresentação. A sessão é o segredo da aba (merger.membro); aqui a conta é outra, a que recebe os e-mails. */
create function public.assistir_apresentacao(p_sala text, p_sessao text) returns boolean language plpgsql security definer set search_path = '' as $$ declare quem uuid := merger.exige_conta(); m merger.membros; begin
  delete from merger.plateia where entrou < now() - interval '2 days';
  select * into m from merger.membros where sala = p_sala and id = left(encode(merger.resumo(p_sessao), 'hex'), 12); if m.id is null then return false; end if;
  insert into merger.plateia (sala, uid, email, dono) select p_sala, quem, email, m.anfitriao from auth.users where id = quem and email is not null on conflict (sala, uid) do update set dono = merger.plateia.dono or excluded.dono, entrou = now(); return true;
end $$;
/* Para o apresentador saber, antes de enviar, quantas pessoas também vão receber. */
create function public.plateia_imagens(p_sala text) returns int language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from merger.plateia where sala = p_sala and uid = auth.uid() and dono) then (select least(count(*), 100)::int from merger.plateia where sala = p_sala and uid <> auth.uid() and not dono) else 0 end $$;

drop function public.pedir_imagens(text, int, bigint, text, boolean);
/* p_grupo e p_det: o link com os acabamentos em uso e onde está cada vista. p_sem: as vistas cujo modelo não veio, porque a imagem já existe. */
create function public.pedir_imagens(p_titulo text, p_vistas int, p_tamanho bigint, p_link text default null, p_aceite boolean default false, p_grupo text default null, p_det jsonb default null, p_sem boolean[] default null, p_sala text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare quem uuid := merger.exige_conta(); n text := merger.codigo(); e text; larg int; x jsonb; i int; d merger.vistas; g text; begin
  if not merger.tem_recurso('imagens') then perform merger.erro(403, 'Receber imagens por e-mail é um recurso Premium. Peça a liberação ao administrador.'); end if;
  if p_vistas is null or p_vistas not between 1 and 24 then perform merger.erro(400, 'Escolha de 1 a 24 imagens.'); end if;
  if p_aceite is not true then perform merger.erro(400, 'Para enviar, é preciso concordar que as imagens não são privadas e podem ser usadas na divulgação do aplicativo. Recarregue a página e tente de novo.'); end if;
  if p_tamanho is null or p_tamanho < 1 or p_tamanho > merger.cfg('imagens_mb') * 1048576 then perform merger.erro(413, format('A cena passa de %s MB. Desligue algum modelo e tente de novo.', merger.cfg('imagens_mb'))); end if;
  if p_link is not null and p_link !~ '^[0-9a-f]{32}$' then perform merger.erro(400, 'O link do pedido veio inválido.'); end if;
  if p_grupo is not null and (p_link is null or p_grupo !~ '^[0-9a-f]{16,64}$' or not merger.vistas_validas(p_det, p_vistas)) or (p_sem is not null and (p_grupo is null or cardinality(p_sem) <> p_vistas)) then perform merger.erro(400, 'As vistas do pedido vieram inválidas.'); end if;
  perform pg_advisory_xact_lock(hashtext('pedido ' || quem::text));
  delete from merger.pedidos where uid = quem and estado = 'enviando';
  if exists (select 1 from merger.pedidos where uid = quem and estado in ('fila', 'fazendo')) then perform merger.erro(409, 'Você já tem um pedido em andamento. Espere o e-mail dele chegar.'); end if;
  if not merger.eh_equipe() and (select count(*) from merger.pedidos where uid = quem and estado <> 'falhou' and criado > now() - interval '30 days') >= merger.cfg('imagens_por_mes') then perform merger.erro(409, format('Sua conta já fez os %s pedidos dos últimos 30 dias.', merger.cfg('imagens_por_mes'))); end if;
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

/* Ordem da fila: primeiro os pedidos cujas imagens já existem, que saem em segundos; depois, por chegada, com 3 minutos a mais por imagem nova. Quem depende de um pedido em andamento espera por ele. */
drop function public.pegar_imagens();
create function public.pegar_imagens(p_aproveita boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$ declare p merger.pedidos; lixo jsonb; v merger.vistas; d merger.vistas; begin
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
    order by c.novas > 0, q.criado + c.novas * interval '3 minutes' limit 1 for update of q skip locked;
  if p.id is null then return jsonb_build_object('pedido', null, 'apagar', lixo); end if;
  update merger.pedidos set estado = 'fazendo', inicio = now(), tentativas = tentativas + 1, primeira = coalesce((select imagens_prontas from merger.contas where uid = p.uid), 0) + 1 where id = p.id;
  return jsonb_build_object('pedido', jsonb_build_object('id', p.id, 'email', p.email, 'titulo', p.titulo, 'link', p.link, 'vistas', p.vistas, 'largura', p.largura, 'primeira', coalesce((select imagens_prontas from merger.contas where uid = p.uid), 0) + 1, 'tentativa', p.tentativas + 1, 'arquivo', p.id || '/cena',
    'tambem', coalesce((select jsonb_agg(x.email order by x.email) from merger.destinos x where x.pedido = p.id), '[]'),
    'reuso', coalesce((select jsonb_agg(jsonb_build_object('n', x.n, 'de', x.de_pedido, 'm', x.de_n) order by x.n) from merger.vistas x where p_aproveita and x.pedido = p.id and x.de_pedido is not null), '[]')), 'apagar', lixo);
end $$;
create or replace function public.fila_imagens() returns jsonb language plpgsql security definer set search_path = '' as $$ declare r jsonb; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.computadores set visto = now() where uid = auth.uid();
  select coalesce(jsonb_agg(to_jsonb(x) order by x.criado), '[]') into r from (
    select p.id, p.email, p.titulo, p.link, p.vistas, p.largura, p.primeira, coalesce(ct.imagens_prontas, 0) as total, p.tamanho, p.estado, p.tentativas, p.erro, p.id || '/cena' as arquivo, extract(epoch from p.criado) as criado, extract(epoch from p.inicio) as inicio, extract(epoch from p.fim) as fim,
      (select count(*) from merger.vistas v where v.pedido = p.id and v.de_pedido is not null) as repetidas, (select count(*) from merger.destinos v where v.pedido = p.id) as tambem, p.computador is not distinct from auth.uid() as meu, coalesce(c.nome, '') as computador
    from merger.pedidos p left join merger.computadores c on c.uid = p.computador left join merger.contas ct on ct.uid = p.uid where p.estado <> 'enviando' order by (p.estado in ('fila', 'fazendo')) desc, p.criado desc limit 500) x;
  return r;
end $$;
revoke execute on function merger.vistas_validas(jsonb, int), merger.tres(jsonb), merger.achar_vista(text, float8[], float8, float8, float8, float8[], text, boolean, int, text, uuid) from public, anon, authenticated;
do $$ declare f text; begin foreach f in array array['pegar_imagens(boolean)', 'casar_imagens(text, text, jsonb)', 'pedir_imagens(text, int, bigint, text, boolean, text, jsonb, boolean[], text)', 'assistir_apresentacao(text, text)', 'plateia_imagens(text)'] loop
  execute 'revoke execute on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop; end $$;
