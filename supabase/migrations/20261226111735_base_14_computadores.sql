-- Cada Central de imagens informa o que está fazendo e vê as outras: quem está ligado, em que pedido e em que imagem, e quanto cada uma já calculou.
alter table merger.computadores add column andamento jsonb, add column andamento_em timestamptz;
comment on column merger.computadores.andamento is 'O que a Central deste computador informou por último: máquina, etapa, pedido, imagem, parte dela já calculada, segundos que faltam.';
/* p: o que este computador está fazendo. Devolve todos os computadores. `antes` é a máquina que informou por último com esta mesma conta: se for outra, há dois computadores com uma conta só.
   Os tempos saem em segundos corridos: o relógio de cada computador pode estar errado. */
create function public.informar_andamento(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$ declare velho jsonb; quando timestamptz; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 2000 then perform merger.erro(400, 'Andamento inválido.'); end if;
  select andamento, andamento_em into velho, quando from merger.computadores where uid = auth.uid() for update;
  update merger.computadores set andamento = p, andamento_em = now(), visto = now() where uid = auth.uid();
  return jsonb_build_object('antes', case when quando > now() - interval '1 minute' then velho ->> 'maquina' end, 'computadores', (
    select coalesce(jsonb_agg(jsonb_build_object('nome', c.nome, 'eu', c.uid = auth.uid(), 'visto', extract(epoch from now() - c.visto)::int, 'informou', extract(epoch from now() - c.andamento_em)::int, 'andamento', c.andamento, 'hoje', f.hoje, 'mes', f.mes, 'media', f.media,
        'pedidos', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'titulo', q.titulo, 'email', q.email, 'vistas', q.vistas, 'desde', extract(epoch from now() - q.inicio)::int) order by q.inicio), '[]') from merger.pedidos q where q.computador = c.uid and q.estado = 'fazendo')) order by c.criado, c.uid), '[]')
      from merger.computadores c, lateral (select coalesce(sum(x.novas) filter (where x.fim >= date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'), 0) as hoje, coalesce(sum(x.novas), 0) as mes, round(sum(x.s) filter (where x.novas > 0) / nullif(sum(x.novas), 0)) as media
        from (select q.fim, extract(epoch from q.fim - q.inicio) as s, q.vistas - (select count(*) from merger.vistas v where v.pedido = q.id and v.de_pedido is not null) as novas from merger.pedidos q where q.computador = c.uid and q.estado = 'pronto' and q.fim > now() - interval '30 days') x) f
      where c.visto > now() - interval '7 days'));
end $$;
revoke execute on function public.informar_andamento(jsonb) from public, anon; grant execute on function public.informar_andamento(jsonb) to authenticated;
