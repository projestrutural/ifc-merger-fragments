-- base_32: a conta vê, no menu do aplicativo, também os links ativos, o espaço usado e o limite dele, o período em que os envios renovam e a marca d'água.
-- Só leitura, e só da própria conta. Igual à da base_31, com estes campos a mais.
CREATE OR REPLACE FUNCTION public.minha_conta()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('equipe', merger.eh_equipe(), 'diasLink', merger.dias_link_de(auth.uid()), 'limiteArquivoMB', merger.cfg('limite_arquivo_mb'), 'email', (select email from auth.users where id = auth.uid()),
    'limiteLinks', case when not merger.livre(auth.uid(), 'limite_links') then coalesce((select limite_links from merger.contas where uid = auth.uid()), merger.cfg('links_por_conta')) end,
    'linksCriados', coalesce((select links_criados from merger.contas where uid = auth.uid()), 0),
    'imagensLargura', merger.largura_da_conta(auth.uid()),
    'imagensServico', (select remetente from merger.computadores where remetente is not null order by visto desc nulls last limit 1),
    'imagensProntas', coalesce((select imagens_prontas from merger.contas where uid = auth.uid()), 0),
    'imagensEnvios', merger.envios_de(auth.uid()) || jsonb_build_object('dias', merger.dias_de(auth.uid())),
    'linksAtivos', (select count(*) from merger.links where dono = auth.uid() and pronto and expira > now()),
    'espacoMB', round(merger.ocupado_por(auth.uid()) / 1048576.0, 1), 'cotaMB', merger.cota_mb(auth.uid()),
    'semMarca', coalesce((select sem_marca from merger.contas where uid = auth.uid()), coalesce(merger.cfg('padrao_sem_marca'), 0) = 1),
    'recursos', jsonb_build_object('ifc', merger.tem_recurso('ifc'), 'unreal', merger.tem_recurso('unreal'), 'imagens', merger.tem_recurso('imagens'))) $function$;
notify pgrst, 'reload schema';
