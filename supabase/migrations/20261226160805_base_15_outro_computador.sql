-- base_15: um pedido que falha três vezes em um computador passa para outro que esteja ligado e ainda não tentou.
-- Só falha de vez quando todos os computadores ligados já desistiram dele. "Tentar de novo" no painel vale para todos de novo.
alter table merger.pedidos add column desistiram uuid[] not null default '{}';

create function merger.mais_um(l uuid[], u uuid) returns uuid[] language sql immutable set search_path = '' as $$ select case when u is null or u = any(l) then l else l || u end $$;
/* Há um computador ligado (visto nos últimos 15 minutos) fora desta lista de quem já desistiu? */
create function merger.alguem_mais(l uuid[]) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from merger.computadores c where c.visto > now() - interval '15 minutes' and not (c.uid = any(l))) $$;
revoke execute on function merger.mais_um(uuid[], uuid), merger.alguem_mais(uuid[]) from public, anon, authenticated;

create or replace function public.terminar_imagens(p_id text, p_ok boolean, p_erro text default null) returns text language plpgsql security definer set search_path = '' as $$ declare e text; q merger.pedidos; outro boolean; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  select * into q from merger.pedidos where id = p_id and estado = 'fazendo' for update;
  if q.id is null then return null; end if;
  outro := not p_ok and q.tentativas >= 3 and merger.alguem_mais(merger.mais_um(q.desistiram, q.computador));
  update merger.pedidos set estado = case when p_ok then 'pronto' when outro or tentativas < 3 then 'fila' else 'falhou' end, erro = case when p_ok then null else left(p_erro, 500) end, fim = now(),
    tentativas = case when outro then 0 else tentativas end, inicio = case when outro then null else inicio end, desistiram = case when outro then merger.mais_um(desistiram, q.computador) else desistiram end
    where id = p_id returning * into q; e := q.estado;
  if e = 'pronto' and q.uid is not null then insert into merger.contas (uid, email, limite_links, imagens_prontas) values (q.uid, q.email, coalesce(merger.cfg('links_por_conta'), 1), q.vistas) on conflict (uid) do update set imagens_prontas = merger.contas.imagens_prontas + q.vistas; end if;
  return e;
end $$;

create or replace function public.refazer_imagens(p_id text) returns boolean language plpgsql security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.pedidos set estado = 'fila', tentativas = 0, erro = null, inicio = null, fim = null, desistiram = '{}' where id = p_id and (estado = 'falhou' or (estado = 'fazendo' and computador = auth.uid())); return found;
end $$;

CREATE OR REPLACE FUNCTION public.pegar_imagens(p_aproveita boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ declare p merger.pedidos; lixo jsonb; v merger.vistas; d merger.vistas; num int; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.computadores set visto = now(), aproveita = coalesce(p_aproveita, false) where uid = auth.uid();
  delete from merger.pedidos where estado = 'enviando' and criado < now() - interval '1 day'; delete from merger.pedidos where estado in ('pronto', 'falhou') and criado < now() - interval '90 days';
  update merger.pedidos q set estado = case when merger.alguem_mais(merger.mais_um(q.desistiram, q.computador)) then 'fila' else 'falhou' end, erro = coalesce(erro, 'sem resposta'), fim = now(), inicio = case when merger.alguem_mais(merger.mais_um(q.desistiram, q.computador)) then null else inicio end,
    tentativas = case when merger.alguem_mais(merger.mais_um(q.desistiram, q.computador)) then 0 else tentativas end, desistiram = case when merger.alguem_mais(merger.mais_um(q.desistiram, q.computador)) then merger.mais_um(q.desistiram, q.computador) else desistiram end where estado = 'fazendo' and inicio < now() - interval '6 hours' and tentativas >= 3;
  -- passou para outro computador, mas não há mais nenhum ligado que ainda não tenha tentado
  update merger.pedidos q set estado = 'falhou', erro = coalesce(erro, 'sem resposta'), fim = now() where estado = 'fila' and cardinality(desistiram) > 0 and not merger.alguem_mais(desistiram);
  select coalesce(jsonb_agg(o.name), '[]') into lixo from storage.objects o where o.bucket_id = 'imagens' and not exists (select 1 from merger.pedidos q where q.id = split_part(o.name, '/', 1) and q.estado in ('enviando', 'fila', 'fazendo'))
    and not exists (select 1 from merger.vistas x join merger.pedidos q on q.id = x.pedido join merger.pedidos s on s.id = x.de_pedido where x.de_pedido = split_part(o.name, '/', 1) and x.sem_cena and q.estado in ('enviando', 'fila', 'fazendo') and s.estado = 'falhou');
  -- chegaram juntos, antes de um saber do outro: o que já ficou pronto serve
  if p_aproveita then for v in select x.* from merger.vistas x join merger.pedidos q on q.id = x.pedido where q.estado = 'fila' and x.de_pedido is null and exists (select 1 from merger.vistas y join merger.pedidos s on s.id = y.pedido where y.grupo = x.grupo and y.pedido <> x.pedido and s.estado = 'pronto') loop
    d := merger.achar_vista(v.grupo, v.p, v.giro, v.olhar, v.campo, v.sol, v.corte, v.mao, (select largura from merger.pedidos where id = v.pedido), v.pedido, auth.uid());
    if d.pedido is not null and not exists (select 1 from merger.vistas y join merger.pedidos s on s.id = y.pedido where y.de_pedido = v.pedido and y.de_n = v.n and s.estado in ('enviando', 'fila', 'fazendo')) then update merger.vistas set de_pedido = d.pedido, de_n = d.n where pedido = v.pedido and n = v.n; end if;
  end loop; end if;
  select q.* into p from merger.pedidos q, lateral (select case when count(*) = 0 then q.vistas else count(*) filter (where x.de_pedido is null) end as novas from merger.vistas x where x.pedido = q.id) c
    where not (auth.uid() = any(q.desistiram)) and (p_aproveita or not exists (select 1 from merger.vistas x where x.pedido = q.id and x.sem_cena)) and (q.estado = 'fila' or (q.estado = 'fazendo' and q.inicio < now() - interval '6 hours'))
      and (q.criado < now() - interval '1 day' or not exists (select 1 from merger.vistas x join merger.pedidos s on s.id = x.de_pedido where x.pedido = q.id and (s.estado in ('fila', 'fazendo') or (s.computador is not null and s.computador <> auth.uid()))))
    order by c.novas > 0, q.criado + c.novas * interval '3 minutes' + interval '30 minutes' * (select count(*) from merger.pedidos o where o.uid = q.uid and o.id <> q.id and o.estado in ('fila', 'fazendo') and (o.criado, o.id) < (q.criado, q.id)) limit 1 for update of q skip locked;
  if p.id is null then return jsonb_build_object('pedido', null, 'apagar', lixo); end if;
  if p.uid is not null then perform pg_advisory_xact_lock(hashtext('numera ' || p.uid::text)); end if;
  num := greatest(coalesce((select imagens_prontas from merger.contas where uid = p.uid), 0), coalesce((select max(primeira + vistas - 1) from merger.pedidos where uid = p.uid and id <> p.id and estado in ('fazendo', 'pronto')), 0)) + 1;
  update merger.pedidos set estado = 'fazendo', inicio = now(), tentativas = tentativas + 1, primeira = num where id = p.id;
  return jsonb_build_object('pedido', jsonb_build_object('id', p.id, 'email', p.email, 'titulo', p.titulo, 'link', p.link, 'vistas', p.vistas, 'largura', p.largura, 'primeira', num, 'tentativa', p.tentativas + 1, 'arquivo', p.id || '/cena',
    'tambem', coalesce((select jsonb_agg(x.email order by x.email) from merger.destinos x where x.pedido = p.id), '[]'),
    'reuso', coalesce((select jsonb_agg(jsonb_build_object('n', x.n, 'de', x.de_pedido, 'm', x.de_n) order by x.n) from merger.vistas x where p_aproveita and x.pedido = p.id and x.de_pedido is not null), '[]')), 'apagar', lixo);
end $function$;
