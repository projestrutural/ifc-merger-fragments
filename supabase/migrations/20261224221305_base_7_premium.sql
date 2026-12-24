-- Recursos Premium, liberados conta a conta: incluir o arquivo IFC no link e ver o Tour virtual com o Unreal Engine.
-- O administrador libera em Table Editor → esquema "merger" → tabela "contas" → colunas incluir_ifc e unreal, ou no SQL Editor
-- com merger.liberar_premium('pessoa@exemplo.com'). A equipe (merger.equipe) tem os dois.
alter table merger.contas add column incluir_ifc boolean not null default false, add column unreal boolean not null default false;
comment on column merger.contas.incluir_ifc is 'Premium: pode incluir o arquivo IFC nos links que cria.';
comment on column merger.contas.unreal is 'Premium: pode abrir o Tour virtual com o Unreal Engine.';

create function merger.tem_recurso(r text) returns boolean language sql stable security definer set search_path = '' as $$
  select merger.eh_equipe() or coalesce((select case r when 'ifc' then c.incluir_ifc when 'unreal' then c.unreal end from merger.contas c where c.uid = auth.uid()), false) $$;

/* Para o administrador, no SQL Editor. Sem dizer quais, libera os dois; false retira. */
create function merger.liberar_premium(p_email text, p_ifc boolean default true, p_unreal boolean default true) returns text language plpgsql security definer set search_path = '' as $$ declare c merger.contas; begin
  update merger.contas set incluir_ifc = p_ifc, unreal = p_unreal where lower(email) = lower(trim(p_email)) returning * into c;
  if c.uid is null then raise exception 'Não há conta com o e-mail %.', p_email; end if;
  return format('%s: IFC no link %s; Unreal Engine %s.', c.email, case when c.incluir_ifc then 'liberado' else 'bloqueado' end, case when c.unreal then 'liberado' else 'bloqueado' end);
end $$;

create or replace function public.minha_conta() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('equipe', merger.eh_equipe(), 'diasLink', merger.cfg('dias_link'), 'limiteArquivoMB', merger.cfg('limite_arquivo_mb'), 'email', (select email from auth.users where id = auth.uid()),
    'limiteLinks', case when not merger.eh_equipe() then coalesce((select limite_links from merger.contas where uid = auth.uid()), merger.cfg('links_por_conta')) end,
    'linksCriados', coalesce((select links_criados from merger.contas where uid = auth.uid()), 0),
    'recursos', jsonb_build_object('ifc', merger.tem_recurso('ifc'), 'unreal', merger.tem_recurso('unreal'))) $$;

create or replace function public.criar_link(p_titulo text, p_arquivos jsonb, p_cena jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare quem uuid := merger.exige_conta(); c text := merger.codigo(); chave text := merger.codigo(); cena jsonb; r jsonb; ct merger.contas; vence timestamptz := now() + make_interval(days => merger.cfg('dias_link')::int); begin
  if not merger.eh_equipe() then
    select * into ct from merger.contas where uid = quem for update;
    if ct.links_criados >= ct.limite_links then perform merger.erro(409, case when ct.limite_links = 0 then 'Sua conta está sem permissão para criar links. Fale com o administrador.' when ct.limite_links = 1 then 'Sua conta já criou o link permitido. Peça ao administrador a liberação de mais links.' else format('Sua conta já criou os %s links permitidos. Peça ao administrador a liberação de mais links.', ct.limite_links) end); end if;
    delete from merger.links where dono = quem and not pronto; -- uma tentativa interrompida não ocupa a vez
  end if;
  cena := merger.ler_partes(p_cena, array(select sha from merger.ler_lista(p_arquivos)));
  if not (cena ? 'modelos' or cena ? 'arquivo') then perform merger.erro(400, 'A cena veio vazia ou inválida.'); end if;
  if cena ? 'modelos' and not merger.tem_recurso('ifc') and exists (select 1 from merger.ler_lista(p_arquivos) x where x.tipo = 'ifc') then perform merger.erro(403, 'Incluir o arquivo IFC no link é um recurso Premium. Peça a liberação ao administrador, ou crie o link só com o 3D.'); end if;
  if cena ? 'arquivo' and jsonb_array_length(p_arquivos) <> 1 then perform merger.erro(400, 'O link de download leva um arquivo só.'); end if;
  r := merger.preparar(p_arquivos, quem);
  insert into merger.links (codigo, apagar, dono, expira, titulo, cena) values (c, merger.resumo(chave), quem, vence, coalesce(nullif(left(trim(p_titulo), 200), ''), 'Projeto'),
    case when cena ? 'arquivo' then cena else cena || jsonb_build_object('vista', p_cena->'vista') end);
  insert into merger.link_arquivos select c, x.* from merger.ler_lista(p_arquivos) x;
  return r || jsonb_build_object('codigo', c, 'apagar', chave, 'expira', vence);
end $$;

revoke execute on function merger.tem_recurso(text), merger.liberar_premium(text, boolean, boolean) from public, anon, authenticated;
