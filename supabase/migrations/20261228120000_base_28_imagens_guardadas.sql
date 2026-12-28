-- base_28: imagens guardadas. A equipe (dashboard) ou uma Central marca imagens que não devem ser apagadas com o prazo normal.
-- Aqui fica só a lista. Os arquivos são copiados por uma Central para <pasta das imagens>/imagens-guardadas, que a limpeza não toca;
-- na nuvem fica só a miniatura, em galeria/guardadas/<pedido>/mini-N.jpg.
-- estado: "pedida" (esperando a cópia), "guardada" (o arquivo está na pasta) ou "tirar" (esperando apagar a cópia; depois a linha sai).
create table merger.guardadas (
  pedido text not null check (pedido ~ '^[0-9a-f]{32}$'), n int not null check (n between 1 and 24),
  titulo text not null, email text, largura int, criado timestamptz,  -- do pedido, que sai do banco depois de 90 dias
  estado text not null default 'pedida' check (estado in ('pedida', 'guardada', 'tirar')), quem text, quando timestamptz not null default now(),
  computador uuid, pegou timestamptz,  -- a Central que está copiando ou apagando, por até 5 minutos
  primary key (pedido, n));
alter table merger.guardadas enable row level security; revoke all on merger.guardadas from public, anon, authenticated;

create function merger.exige_equipe_ou_computador() returns void language plpgsql stable security definer set search_path = '' as $$ begin
  if not (merger.eh_equipe() or merger.eh_computador()) then perform merger.erro(403, 'Só a equipe e os computadores da Central cuidam das imagens guardadas.'); end if; end $$;

create function public.imagens_guardadas() returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin
  perform merger.exige_equipe_ou_computador();
  return coalesce((select jsonb_agg(jsonb_build_object('id', g.pedido, 'n', g.n, 'titulo', g.titulo, 'email', g.email, 'largura', g.largura, 'criado', g.criado, 'estado', g.estado, 'quem', g.quem, 'quando', g.quando,
    'ha', extract(epoch from now() - g.quando)::int) order by g.criado desc nulls last, g.pedido, g.n) from merger.guardadas g), '[]'); end $$;

/* p_itens: [{"id": pedido, "n": imagem}]. De um pedido que já saiu do banco, a Central manda também titulo, email, largura e criado, que estão na ficha dela. Devolve a lista. */
create function public.guardar_imagens(p_itens jsonb, p_guardar boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare i jsonb; p merger.pedidos; por text; k int; begin
  perform merger.exige_equipe_ou_computador();
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) not between 1 and 300 or p_guardar is null then perform merger.erro(400, 'Escolha de 1 a 300 imagens.'); end if;
  por := coalesce((select nome from merger.computadores where uid = auth.uid()), (select split_part(email, '@', 1) from auth.users where id = auth.uid()));
  for i in select * from jsonb_array_elements(p_itens) loop
    if coalesce(i ->> 'id', '') !~ '^[0-9a-f]{32}$' or coalesce(i ->> 'n', '') !~ '^\d{1,2}$' then perform merger.erro(400, 'Imagem inválida.'); end if;
    k := (i ->> 'n')::int; p := null; select * into p from merger.pedidos where id = i ->> 'id';
    if not p_guardar then update merger.guardadas set estado = 'tirar', quando = now(), quem = por, pegou = null where pedido = i ->> 'id' and n = k and estado <> 'tirar'; continue; end if;
    if p.id is null and not (merger.eh_computador() and coalesce(i ->> 'titulo', '') <> '') and not exists (select 1 from merger.guardadas where pedido = i ->> 'id' and n = k) then perform merger.erro(404, 'Este pedido já saiu da lista. Guarde a imagem pela Central de imagens.'); end if;
    if k not between 1 and least(24, coalesce(p.vistas, 24)) then perform merger.erro(400, 'Este pedido não tem essa imagem.'); end if;
    insert into merger.guardadas (pedido, n, titulo, email, largura, criado, quem) values (i ->> 'id', k, left(coalesce(p.titulo, i ->> 'titulo', 'Sem título'), 200), coalesce(p.email, left(i ->> 'email', 300)), coalesce(p.largura, case when i ->> 'largura' ~ '^\d{3,4}$' then (i ->> 'largura')::int end),
        coalesce(p.criado, case when i ->> 'criado' ~ '^\d{9,11}(\.\d+)?$' then to_timestamp((i ->> 'criado')::float8) end), por)
      on conflict (pedido, n) do update set estado = 'pedida', quem = excluded.quem, quando = now(), pegou = null where merger.guardadas.estado = 'tirar';
  end loop;
  return public.imagens_guardadas(); end $$;

/* Só uma Central copia (ou apaga) cada imagem: duas gravando o mesmo arquivo na pasta compartilhada criam cópias em conflito. */
create function public.pegar_guardada(p_id text, p_n int) returns boolean language plpgsql security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não é de um computador da Central.'); end if;
  update merger.guardadas set computador = auth.uid(), pegou = now() where pedido = p_id and n = p_n and estado <> 'guardada' and (pegou is null or computador = auth.uid() or pegou < now() - interval '5 minutes');
  return found; end $$;

/* p_feito: "guardada" (copiada) ou "tirada" (apagada). Se mudaram de ideia no meio do caminho, a linha fica como a pessoa deixou. */
create function public.concluir_guardada(p_id text, p_n int, p_feito text) returns boolean language plpgsql security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não é de um computador da Central.'); end if;
  if p_feito = 'guardada' then update merger.guardadas set estado = 'guardada', pegou = null where pedido = p_id and n = p_n and estado = 'pedida' and computador = auth.uid() and pegou is not null;
  elsif p_feito = 'tirada' then delete from merger.guardadas where pedido = p_id and n = p_n and estado = 'tirar' and computador = auth.uid() and pegou is not null;
  else perform merger.erro(400, 'Estado desconhecido.'); end if;
  return found; end $$;

revoke execute on function merger.exige_equipe_ou_computador() from public, anon, authenticated;
do $$ declare f text; begin foreach f in array array['imagens_guardadas()', 'guardar_imagens(jsonb, boolean)', 'pegar_guardada(text, int)', 'concluir_guardada(text, int, text)'] loop
  execute 'revoke execute on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop; end $$;
