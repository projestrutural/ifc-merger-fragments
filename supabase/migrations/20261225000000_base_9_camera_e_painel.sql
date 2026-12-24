-- Câmera: além dos 12 momentos automáticos, até 12 fotos tiradas pela pessoa. A resolução das imagens é de cada conta (Premium).
insert into merger.config values ('imagens_largura', '1920') on conflict (chave) do nothing;
alter table merger.contas add column imagens_largura int check (imagens_largura between 640 and 3840);
comment on column merger.contas.imagens_largura is 'Largura máxima das imagens realistas, em pixels (a altura é 9/16). Vazio: merger.config imagens_largura; equipe, 3840.';
alter table merger.pedidos add column largura int not null default 1920;
create function merger.largura_da_conta(u uuid) returns int language sql stable security definer set search_path = '' as $$
  select coalesce((select imagens_largura from merger.contas where uid = u), case when merger.eh_equipe() then 3840 else merger.cfg('imagens_largura')::int end) $$;
drop function merger.liberar_premium(text, boolean, boolean, boolean);
/* Para o administrador, no SQL Editor. Sem dizer quais, libera todos; false retira. p_largura: 1280, 1920, 2560 ou 3840; sem ele, fica como está. */
create function merger.liberar_premium(p_email text, p_ifc boolean default true, p_unreal boolean default true, p_imagens boolean default true, p_largura int default null) returns text language plpgsql security definer set search_path = '' as $$ declare c merger.contas; begin
  if p_largura not between 640 and 3840 then raise exception 'A largura vai de 640 a 3840 pixels.'; end if;
  update merger.contas set incluir_ifc = p_ifc, unreal = p_unreal, imagens = p_imagens, imagens_largura = coalesce(p_largura, imagens_largura) where lower(email) = lower(trim(p_email)) returning * into c;
  if c.uid is null then raise exception 'Não há conta com o e-mail %.', p_email; end if;
  return format('%s: IFC no link %s; Unreal Engine %s; imagens por e-mail %s, com até %s pixels de largura.', c.email, case when c.incluir_ifc then 'liberado' else 'bloqueado' end, case when c.unreal then 'liberado' else 'bloqueado' end, case when c.imagens then 'liberado' else 'bloqueado' end, coalesce(c.imagens_largura, merger.cfg('imagens_largura')));
end $$;
create or replace function public.minha_conta() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('equipe', merger.eh_equipe(), 'diasLink', merger.cfg('dias_link'), 'limiteArquivoMB', merger.cfg('limite_arquivo_mb'), 'email', (select email from auth.users where id = auth.uid()),
    'limiteLinks', case when not merger.eh_equipe() then coalesce((select limite_links from merger.contas where uid = auth.uid()), merger.cfg('links_por_conta')) end,
    'linksCriados', coalesce((select links_criados from merger.contas where uid = auth.uid()), 0),
    'imagensLargura', merger.largura_da_conta(auth.uid()),
    'recursos', jsonb_build_object('ifc', merger.tem_recurso('ifc'), 'unreal', merger.tem_recurso('unreal'), 'imagens', merger.tem_recurso('imagens'))) $$;
create or replace function public.pedir_imagens(p_titulo text, p_vistas int, p_tamanho bigint, p_link text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare quem uuid := merger.exige_conta(); n text := merger.codigo(); e text; begin
  if not merger.tem_recurso('imagens') then perform merger.erro(403, 'Receber imagens por e-mail é um recurso Premium. Peça a liberação ao administrador.'); end if;
  if p_vistas is null or p_vistas not between 1 and 24 then perform merger.erro(400, 'Escolha de 1 a 24 imagens.'); end if;
  if p_tamanho is null or p_tamanho < 1 or p_tamanho > merger.cfg('imagens_mb') * 1048576 then perform merger.erro(413, format('A cena passa de %s MB. Desligue algum modelo e tente de novo.', merger.cfg('imagens_mb'))); end if;
  if p_link is not null and p_link !~ '^[0-9a-f]{32}$' then perform merger.erro(400, 'O link do pedido veio inválido.'); end if;
  perform pg_advisory_xact_lock(hashtext('pedido ' || quem::text));
  delete from merger.pedidos where uid = quem and estado = 'enviando';
  if exists (select 1 from merger.pedidos where uid = quem and estado in ('fila', 'fazendo')) then perform merger.erro(409, 'Você já tem um pedido em andamento. Espere o e-mail dele chegar.'); end if;
  if not merger.eh_equipe() and (select count(*) from merger.pedidos where uid = quem and estado <> 'falhou' and criado > now() - interval '30 days') >= merger.cfg('imagens_por_mes') then perform merger.erro(409, format('Sua conta já fez os %s pedidos dos últimos 30 dias.', merger.cfg('imagens_por_mes'))); end if;
  if (select coalesce(sum(tamanho), 0) from merger.pedidos where estado in ('enviando', 'fila', 'fazendo')) + p_tamanho > merger.cfg('imagens_fila_mb') * 1048576 then perform merger.erro(507, 'Há muitos pedidos na fila agora. Tente de novo mais tarde.'); end if;
  select email into e from auth.users where id = quem;
  insert into merger.pedidos (id, uid, email, titulo, link, vistas, tamanho, largura) values (n, quem, e, coalesce(nullif(left(trim(p_titulo), 200), ''), 'Projeto'), p_link, p_vistas, p_tamanho, merger.largura_da_conta(quem));
  return jsonb_build_object('id', n, 'arquivo', n || '/cena', 'email', e);
end $$;
create or replace function public.pegar_imagens() returns jsonb language plpgsql security definer set search_path = '' as $$ declare p merger.pedidos; lixo jsonb; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.computadores set visto = now() where uid = auth.uid();
  delete from merger.pedidos where estado = 'enviando' and criado < now() - interval '1 day'; delete from merger.pedidos where estado in ('pronto', 'falhou') and criado < now() - interval '90 days';
  update merger.pedidos set estado = 'falhou', erro = coalesce(erro, 'sem resposta'), fim = now() where estado = 'fazendo' and inicio < now() - interval '6 hours' and tentativas >= 3;
  select coalesce(jsonb_agg(o.name), '[]') into lixo from storage.objects o where o.bucket_id = 'imagens' and not exists (select 1 from merger.pedidos q where q.id = split_part(o.name, '/', 1) and q.estado in ('enviando', 'fila', 'fazendo'));
  select * into p from merger.pedidos where estado = 'fila' or (estado = 'fazendo' and inicio < now() - interval '6 hours') order by criado limit 1 for update skip locked;
  if p.id is null then return jsonb_build_object('pedido', null, 'apagar', lixo); end if;
  update merger.pedidos set estado = 'fazendo', inicio = now(), tentativas = tentativas + 1 where id = p.id;
  return jsonb_build_object('pedido', jsonb_build_object('id', p.id, 'email', p.email, 'titulo', p.titulo, 'link', p.link, 'vistas', p.vistas, 'largura', p.largura, 'tentativa', p.tentativas + 1, 'arquivo', p.id || '/cena'), 'apagar', lixo);
end $$;

-- Painel do computador que calcula as imagens (imagens/painel.html): ver a fila, tentar de novo e cancelar. Só para contas de merger.computadores.
alter table merger.pedidos add column computador uuid references auth.users (id) on delete set null;
create function merger.marcar_computador() returns trigger language plpgsql set search_path = '' as $$ begin new.computador := auth.uid(); return new; end $$;
create trigger pedidos_computador before update on merger.pedidos for each row when (new.estado = 'fazendo' and new.tentativas > old.tentativas) execute function merger.marcar_computador();

create function public.fila_imagens() returns jsonb language plpgsql security definer set search_path = '' as $$ declare r jsonb; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.computadores set visto = now() where uid = auth.uid();
  select coalesce(jsonb_agg(to_jsonb(x) order by x.criado), '[]') into r from (
    select p.id, p.email, p.titulo, p.link, p.vistas, p.largura, p.tamanho, p.estado, p.tentativas, p.erro, p.id || '/cena' as arquivo, extract(epoch from p.criado) as criado, extract(epoch from p.inicio) as inicio, extract(epoch from p.fim) as fim,
      p.computador is not distinct from auth.uid() as meu, coalesce(c.nome, '') as computador
    from merger.pedidos p left join merger.computadores c on c.uid = p.computador where p.estado <> 'enviando' order by (p.estado in ('fila', 'fazendo')) desc, p.criado desc limit 500) x;
  return r;
end $$;
/* O que falhou volta para a fila com as tentativas zeradas; o que este computador deixou pela metade, também. */
create function public.refazer_imagens(p_id text) returns boolean language plpgsql security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.pedidos set estado = 'fila', tentativas = 0, erro = null, inicio = null, fim = null where id = p_id and (estado = 'falhou' or (estado = 'fazendo' and computador = auth.uid())); return found;
end $$;
create function public.cancelar_imagens(p_id text) returns boolean language plpgsql security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  update merger.pedidos set estado = 'falhou', erro = 'Cancelado no painel', fim = now() where id = p_id and (estado = 'fila' or (estado = 'fazendo' and computador = auth.uid())); return found;
end $$;
revoke execute on function merger.marcar_computador(), merger.largura_da_conta(uuid), merger.liberar_premium(text, boolean, boolean, boolean, int) from public, anon, authenticated;
do $$ declare f text; begin foreach f in array array['fila_imagens()', 'refazer_imagens(text)', 'cancelar_imagens(text)'] loop
  execute 'revoke execute on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop; end $$;
