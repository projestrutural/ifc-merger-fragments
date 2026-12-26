-- base_16: um computador livre ajuda no pedido de outro, calculando as últimas imagens dele.
-- O computador que pegou o pedido reserva cada imagem antes de calculá-la, do começo para o fim; quem ajuda reserva do fim para o começo
-- e só enquanto restarem pelo menos duas sem dono. O dono continua responsável pelo pedido: espera as imagens de quem ajudou e envia o e-mail.
-- As imagens passam de um computador ao outro pela pasta compartilhada (Google Drive ou rede); o banco só diz quem faz qual.
create table merger.partes (
  pedido text not null references merger.pedidos (id) on delete cascade, n int not null, computador uuid not null references auth.users (id) on delete cascade,
  estado text not null default 'fazendo' check (estado in ('fazendo', 'pronta')), tamanho bigint, inicio timestamptz not null default now(), fim timestamptz,
  primary key (pedido, n));
alter table merger.partes enable row level security; revoke all on merger.partes from public, anon, authenticated;

/* Um pedido que muda de situação (pego de novo, pronto, de volta à fila, cancelado) começa do zero: as reservas antigas não valem mais. */
create function merger.limpar_partes() returns trigger language plpgsql set search_path = '' as $$ begin delete from merger.partes where pedido = new.id; return new; end $$;
create trigger pedidos_partes after update on merger.pedidos for each row when (new.estado is distinct from old.estado or new.tentativas is distinct from old.tentativas) execute function merger.limpar_partes();

/* As imagens do pedido que ninguém reservou e que não são aproveitadas de outro pedido, em ordem. */
create function merger.livres(p_id text, p_vistas int) returns int[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(g order by g), '{}') from generate_series(1, p_vistas) g
  where not exists (select 1 from merger.partes x where x.pedido = p_id and x.n = g) and not exists (select 1 from merger.vistas v where v.pedido = p_id and v.n = g and v.de_pedido is not null) $$;
/* O dono está trabalhando neste pedido agora, com uma Central que aceita ajuda. */
create function merger.dono_aceita(q merger.pedidos) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from merger.computadores c where c.uid = q.computador and c.andamento_em > now() - interval '2 minutes' and c.andamento ->> 'ajuda' = 'true' and c.andamento ->> 'pedido' = q.id) $$;
revoke execute on function merger.limpar_partes(), merger.livres(text, int), merger.dono_aceita(merger.pedidos) from public, anon, authenticated;

/* O dono, antes de calcular a imagem n: é dele, a não ser que quem ajuda já a tenha pegado. */
create function public.reservar_vista(p_id text, p_n int) returns boolean language plpgsql security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  if not exists (select 1 from merger.pedidos where id = p_id and estado = 'fazendo' and computador = auth.uid() and p_n between 1 and vistas) then return false; end if;
  insert into merger.partes (pedido, n, computador) values (p_id, p_n, auth.uid()) on conflict do nothing;
  return exists (select 1 from merger.partes where pedido = p_id and n = p_n and computador = auth.uid());
end $$;

/* Quem ajuda: com p_id nulo, acha um pedido de outro computador que ainda tem imagens para dividir e reserva a última livre; com p_id e p_n, tenta reservar essa. */
create function public.ajudar_imagens(p_id text default null, p_n int default null) returns jsonb language plpgsql security definer set search_path = '' as $$ declare q merger.pedidos; l int[]; n int; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.computadores set visto = now() where uid = auth.uid();
  select p.* into q from merger.pedidos p where p.estado = 'fazendo' and p.computador is distinct from auth.uid() and (p_id is null or p.id = p_id) and not (auth.uid() = any(p.desistiram)) and merger.dono_aceita(p)
    and cardinality(merger.livres(p.id, p.vistas)) >= 2 order by cardinality(merger.livres(p.id, p.vistas)) desc, p.inicio limit 1 for update of p skip locked;
  if q.id is null then return jsonb_build_object('pedido', null); end if;
  l := merger.livres(q.id, q.vistas); n := coalesce(p_n, l[cardinality(l)]);
  if not (n = any(l)) or n = l[1] then return jsonb_build_object('pedido', null); end if;  -- a primeira livre é a próxima do dono
  insert into merger.partes (pedido, n, computador) values (q.id, n, auth.uid()) on conflict do nothing;
  if not found then return jsonb_build_object('pedido', null); end if;
  return jsonb_build_object('n', n, 'pedido', jsonb_build_object('id', q.id, 'email', q.email, 'titulo', q.titulo, 'link', q.link, 'vistas', q.vistas, 'largura', q.largura, 'primeira', q.primeira, 'tentativa', q.tentativas, 'arquivo', q.id || '/cena',
    'dono', (select nome from merger.computadores where uid = q.computador)),
    'qualidade', (select andamento -> 'qualidade' from merger.computadores where uid = q.computador));  -- quem ajuda calcula com a mesma qualidade do dono
end $$;

/* Quem ajudou avisa: pronta (com o tamanho do arquivo, para o dono saber quando chegou pela pasta) ou desistiu (a imagem volta para o dono). */
create function public.terminar_vista(p_id text, p_n int, p_ok boolean, p_tamanho bigint default null) returns boolean language plpgsql security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  if p_ok then update merger.partes set estado = 'pronta', tamanho = p_tamanho, fim = now() where pedido = p_id and n = p_n and computador = auth.uid() and estado = 'fazendo';
  else delete from merger.partes where pedido = p_id and n = p_n and computador = auth.uid(); end if;
  return found;
end $$;

/* O dono vê quem está fazendo cada imagem do seu pedido. */
create function public.partes_imagens(p_id text) returns jsonb language plpgsql security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.computadores set visto = now() where uid = auth.uid();
  return (select coalesce(jsonb_agg(jsonb_build_object('n', x.n, 'eu', x.computador = auth.uid(), 'estado', x.estado, 'tamanho', x.tamanho, 'computador', c.nome,
      'ha', extract(epoch from now() - x.inicio)::int, 'pronta_ha', extract(epoch from now() - x.fim)::int, 'visto', extract(epoch from now() - c.visto)::int) order by x.n), '[]')
    from merger.partes x left join merger.computadores c on c.uid = x.computador join merger.pedidos p on p.id = x.pedido where x.pedido = p_id and p.computador = auth.uid());
end $$;

/* O dono assume uma imagem de quem ajudava e parou (desligou, travou ou a imagem não chegou pela pasta). */
create function public.liberar_vista(p_id text, p_n int) returns boolean language plpgsql security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.partes x set computador = auth.uid(), estado = 'fazendo', tamanho = null, inicio = now(), fim = null from merger.pedidos p
    where x.pedido = p_id and x.n = p_n and p.id = x.pedido and p.estado = 'fazendo' and p.computador = auth.uid();
  return found;
end $$;

do $$ declare f text; begin foreach f in array array['reservar_vista(text, int)', 'ajudar_imagens(text, int)', 'terminar_vista(text, int, boolean, bigint)', 'partes_imagens(text)', 'liberar_vista(text, int)'] loop
  execute 'revoke execute on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop; end $$;
