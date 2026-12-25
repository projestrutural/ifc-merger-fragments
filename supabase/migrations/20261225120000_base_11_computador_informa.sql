-- O computador que calcula as imagens informa o e-mail de onde elas saem e a resolução dele; o aplicativo mostra os dois antes do envio.
alter table merger.computadores add column remetente text, add column largura int check (largura between 640 and 3840), add column garante boolean not null default true;
comment on column merger.computadores.garante is 'true: quem contratou uma resolução maior recebe a contratada; false: ninguém passa da resolução do computador.';
create function public.informar_computador(p_remetente text, p_largura int, p_garante boolean) returns void language plpgsql security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  if p_remetente is null or length(p_remetente) > 200 or p_remetente !~ '^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$' then perform merger.erro(400, 'E-mail de envio inválido.'); end if;
  if p_largura is null or p_largura not between 640 and 3840 then perform merger.erro(400, 'Resolução inválida.'); end if;
  update merger.computadores set remetente = lower(p_remetente), largura = p_largura, garante = coalesce(p_garante, true), visto = now() where uid = auth.uid();
end $$;
revoke execute on function public.informar_computador(text, int, boolean) from public, anon; grant execute on function public.informar_computador(text, int, boolean) to authenticated;
/* Largura que a conta vai receber: sem resolução contratada, a do computador; com ela, a contratada (garante) ou, no máximo, a do computador. */
create or replace function merger.largura_da_conta(u uuid) returns int language sql stable security definer set search_path = '' as $$
  with a as (select coalesce((select imagens_largura from merger.contas where uid = u), case when merger.eh_equipe() then 3840 end) as contratada),
    c as (select largura, garante from merger.computadores where largura is not null order by visto desc nulls last limit 1)
  select case when c.largura is null then coalesce(a.contratada, merger.cfg('imagens_largura')::int) when a.contratada is null then c.largura when c.garante then greatest(a.contratada, c.largura) else least(a.contratada, c.largura) end from a left join c on true $$;
create or replace function public.minha_conta() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('equipe', merger.eh_equipe(), 'diasLink', merger.cfg('dias_link'), 'limiteArquivoMB', merger.cfg('limite_arquivo_mb'), 'email', (select email from auth.users where id = auth.uid()),
    'limiteLinks', case when not merger.eh_equipe() then coalesce((select limite_links from merger.contas where uid = auth.uid()), merger.cfg('links_por_conta')) end,
    'linksCriados', coalesce((select links_criados from merger.contas where uid = auth.uid()), 0),
    'imagensLargura', merger.largura_da_conta(auth.uid()),
    'imagensServico', (select remetente from merger.computadores where remetente is not null order by visto desc nulls last limit 1),
    'imagensProntas', coalesce((select imagens_prontas from merger.contas where uid = auth.uid()), 0),
    'recursos', jsonb_build_object('ifc', merger.tem_recurso('ifc'), 'unreal', merger.tem_recurso('unreal'), 'imagens', merger.tem_recurso('imagens'))) $$;
