-- Contas próprias: qualquer pessoa se cadastra com o e-mail dela e pode criar um link. O administrador aumenta o limite
-- de cada uma em Table Editor → esquema "merger" → tabela "contas" → coluna limite_links, ou no SQL Editor com
-- merger.liberar_links('pessoa@exemplo.com', 10). A equipe (merger.equipe) continua sem limite.
insert into merger.config values
  ('links_por_conta', '1'),
  ('mb_por_link', '100'),        -- espaço de cada conta = este valor × limite_links (ou contas.limite_mb)
  ('mb_visitante', '300'),       -- quem conduz uma apresentação e acrescenta modelos
  ('limite_contas_mb', '500')    -- todas as contas de fora da equipe juntas; o resto fica reservado à equipe
on conflict (chave) do nothing;

create table merger.contas (
  uid uuid primary key references auth.users (id) on delete cascade, email text,
  limite_links int not null default 1 check (limite_links >= 0), links_criados int not null default 0,
  limite_mb int check (limite_mb > 0), criado timestamptz not null default now());
comment on column merger.contas.limite_links is 'Total de links que a conta pode criar. Aumente aqui para liberar mais; 0 bloqueia.';
comment on column merger.contas.links_criados is 'Links já criados (apagar um link não devolve a vez).';
comment on column merger.contas.limite_mb is 'Espaço da conta em MB. Vazio: 100 MB por link liberado.';
alter table merger.contas enable row level security; revoke all on merger.contas from public, anon, authenticated;

/* Toda conta com e-mail aparece na tabela assim que é criada. Um erro aqui nunca impede o cadastro: a linha também nasce no primeiro uso. */
create function merger.nova_conta() returns trigger language plpgsql security definer set search_path = '' as $$ begin
  if new.email is not null and not coalesce(new.is_anonymous, false) then
    insert into merger.contas (uid, email, limite_links) values (new.id, new.email, coalesce(merger.cfg('links_por_conta'), 1)) on conflict (uid) do update set email = excluded.email;
  end if; return new;
exception when others then raise warning 'merger.nova_conta: %', sqlerrm; return new; end $$;
create trigger merger_nova_conta after insert or update of email on auth.users for each row execute function merger.nova_conta();
insert into merger.contas (uid, email) select id, email from auth.users where email is not null and not coalesce(is_anonymous, false) on conflict do nothing;

/* Conta da equipe, ou conta própria com o e-mail confirmado. */
create function merger.exige_conta() returns uuid language plpgsql volatile security definer set search_path = '' as $$ declare u auth.users; begin
  if merger.eh_equipe() then return auth.uid(); end if;
  select * into u from auth.users where id = auth.uid();
  if u.id is null or u.email is null or coalesce(u.is_anonymous, false) then perform merger.erro(403, 'Entre com a sua conta para continuar.'); end if;
  if u.email_confirmed_at is null then perform merger.erro(403, 'Confirme o seu e-mail antes de criar links.'); end if;
  insert into merger.contas (uid, email, limite_links) values (u.id, u.email, coalesce(merger.cfg('links_por_conta'), 1)) on conflict do nothing;
  return u.id;
end $$;

create or replace function merger.exige_equipe() returns uuid language plpgsql stable security definer set search_path = '' as $$ begin
  if not merger.eh_equipe() then perform merger.erro(403, 'Este recurso está liberado só para contas da equipe.'); end if; return auth.uid();
end $$;

/* Para o administrador, no SQL Editor. */
create function merger.liberar_links(p_email text, p_total int, p_mb int default null) returns text language plpgsql security definer set search_path = '' as $$ declare c merger.contas; begin
  update merger.contas set limite_links = p_total, limite_mb = coalesce(p_mb, limite_mb) where lower(email) = lower(trim(p_email)) returning * into c;
  if c.uid is null then raise exception 'Não há conta com o e-mail %.', p_email; end if;
  return format('%s pode criar %s link(s) no total; já criou %s.', c.email, c.limite_links, c.links_criados);
end $$;

-- ---------------------------------------------------------------- espaço
create function merger.ocupado_por(quem uuid) returns bigint language sql stable security definer set search_path = '' as $$ select coalesce(sum((metadata->>'size')::bigint), 0)::bigint from storage.objects where bucket_id = 'modelos' and owner_id = quem::text $$;
create function merger.ocupado_contas() returns bigint language sql stable security definer set search_path = '' as $$ select coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint from storage.objects o join merger.contas c on c.uid::text = o.owner_id where o.bucket_id = 'modelos' and not exists (select 1 from merger.equipe e where e.uid = c.uid) $$;
/* Espaço em MB; nulo = sem limite próprio (equipe). */
create function merger.cota_mb(quem uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from merger.equipe where uid = quem) then null
    else coalesce((select coalesce(c.limite_mb, merger.cfg('mb_por_link') * greatest(c.limite_links, 1)) from merger.contas c where c.uid = quem), merger.cfg('mb_visitante')) end $$;

-- Arquivo enviado por quem não é da equipe serve aos links de fora, mas não é reaproveitado nos links da equipe: ela envia o seu.
alter table merger.arquivos add column confiavel boolean not null default true;

create or replace function merger.preparar(l jsonb, quem uuid) returns jsonb language plpgsql set search_path = '' as $$
declare e text := merger.codigo(); f text[]; novo bigint; cota bigint := merger.cota_mb(quem); begin
  select array_agg(x.sha), sum(case when x.tipo in ('frag', 'zip') then x.tamanho else x.tamanho / 4 end) into f, novo from merger.ler_lista(l) x where not exists (select 1 from merger.arquivos a where a.sha = x.sha and (a.confiavel or cota is not null));
  if f is null then return jsonb_build_object('envio', e, 'faltam', '[]'::jsonb); end if;
  if cota is not null and merger.ocupado_por(quem) + novo > cota * 1048576 then perform merger.erro(413, format('Os modelos não cabem no espaço da sua conta (%s MB). Desligue algum modelo ou peça mais espaço ao administrador.', cota)); end if;
  if merger.ocupado() + novo > merger.cfg('limite_total_mb') * 1048576 or (exists (select 1 from merger.contas where uid = quem) and cota is not null and merger.ocupado_contas() + novo > merger.cfg('limite_contas_mb') * 1048576) then perform merger.erro(507, case when cota is null then 'O armazenamento na nuvem está cheio. Apague links antigos e tente de novo.' else 'O espaço para links está cheio no momento. Tente de novo mais tarde ou fale com o administrador.' end); end if;
  insert into merger.envios (id, sha, uid) select e, unnest(f), quem;
  return jsonb_build_object('envio', e, 'faltam', to_jsonb(f));
end $$;

create or replace function public.concluir_arquivo(p_sha text, p_envio text, p_partes int, p_gz boolean) returns void language plpgsql security definer set search_path = '' as $$
declare pasta text := p_sha || '/' || p_envio; begin
  if exists (select 1 from merger.arquivos where caminho = pasta) then return; end if; -- a resposta anterior se perdeu no caminho
  if not exists (select 1 from merger.envios where id = p_envio and sha = p_sha and uid = merger.eu()) then perform merger.erro(403, 'Envio não autorizado.'); end if;
  if p_partes not between 1 and 200 or (select count(*) from storage.objects o where o.bucket_id = 'modelos' and o.name in (select pasta || '/' || n from generate_series(0, p_partes - 1) n)) <> p_partes then perform merger.erro(409, 'Ainda falta enviar uma parte do arquivo.'); end if;
  insert into merger.arquivos (sha, caminho, gz, partes, confiavel) values (p_sha, pasta, p_gz, p_partes, merger.eh_equipe())
    on conflict (sha) do update set caminho = excluded.caminho, gz = excluded.gz, partes = excluded.partes, confiavel = true where excluded.confiavel and not arquivos.confiavel;
  delete from merger.envios where id = p_envio and sha = p_sha;
end $$;

-- ---------------------------------------------------------------- links
create or replace function public.minha_conta() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('equipe', merger.eh_equipe(), 'diasLink', merger.cfg('dias_link'), 'limiteArquivoMB', merger.cfg('limite_arquivo_mb'), 'email', (select email from auth.users where id = auth.uid()),
    'limiteLinks', case when not merger.eh_equipe() then coalesce((select limite_links from merger.contas where uid = auth.uid()), merger.cfg('links_por_conta')) end,
    'linksCriados', coalesce((select links_criados from merger.contas where uid = auth.uid()), 0)) $$;

create or replace function public.criar_link(p_titulo text, p_arquivos jsonb, p_cena jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare quem uuid := merger.exige_conta(); c text := merger.codigo(); chave text := merger.codigo(); cena jsonb; r jsonb; ct merger.contas; vence timestamptz := now() + make_interval(days => merger.cfg('dias_link')::int); begin
  if not merger.eh_equipe() then
    select * into ct from merger.contas where uid = quem for update;
    if ct.links_criados >= ct.limite_links then perform merger.erro(409, case when ct.limite_links = 0 then 'Sua conta está sem permissão para criar links. Fale com o administrador.' when ct.limite_links = 1 then 'Sua conta já criou o link permitido. Peça ao administrador a liberação de mais links.' else format('Sua conta já criou os %s links permitidos. Peça ao administrador a liberação de mais links.', ct.limite_links) end); end if;
    delete from merger.links where dono = quem and not pronto; -- uma tentativa interrompida não ocupa a vez
  end if;
  cena := merger.ler_partes(p_cena, array(select sha from merger.ler_lista(p_arquivos)));
  if not (cena ? 'modelos' or cena ? 'arquivo') then perform merger.erro(400, 'A cena veio vazia ou inválida.'); end if;
  if cena ? 'arquivo' and jsonb_array_length(p_arquivos) <> 1 then perform merger.erro(400, 'O link de download leva um arquivo só.'); end if;
  r := merger.preparar(p_arquivos, quem);
  insert into merger.links (codigo, apagar, dono, expira, titulo, cena) values (c, merger.resumo(chave), quem, vence, coalesce(nullif(left(trim(p_titulo), 200), ''), 'Projeto'),
    case when cena ? 'arquivo' then cena else cena || jsonb_build_object('vista', p_cena->'vista') end);
  insert into merger.link_arquivos select c, x.* from merger.ler_lista(p_arquivos) x;
  return r || jsonb_build_object('codigo', c, 'apagar', chave, 'expira', vence);
end $$;

create or replace function merger.do_dono(c text, chave text) returns void language plpgsql security definer set search_path = '' as $$ begin
  if not exists (select 1 from merger.links where codigo = c and expira > now() and (apagar = merger.resumo(coalesce(chave, '')) or dono = auth.uid())) then perform merger.erro(404, 'Link não encontrado (já foi apagado ou venceu).'); end if;
end $$;
/* A vez só é gasta quando o link fica pronto. */
create or replace function public.concluir_link(p_codigo text, p_apagar text) returns void language plpgsql security definer set search_path = '' as $$ declare l merger.links; begin
  perform merger.do_dono(p_codigo, p_apagar); select * into l from merger.links where codigo = p_codigo for update;
  if l.pronto then return; end if;
  if exists (select 1 from merger.link_arquivos f where f.link = p_codigo and not exists (select 1 from merger.arquivos a where a.sha = f.sha)) then perform merger.erro(409, 'Ainda falta enviar um dos arquivos.'); end if;
  if not exists (select 1 from merger.equipe where uid = l.dono) then
    update merger.contas set links_criados = links_criados + 1 where uid = l.dono and links_criados < limite_links;
    if not found then perform merger.erro(409, 'Sua conta já criou os links permitidos. Peça ao administrador a liberação de mais links.'); end if;
  end if;
  update merger.links set pronto = true where codigo = p_codigo;
end $$;

create or replace function public.comecar_apresentacao(p_codigo text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare l merger.links; i text := merger.codigo(); d text := merger.codigo(); p text; b bytea; vence timestamptz := now() + interval '12 hours'; begin
  perform merger.exige_conta(); l := merger.pronto(p_codigo);
  if not merger.eh_equipe() and l.dono <> auth.uid() then perform merger.erro(403, 'Só quem criou o link pode apresentá-lo.'); end if;
  loop
    b := uuid_send(gen_random_uuid());
    select string_agg(substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', (get_byte(b, n) & 31) + 1, 1), '') into p from generate_series(0, 3) n;
    exit when not exists (select 1 from merger.salas s where s.link = p_codigo and s.pin = merger.resumo(s.id || ':' || p));
  end loop;
  insert into merger.salas (id, link, pin, dono, expira, partes, vista) values (i, p_codigo, merger.resumo(i || ':' || p), merger.resumo(d), vence, l.cena - 'vista', nullif(l.cena->'vista', 'null'));
  insert into merger.convites values (i, auth.uid());
  return jsonb_build_object('id', i, 'pin', p, 'chave', '', 'dono', d, 'expira', vence);
end $$;

create or replace function public.vez_da_ia() returns void language plpgsql security definer set search_path = '' as $$ declare u uuid := merger.exige_conta(); begin
  if not merger.eh_equipe() then perform merger.erro(403, 'A ajuda da IA está liberada só para a equipe.'); end if;
  delete from merger.uso_ia where quando < now() - interval '1 day';
  if (select count(*) from merger.uso_ia where quando > now() - interval '1 hour') >= merger.cfg('ia_por_hora') then perform merger.erro(429, 'Limite de pedidos de IA por hora atingido. Tente mais tarde.'); end if;
  insert into merger.uso_ia (uid) values (u);
end $$;

/* A equipe recebe todos os arquivos sem uso; cada conta, só os que ela enviou. */
create or replace function public.limpar() returns text[] language plpgsql security definer set search_path = '' as $$ declare s merger.salas; quem uuid := merger.exige_conta(); begin
  for s in select * from merger.salas where expira <= now() for update skip locked loop perform merger.aplicar(s); perform merger.avisar(s.id, '{"t":"fim","motivo":"O código da apresentação venceu (12 horas)."}'); delete from merger.salas where id = s.id; end loop;
  delete from merger.links where expira <= now() or (not pronto and criado < now() - interval '1 day');
  delete from merger.envios where criado < now() - interval '1 day';
  delete from merger.arquivos a where a.criado < now() - interval '1 hour' and not exists (select 1 from merger.link_arquivos f where f.sha = a.sha) and not exists (select 1 from merger.sala_arquivos f where f.sha = a.sha);
  delete from auth.users u where u.is_anonymous and u.created_at < now() - interval '60 days' and not exists (select 1 from merger.convites c where c.uid = u.id); -- visitantes antigos: ao voltar, ganham outra sessão
  return array(select o.name from storage.objects o where o.bucket_id = 'modelos' and (merger.eh_equipe() or o.owner_id = quem::text) and merger.sem_uso(o.name) limit 1000);
end $$;

-- ---------------------------------------------------------------- Storage
create function merger.meu_envio(nome text) returns boolean language sql stable security definer set search_path = '' as $$ select nome ~ '^[0-9a-f]{64}/[0-9a-f]{32}/\d{1,3}$' and exists (select 1 from merger.envios e where e.id = split_part(nome, '/', 2) and e.sha = split_part(nome, '/', 1) and e.uid = auth.uid() and e.criado > now() - interval '1 day') $$;
/* O tamanho declarado é só uma promessa: cada parte confere o que já foi mesmo gravado. */
create or replace function merger.pode_enviar(nome text) returns boolean language sql stable security definer set search_path = '' as $$
  select merger.meu_envio(nome) and merger.ocupado() < merger.cfg('limite_total_mb') * 1048576 and coalesce(merger.ocupado_por(auth.uid()) < merger.cota_mb(auth.uid()) * 1048576, true) $$;
create or replace function merger.pode_baixar(nome text) returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from merger.arquivos a where a.caminho = merger.pasta(nome) and merger.pode_ver(a.sha)) or merger.meu_envio(nome) or (merger.eh_equipe() and merger.sem_uso(nome)) $$;
drop policy "merger: baixar do link ou da sala" on storage.objects;
create policy "merger: baixar do link ou da sala" on storage.objects for select to authenticated using (bucket_id = 'modelos' and (owner_id = auth.uid()::text or merger.pode_baixar(name)));
drop policy "merger: equipe remove sem uso" on storage.objects;
create policy "merger: remover sem uso" on storage.objects for delete to authenticated using (bucket_id = 'modelos' and (merger.eh_equipe() or owner_id = auth.uid()::text) and merger.sem_uso(name));

revoke execute on function merger.nova_conta(), merger.exige_conta(), merger.liberar_links(text, int, int), merger.ocupado_por(uuid), merger.ocupado_contas(), merger.cota_mb(uuid), merger.meu_envio(text) from public, anon, authenticated;
notify pgrst, 'reload schema';
