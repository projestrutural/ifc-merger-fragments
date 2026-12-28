-- base_30: as Centrais baixavam a fila inteira a cada 8 segundos, mesmo sem novidade, e isso ocupava quase toda a franquia de dados do mês.
-- O aviso de andamento, que cada uma já manda, passa a trazer uma marca da fila e outra das imagens guardadas:
-- a Central só pede as listas quando a marca muda. As versões antigas da Central ignoram a marca e continuam como antes.
create function merger.marcas() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'fila', md5(coalesce((select string_agg(p::text || case when p.estado = 'fazendo' then merger.dono_aceita(p)::text else '' end, ';' order by p.id) from merger.pedidos p where p.estado <> 'enviando'), '')
      || '#' || coalesce((select string_agg(x::text, ';' order by x.pedido, x.n) from merger.partes x), '')),
    'guardadas', md5(coalesce((select string_agg(g::text, ';' order by g.pedido, g.n) from merger.guardadas g), ''))) $$;
create or replace function public.informar_andamento(p jsonb) returns jsonb language sql security definer set search_path = '' as $$
  select merger.informar_andamento(p) || jsonb_build_object('voz', exists (select 1 from merger.pontes where computador is null and criado > now() - interval '40 seconds'), 'marca', merger.marcas()) $$;
revoke execute on function merger.marcas() from public, anon, authenticated;
notify pgrst, 'reload schema';
