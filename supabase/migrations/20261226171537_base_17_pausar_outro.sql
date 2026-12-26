-- base_17: de qualquer Central de imagens, pausar ou fazer continuar outro computador.
-- O pedido fica guardado no computador de destino e é entregue (e apagado) na próxima vez que a Central dele informar o andamento, a cada 10 segundos.
alter table merger.computadores add column comando text check (comando in ('pausar', 'continuar')), add column comando_de text;

create function public.comandar_computador(p_id uuid, p_comando text) returns boolean language plpgsql security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  if p_comando is null or p_comando not in ('pausar', 'continuar') then perform merger.erro(400, 'Comando inválido.'); end if;
  update merger.computadores set comando = p_comando, comando_de = (select nome from merger.computadores where uid = auth.uid()) where uid = p_id; return found;
end $$;
revoke execute on function public.comandar_computador(uuid, text) from public, anon; grant execute on function public.comandar_computador(uuid, text) to authenticated;

/* Igual à da base_14, e agora: o id de cada computador, o comando que espera por ele e, para quem chama, o comando a cumprir. */
create or replace function public.informar_andamento(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$ declare velho jsonb; quando timestamptz; cmd text; cmd_de text; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 2000 then perform merger.erro(400, 'Andamento inválido.'); end if;
  select andamento, andamento_em, comando, comando_de into velho, quando, cmd, cmd_de from merger.computadores where uid = auth.uid() for update;
  update merger.computadores set andamento = p, andamento_em = now(), visto = now(), comando = null, comando_de = null where uid = auth.uid();  -- o pedido de outro computador é entregue uma vez
  return jsonb_build_object('antes', case when quando > now() - interval '1 minute' then velho ->> 'maquina' end, 'comando', case when cmd is not null then jsonb_build_object('acao', cmd, 'de', cmd_de) end, 'computadores', (
    select coalesce(jsonb_agg(jsonb_build_object('id', c.uid, 'nome', c.nome, 'eu', c.uid = auth.uid(), 'comando', c.comando, 'visto', extract(epoch from now() - c.visto)::int, 'informou', extract(epoch from now() - c.andamento_em)::int, 'andamento', c.andamento, 'hoje', f.hoje, 'mes', f.mes, 'media', f.media,
        'pedidos', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'titulo', q.titulo, 'email', q.email, 'vistas', q.vistas, 'desde', extract(epoch from now() - q.inicio)::int) order by q.inicio), '[]') from merger.pedidos q where q.computador = c.uid and q.estado = 'fazendo')) order by c.criado, c.uid), '[]')
      from merger.computadores c, lateral (select coalesce(sum(x.novas) filter (where x.fim >= date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'), 0) as hoje, coalesce(sum(x.novas), 0) as mes, round(sum(x.s) filter (where x.novas > 0) / nullif(sum(x.novas), 0)) as media
        from (select q.fim, extract(epoch from q.fim - q.inicio) as s, q.vistas - (select count(*) from merger.vistas v where v.pedido = q.id and v.de_pedido is not null) as novas from merger.pedidos q where q.computador = c.uid and q.estado = 'pronto' and q.fim > now() - interval '30 days') x) f
      where c.visto > now() - interval '7 days'));
end $$;
