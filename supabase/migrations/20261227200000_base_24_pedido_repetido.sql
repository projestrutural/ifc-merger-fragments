-- base_24: o mesmo pedido enviado mais de uma vez vira um só, e um pedido cancelado para também no computador que já o calculava.
/* A cena chegou. Se a mesma conta já tem na fila (ou em cálculo) um pedido com a mesma cena, byte a byte (a impressão digital que o próprio armazenamento calcula),
   com as mesmas imagens, resoluções e destinatários, este não entra: as imagens daquele já vão para a pessoa. Não gasta envio do período; a cena repetida sai na limpeza. */
create or replace function public.confirmar_imagens(p_id text) returns void language plpgsql security definer set search_path = '' as $$ declare q merger.pedidos; marca text; begin
  select metadata ->> 'eTag' into marca from storage.objects where bucket_id = 'imagens' and name = p_id || '/cena';
  if not found then perform merger.erro(409, 'A cena não chegou inteira. Tente de novo.'); end if;
  select * into q from merger.pedidos where id = p_id and uid = merger.eu() and estado = 'enviando'; if q.id is null then perform merger.erro(404, 'Pedido não encontrado.'); end if;
  perform pg_advisory_xact_lock(hashtext('pedido ' || q.uid::text));
  if marca is not null and exists (select 1 from merger.pedidos o join storage.objects s on s.bucket_id = 'imagens' and s.name = o.id || '/cena' and s.metadata ->> 'eTag' = marca
      where o.uid = q.uid and o.id <> q.id and o.estado in ('fila', 'fazendo') and o.vistas = q.vistas and o.tamanho = q.tamanho and o.largura = q.largura and o.larguras is not distinct from q.larguras
        and not exists (select 1 from merger.destinos d where d.pedido = q.id and not exists (select 1 from merger.destinos e where e.pedido = o.id and e.uid = d.uid))) then
    delete from merger.pedidos where id = q.id; return;
  end if;
  update merger.pedidos set estado = 'fila' where id = p_id;
end $$;

/* Igual à da base_16; pedido deste computador que foi cancelado enquanto era calculado: avisa, em vez de devolver uma lista vazia, que fazia o computador recomeçar as imagens. */
create or replace function public.partes_imagens(p_id text) returns jsonb language plpgsql security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.computadores set visto = now() where uid = auth.uid();
  if exists (select 1 from merger.pedidos where id = p_id and estado = 'falhou' and computador = auth.uid()) then perform merger.erro(409, 'O pedido foi cancelado.'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('n', x.n, 'eu', x.computador = auth.uid(), 'estado', x.estado, 'tamanho', x.tamanho, 'computador', c.nome,
      'ha', extract(epoch from now() - x.inicio)::int, 'pronta_ha', extract(epoch from now() - x.fim)::int, 'visto', extract(epoch from now() - c.visto)::int) order by x.n), '[]')
    from merger.partes x left join merger.computadores c on c.uid = x.computador join merger.pedidos p on p.id = x.pedido where x.pedido = p_id and p.computador = auth.uid());
end $$;

/* Igual à de antes; a Central que para no meio para se atualizar devolve o pedido à fila, mas não um que foi cancelado enquanto ela o calculava. "Tentar de novo", no painel, continua valendo. */
create or replace function public.refazer_imagens(p_id text) returns boolean language plpgsql security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.pedidos p set estado = 'fila', tentativas = 0, erro = null, inicio = null, fim = null, desistiram = '{}' where p.id = p_id and ((p.estado = 'fazendo' and p.computador = auth.uid())
    or (p.estado = 'falhou' and not (coalesce(p.erro, '') like 'Cancelado%' and exists (select 1 from merger.computadores c where c.uid = auth.uid() and c.andamento ->> 'pedido' = p_id and c.andamento_em > now() - interval '2 minutes')))); return found;
end $$;
