-- base_20: a Central de imagens no celular (central/celular.html no site), só para a equipe: os computadores, a fila, os números e a galeria.
-- A galeria fica no bucket privado "galeria": cada Central guarda nele a miniatura, a imagem e a foto de antes de cada imagem que calculou,
-- em <pedido>/mini-N.jpg, imagem-N.jpg e previa-N.jpg, e apaga junto com a pasta compartilhada (guardar_dias, 30 por padrão).
insert into storage.buckets (id, name, public, file_size_limit) values ('galeria', 'galeria', false, 20971520) on conflict (id) do nothing;
create policy "merger: computador guarda na galeria" on storage.objects for insert to authenticated with check (bucket_id = 'galeria' and merger.eh_computador());
create policy "merger: computador troca na galeria" on storage.objects for update to authenticated using (bucket_id = 'galeria' and merger.eh_computador());
create policy "merger: computador apaga da galeria" on storage.objects for delete to authenticated using (bucket_id = 'galeria' and merger.eh_computador());
create policy "merger: equipe e computadores veem a galeria" on storage.objects for select to authenticated using (bucket_id = 'galeria' and (merger.eh_equipe() or merger.eh_computador()));

create function merger.pedido_celular(p merger.pedidos) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'titulo', p.titulo, 'email', p.email, 'estado', p.estado, 'vistas', p.vistas, 'largura', p.largura, 'criado', p.criado, 'inicio', p.inicio,
    'fim', p.fim, 'tentativas', p.tentativas, 'erro', p.erro, 'computador', (select c.nome from merger.computadores c where c.uid = p.computador)) $$;
/* Tudo o que o painel do celular mostra, numa chamada: os computadores (com o andamento que cada Central informa), a fila, os pedidos dos últimos dias e as imagens por dia. */
create function public.central_celular(p_dias int default 30) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare d int := least(greatest(coalesce(p_dias, 30), 1), 365); begin
  if not merger.eh_equipe() then perform merger.erro(403, 'Só a equipe vê o painel da Central de imagens.'); end if;
  return jsonb_build_object('agora', now(),
    'computadores', coalesce((select jsonb_agg(jsonb_build_object('nome', c.nome, 'visto', c.visto, 'andamento', c.andamento, 'andamento_em', c.andamento_em, 'comando', c.comando) order by c.nome) from merger.computadores c), '[]'),
    'fila', coalesce((select jsonb_agg(merger.pedido_celular(p) order by p.criado) from merger.pedidos p where p.estado in ('fila', 'fazendo')), '[]'),
    'recentes', coalesce((select jsonb_agg(merger.pedido_celular(p) order by coalesce(p.fim, p.criado) desc) from (select * from merger.pedidos q where q.estado in ('pronto', 'falhou') and coalesce(q.fim, q.criado) > now() - make_interval(days => d) order by coalesce(q.fim, q.criado) desc limit 300) p), '[]'),
    'por_dia', coalesce((select jsonb_agg(jsonb_build_object('dia', x.dia, 'imagens', x.n, 'pedidos', x.k) order by x.dia) from (select (q.fim at time zone 'America/Sao_Paulo')::date dia, sum(q.vistas) n, count(*) k from merger.pedidos q where q.estado = 'pronto' and q.fim > now() - interval '14 days' group by 1) x), '[]'));
end $$;
revoke execute on function merger.pedido_celular(merger.pedidos) from public, anon, authenticated;
revoke execute on function public.central_celular(int) from public, anon; grant execute on function public.central_celular(int) to authenticated;
