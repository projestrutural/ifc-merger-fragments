-- base_22: estender a validade de um link de compartilhamento que já existe (botão "Estender prazo" na lista de links da Central e do painel do celular).
-- Soma os dias à data em que o link vence (ou a hoje, se já passou); fica no histórico de Recursos Premium da conta dona do link.
create function public.estender_link(p_codigo text, p_dias int) returns jsonb language plpgsql security definer set search_path = '' as $$
declare l merger.links; begin
  if not (merger.eh_computador() or merger.eh_equipe()) then perform merger.erro(403, 'Só a equipe estende links.'); end if;
  if p_dias is null or p_dias not between 1 and 3650 then perform merger.erro(400, 'Estenda de 1 a 3650 dias.'); end if;
  update merger.links set expira = greatest(expira, now()) + make_interval(days => p_dias) where codigo = p_codigo returning * into l;
  if l.codigo is null then perform merger.erro(404, 'Este link não existe mais.'); end if;
  insert into merger.premium_historico (quem, computador, email, mudanca) values (auth.uid(), coalesce((select nome from merger.computadores where uid = auth.uid()), 'painel do celular'),
    coalesce((select email from auth.users where id = l.dono), '(conta apagada)'), jsonb_build_object('estender_link', l.titulo, 'dias', p_dias, 'ate', l.expira));
  return jsonb_build_object('codigo', l.codigo, 'expira', l.expira);
end $$;
revoke execute on function public.estender_link(text, int) from public, anon; grant execute on function public.estender_link(text, int) to authenticated;
