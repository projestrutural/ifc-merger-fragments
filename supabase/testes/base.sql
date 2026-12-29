-- Regras de acesso e fluxo completo. Uso: npm run teste-supabase (veja LEIA-ME.md). Qualquer falha interrompe.
\set ON_ERROR_STOP on
\set QUIET on
create schema teste; grant usage on schema teste to authenticated, anon;
create function teste.sou(quem text) returns void language plpgsql security definer as $$ declare u auth.users; begin
  select * into u from auth.users where email = quem; perform set_config('request.jwt.claims', jsonb_build_object('sub', u.id, 'email', u.email, 'is_anonymous', u.is_anonymous)::text, false); end $$;
create function teste.ok(v boolean, nome text) returns void language plpgsql as $$ begin if v is not true then raise exception 'FALHOU: %', nome; end if; raise notice 'ok  %', nome; end $$;
create function teste.nega(q text, codigo text, nome text) returns void language plpgsql as $$ begin
  begin execute q; exception when others then if sqlstate = codigo then raise notice 'ok  %', nome; return; end if; raise exception 'FALHOU: % (veio % %)', nome, sqlstate, sqlerrm; end; raise exception 'FALHOU: % (foi aceito)', nome; end $$;
create function teste.sha(n text) returns text language sql immutable as $$ select encode(sha256(n::bytea), 'hex') $$;
create table teste.v (k text primary key, v text); grant all on teste.v to authenticated;
create function teste.g(chave text) returns text language sql as $$ select v from teste.v where k = chave $$;
create function teste.s(chave text, valor text) returns void language sql as $$ insert into teste.v values (chave, valor) on conflict (k) do update set v = excluded.v $$;
create function teste.lista(variadic n text[]) returns jsonb language sql as $$ select jsonb_agg(jsonb_build_object('sha', teste.sha(x), 'tipo', case when x like '%frag' then 'frag' else 'ifc' end, 'tamanho', 1000)) from unnest(n) x $$;
create function teste.cena(variadic n text[]) returns jsonb language sql as $$ select jsonb_build_object('modelos', jsonb_agg(jsonb_build_object('sha', teste.sha(x || '.ifc'), 'frag', teste.sha(x || '.frag'))), 'vista', '{"position":[1,2,3]}'::jsonb, 'tint', true, 'invasor', 1) from unnest(n) x $$;
create function teste.envia(r jsonb) returns void language plpgsql as $$ declare f text; begin for f in select jsonb_array_elements_text(r->'faltam') loop insert into storage.objects (bucket_id, name, metadata) values ('modelos', f || '/' || (r->>'envio') || '/0', '{"size":1000}'); perform public.concluir_arquivo(f, r->>'envio', 1, false); end loop; end $$;
insert into auth.users (email, is_anonymous) values ('ana@e', false), ('estranho@e', false), ('v1', true), ('v2', true), ('v3', true);
do $$ begin perform merger.incluir_na_equipe('ANA@e', 'Ana'); end $$;
set role anon;
select teste.nega('select public.abrir_link(''x'')', '42501', 'sem sessão não chama nada');
set role authenticated;
select teste.nega('select * from merger.links', '42501', 'tabelas fechadas para a API');
select teste.sou('estranho@e');
select teste.nega('select public.criar_link(''t'', teste.lista(''a.ifc''), teste.cena(''a''))', 'PT403', 'conta fora da equipe não cria link');
select teste.nega('select public.vez_da_ia()', 'PT403', 'conta fora da equipe não usa a IA');
select teste.nega('select merger.incluir_na_equipe(''estranho@e'')', '42501', 'ninguém se inclui na equipe');
select teste.sou('ana@e');
select teste.nega('select public.criar_link(''t'', teste.lista(''a.ifc''), teste.cena(''a''))', 'PT400', 'cena que cita arquivo não enviado');
do $$ declare r jsonb; begin r := public.criar_link(' Prédio ', teste.lista('a.ifc', 'a.frag'), teste.cena('a')); perform teste.s('link', r->>'codigo'), teste.s('apagar', r->>'apagar'), teste.s('envio', r::text);
  perform teste.ok(jsonb_array_length(r->'faltam') = 2, 'link criado pede os dois arquivos'); end $$;
select teste.nega('select public.concluir_link(teste.g(''link''), teste.g(''apagar''))', 'PT409', 'não conclui sem os arquivos');
select teste.sou('v1');
select teste.nega('select teste.envia(teste.g(''envio'')::jsonb)', '42501', 'visitante não grava no envio de outro');
select teste.nega('select public.abrir_link(teste.g(''link''))', 'PT404', 'link sem concluir não abre');
select teste.sou('ana@e');
select teste.nega('insert into storage.objects (bucket_id, name) values (''modelos'', ''solto'')', '42501', 'nem a equipe grava fora do envio');
select teste.envia(teste.g('envio')::jsonb), public.concluir_link(teste.g('link'), teste.g('apagar'));
select teste.sou('v1');
select teste.nega('select public.arquivo(teste.sha(''a.ifc''))', 'PT403', 'arquivo fechado antes de abrir o link');
select teste.ok((select count(*) from storage.objects) = 0, 'Storage fechado antes de abrir o link');
do $$ declare r jsonb := public.abrir_link(teste.g('link')); begin perform teste.ok(r->>'titulo' = 'Prédio' and not r->'cena' ? 'invasor' and r->'cena'->'vista' is not null, 'visitante abre o link, só com as partes conhecidas'); end $$;
select teste.ok((select count(*) from storage.objects) = 2 and public.arquivo(teste.sha('a.ifc'))->>'partes' = '1', 'visitante baixa os arquivos do link');
select teste.nega('select public.apagar_link(teste.g(''link''), ''errada'')', 'PT404', 'visitante não apaga o link');
select teste.nega('select public.comecar_apresentacao(teste.g(''link''))', 'PT403', 'visitante não inicia apresentação');
-- tour em conjunto
select set_config('realtime.topic', 'tour:' || teste.g('link'), false);
insert into realtime.messages (topic, extension) values ('x', 'broadcast'), ('x', 'presence');
select teste.ok((select count(*) from realtime.messages) >= 2, 'quem abriu o link entra no tour e ouve os outros');
select teste.sou('v2');
select teste.ok((select count(*) from realtime.messages) = 0, 'quem não abriu o link não ouve o tour');
select teste.nega('insert into realtime.messages (topic, extension) values (''x'', ''broadcast'')', '42501', 'nem fala nele');
select teste.sou('v1'); select set_config('realtime.topic', 'tour:' || repeat('0', 32), false);
select teste.nega('insert into realtime.messages (topic, extension) values (''x'', ''presence'')', '42501', 'link que não existe não tem tour');
reset role; delete from realtime.messages; update merger.links set expira = now() - interval '1 second'; set role authenticated; select set_config('realtime.topic', 'tour:' || teste.g('link'), false);
select teste.nega('insert into realtime.messages (topic, extension) values (''x'', ''broadcast'')', '42501', 'link vencido fecha o tour');
reset role; update merger.links set expira = now() + interval '30 days'; select set_config('realtime.topic', '', false); set role authenticated;
-- apresentação
select teste.sou('ana@e');
do $$ declare r jsonb := public.comecar_apresentacao(teste.g('link')); e jsonb; begin perform teste.s('sala', r->>'id'), teste.s('pin', r->>'pin'); perform teste.ok(r->>'pin' ~ '^[2-9A-HJ-NP-Z]{4}$', 'código de 4 caracteres');
  e := public.sala_entrar(r->>'id', 'sessao-da-ana-0001', r->>'dono', 'Ana'); perform teste.s('ana', e->>'uid'); perform teste.ok(e->>'condutor' = e->>'uid', 'quem cria conduz'); end $$;
select teste.sou('v1');
select teste.nega('select public.sala_entrar(teste.g(''sala''), ''sessao-do-v1-000001'', null, ''V1'')', 'PT403', 'sem o código não entra na sala');
select teste.ok(public.entrar_apresentacao(teste.g('link'), '0000')->>'status' = '403', 'código errado') from generate_series(1, 5);
select teste.ok(public.entrar_apresentacao(teste.g('link'), teste.g('pin'))->>'status' = '429', 'cinco erros travam por 1 minuto');
reset role; update merger.tentativas set ate = null, n = 0; set role authenticated;
select teste.ok(public.entrar_apresentacao(teste.g('link'), lower(teste.g('pin')))->>'id' = teste.g('sala'), 'código certo entra');
do $$ declare e jsonb := public.sala_entrar(teste.g('sala'), 'sessao-do-v1-000001', 'x', 'V1'); begin perform teste.s('v1', e->>'uid'); perform teste.ok(e->>'condutor' = teste.g('ana') and jsonb_array_length(e->'partes'->'modelos') = 1, 'visitante recebe o estado e segue'); end $$;
select teste.ok(jsonb_array_length(public.sala_pessoas(teste.g('sala'))) = 2, 'lista de participantes');
select teste.ok(public.sala_estado(teste.g('sala'), 'sessao-do-v1-000001', '{"tint":false}') = 0, 'quem segue não muda o estado');
select teste.nega('select public.sala_estado(teste.g(''sala''), ''sessao-da-ana-0001'', ''{"tint":false}'')', 'PT403', 'a sessão de outra pessoa não serve');
-- canais: cada um só fala no próprio
select set_config('realtime.topic', 'sala:' || teste.g('sala') || ':' || teste.g('ana'), false);
select teste.nega('insert into realtime.messages (topic, extension) values (realtime.topic(), ''broadcast'')', '42501', 'visitante não fala no canal de quem conduz');
select set_config('realtime.topic', 'sala:' || teste.g('sala'), false);
select teste.nega('insert into realtime.messages (topic, extension) values (realtime.topic(), ''broadcast'')', '42501', 'ninguém fala no canal da sala: só o banco');
insert into realtime.messages (topic, extension) values (realtime.topic(), 'presence');
select teste.ok((select count(*) from realtime.messages) > 0, 'participante ouve a sala');
select set_config('realtime.topic', 'sala:' || teste.g('sala') || ':' || teste.g('v1'), false);
insert into realtime.messages (topic, extension) values (realtime.topic(), 'broadcast');
select teste.sou('v2');
select teste.ok((select count(*) from realtime.messages) = 0, 'quem não entrou não ouve a sala');
select teste.nega('select public.sala_sincronizar(teste.g(''sala''))', 'PT410', 'quem não entrou não lê o estado');
-- estado, tour, condução
select teste.sou('ana@e');
select teste.nega('select public.sala_estado(teste.g(''sala''), ''sessao-da-ana-0001'', jsonb_build_object(''modelos'', teste.cena(''zz'')->''modelos''))', 'PT400', 'estado que cita arquivo desconhecido');
select teste.ok(public.sala_estado(teste.g('sala'), 'sessao-da-ana-0001', jsonb_build_object('tint', false, 'tour', jsonb_build_object('id', 'tour1', 'modelos', jsonb_build_array(jsonb_build_object('sha', teste.sha('a.ifc')))))) = 1, 'condutor muda o estado e abre o tour');
select teste.ok(public.sala_pulso(teste.g('sala'), 'sessao-da-ana-0001', '{"position":[9,9,9]}', null, 'tour1', '{"p":[1,2,3]}'), 'condutor grava a posição');
select teste.ok(public.sala_sincronizar(teste.g('sala'), array['tour'])->'partes' = jsonb_build_object('tour', jsonb_build_object('id', 'tour1', 'modelos', jsonb_build_array(jsonb_build_object('sha', teste.sha('a.ifc'))), 'estado', '{"p":[1,2,3]}'::jsonb)), 'posição do tour fica para quem entrar depois');
select public.sala_estado(teste.g('sala'), 'sessao-da-ana-0001', jsonb_build_object('rascunhos', repeat('x', 300000)));
reset role; select teste.ok((select payload ? 'chaves' and not payload ? 'partes' from realtime.messages where payload->>'t' = 'estado' order by id desc limit 1), 'estado grande vira aviso, sem estourar a mensagem'); set role authenticated;
select teste.sou('v1'); select public.sala_pedir(teste.g('sala'), 'sessao-do-v1-000001');
select teste.nega('select public.sala_anexar(teste.g(''sala''), ''sessao-do-v1-000001'', teste.lista(''b.ifc''))', 'PT403', 'quem segue não envia modelo');
select teste.sou('ana@e'); select public.sala_responder(teste.g('sala'), 'sessao-da-ana-0001', teste.g('v1'), true);
select teste.ok(not public.sala_pulso(teste.g('sala'), 'sessao-da-ana-0001', '{}', null, null, null), 'antigo condutor deixa de mover a sala');
select teste.sou('v1');
do $$ declare r jsonb := public.sala_anexar(teste.g('sala'), 'sessao-do-v1-000001', teste.lista('b.ifc', 'b.frag')); begin perform teste.envia(r); end $$;
select teste.ok(public.sala_estado(teste.g('sala'), 'sessao-do-v1-000001', jsonb_build_object('modelos', teste.cena('a', 'b')->'modelos')) = 3, 'novo condutor acrescenta um modelo');
select teste.nega('select public.sala_encerrar(teste.g(''sala''), ''sessao-do-v1-000001'')', 'PT403', 'só quem criou encerra');
select teste.sou('ana@e');
select public.sala_vaga(teste.g('sala'), 'sessao-da-ana-0001'); select teste.ok(public.sala_sincronizar(teste.g('sala'))->>'condutor' = teste.g('v1'), 'condutor presente não perde a vez');
reset role; update merger.salas set visto = now() - interval '1 minute'; set role authenticated;
select public.sala_vaga(teste.g('sala'), 'sessao-da-ana-0001'); select teste.ok(public.sala_sincronizar(teste.g('sala'))->>'condutor' = teste.g('ana'), 'condutor sumiu: volta para quem criou');
select teste.ok((public.abrir_link(teste.g('link'))->>'aoVivo')::boolean, 'link avisa que há apresentação em andamento');
select public.sala_encerrar(teste.g('sala'), 'sessao-da-ana-0001');
select teste.ok(not (public.abrir_link(teste.g('link'))->>'aoVivo')::boolean, 'e deixa de avisar quando ela acaba');
select teste.sou('v2'); select teste.ok(jsonb_array_length(public.abrir_link(teste.g('link'))->'cena'->'modelos') = 2, 'o link guarda o estado final'); select teste.ok(public.arquivo(teste.sha('b.ifc')) is not null, 'e os modelos que entraram na apresentação');
-- link de download de um arquivo ("Enviar…")
select teste.sou('ana@e');
do $$ declare r jsonb := public.criar_link('Obra.zip', jsonb_build_array(jsonb_build_object('sha', teste.sha('pacote.zip'), 'tipo', 'zip', 'tamanho', 1000)), jsonb_build_object('arquivo', jsonb_build_object('sha', teste.sha('pacote.zip'), 'nome', ' Obra.zip '), 'modelos2', 1, 'vista', '{}'::jsonb));
begin perform teste.envia(r); perform teste.s('dl', r->>'codigo'); perform teste.s('dlapagar', r->>'apagar'); end $$;
select public.concluir_link(teste.g('dl'), teste.g('dlapagar'));
select teste.nega('select public.criar_link(''x'', teste.lista(''a.ifc''), jsonb_build_object(''arquivo'', jsonb_build_object(''sha'', teste.sha(''outro''), ''nome'', ''x.ifc'')))', 'PT400', 'link de download só aponta para o arquivo enviado');
select teste.nega('select public.criar_link(''x'', teste.lista(''a.ifc'', ''a.frag''), jsonb_build_object(''arquivo'', jsonb_build_object(''sha'', teste.sha(''a.ifc''), ''nome'', ''x.ifc'')))', 'PT400', 'link de download leva um arquivo só');
select teste.nega('select public.criar_link(''x'', teste.lista(''a.ifc''), jsonb_build_object(''arquivo'', jsonb_build_object(''sha'', teste.sha(''a.ifc''), ''nome'', ''../x.ifc'')))', 'PT400', 'nome do arquivo sem pastas');
select teste.sou('v3'); select teste.ok(public.abrir_link(teste.g('dl'))->'cena' = jsonb_build_object('arquivo', jsonb_build_object('sha', teste.sha('pacote.zip'), 'nome', 'Obra.zip')), 'link de download abre só com o arquivo');
select teste.ok(public.arquivo(teste.sha('pacote.zip')) is not null, 'quem abriu o link baixa o arquivo');
select teste.sou('ana@e'); select public.apagar_link(teste.g('dl'), teste.g('dlapagar'));
-- reaproveitamento, cota e limpeza
select teste.sou('ana@e');
select teste.ok(jsonb_array_length(public.criar_link('2', teste.lista('a.ifc', 'a.frag'), teste.cena('a'))->'faltam') = 0, 'modelo já guardado não sobe de novo');
reset role; update merger.config set valor = '0' where chave = 'limite_total_mb'; set role authenticated;
select teste.nega('select public.criar_link(''t'', teste.lista(''c.ifc'', ''c.frag''), teste.cena(''c''))', 'PT507', 'nuvem cheia avisa');
reset role; update merger.config set valor = '950' where chave = 'limite_total_mb'; set role authenticated;
select teste.ok(cardinality(public.limpar()) = 0, 'limpeza não toca no que está em uso');
select public.salvar_classificacao('Obra', '{"x":"viga"}'); select teste.ok(public.classificacoes() = '{"Obra":{"x":"viga"}}', 'classificação salva'); select teste.ok(public.salvar_classificacao('Obra', null) = '{}', 'classificação apagada');
select public.apagar_link(teste.g('link'), teste.g('apagar'));
reset role; update merger.links set expira = now() - interval '1 second'; update merger.arquivos set criado = now() - interval '2 hours'; set role authenticated;
select teste.sou('v2'); select teste.ok((select count(*) from storage.objects) = 0, 'link vencido fecha os arquivos na hora'); delete from storage.objects;
select teste.nega('select public.limpar()', 'PT403', 'visitante não limpa');
reset role; update auth.users set created_at = now() - interval '90 days' where email in ('v3', 'estranho@e'); set role authenticated;
select teste.sou('ana@e'); do $$ declare l text[] := public.limpar(); begin perform teste.ok(cardinality(l) = 5, 'limpeza devolve os arquivos sem uso'); delete from storage.objects where name = any (l); end $$;
reset role; select teste.ok((select count(*) from storage.objects) = 0, 'espaço liberado');
-- contas próprias: um link cada, até o administrador liberar mais
insert into auth.users (email, email_confirmed_at) values ('conta@e', now()), ('outra@e', now());
select teste.ok((select limite_links = 1 and links_criados = 0 from merger.contas where email = 'conta@e'), 'conta nova aparece na tabela com 1 link');
set role authenticated; select teste.sou('estranho@e');
select teste.nega('select public.criar_link(''t'', teste.lista(''k.ifc'', ''k.frag''), teste.cena(''k''))', 'PT403', 'e-mail sem confirmar não cria link');
select teste.sou('conta@e');
select teste.ok(public.minha_conta() @> '{"equipe":false,"limiteLinks":1,"linksCriados":0,"email":"conta@e"}', 'a conta vê o próprio limite');
do $$ begin perform teste.ok(public.minha_conta()->'recursos' = '{"ifc":false,"unreal":false,"imagens":true}', 'imagens gratuitas para toda conta confirmada'); end $$; reset role; update merger.config set valor = '0' where chave = 'imagens_gratis'; set role authenticated;
select teste.ok(public.minha_conta()->'recursos' = '{"ifc":false,"unreal":false,"imagens":false}', 'a conta começa sem os recursos Premium');
select teste.nega('select public.criar_link(''t'', teste.lista(''k.ifc'', ''k.frag''), teste.cena(''k''))', 'PT403', 'IFC no link é recusado sem liberação');
select teste.nega('update merger.contas set incluir_ifc = true', '42501', 'a conta não libera o próprio Premium'); select teste.nega('select merger.liberar_premium(''conta@e'')', '42501', 'nem chama a liberação Premium');
reset role; select teste.ok(merger.liberar_premium('CONTA@e', true, false, false) = 'conta@e: IFC no link liberado; Unreal Engine bloqueado; imagens por e-mail bloqueado, com até 1920 pixels de largura.', 'administrador libera só o IFC'); update merger.contas set incluir_ifc = true where email = 'outra@e'; set role authenticated; select teste.sou('conta@e');
select teste.ok(public.minha_conta()->'recursos' = '{"ifc":true,"unreal":false,"imagens":false}', 'e a conta passa a ver o recurso');
do $$ declare r jsonb := public.criar_link('parou no meio', teste.lista('k.ifc', 'k.frag'), teste.cena('k')); begin null; end $$;
do $$ declare r jsonb := public.criar_link('Meu', teste.lista('k.ifc', 'k.frag'), teste.cena('k')); begin perform teste.envia(r); perform teste.s('k', r->>'codigo'), teste.s('kapagar', r->>'apagar'); perform public.concluir_link(r->>'codigo', r->>'apagar'); perform public.concluir_link(r->>'codigo', r->>'apagar'); end $$;
select teste.ok(public.minha_conta()->>'linksCriados' = '1', 'tentativa interrompida e repetição não gastam a vez');
-- uso da conta (base_32)
select teste.ok(public.minha_conta() @> '{"linksAtivos":1,"semMarca":false}' and (public.minha_conta()->>'espacoMB')::numeric >= 0 and (public.minha_conta()->>'cotaMB')::int > 0 and public.minha_conta()->'imagensEnvios'->>'dias' = '30', 'a conta vê links ativos, espaço, marca e período');
select teste.nega('select public.criar_link(''t'', teste.lista(''k.ifc'', ''k.frag''), teste.cena(''k''))', 'PT409', 'segundo link é recusado');
select teste.nega('select public.vez_da_ia()', 'PT403', 'conta própria não usa a IA'); select teste.nega('select public.classificacoes()', 'PT403', 'nem as classificações da equipe');
select teste.nega('update merger.contas set limite_links = 99', '42501', 'a conta não muda o próprio limite'); select teste.nega('select merger.liberar_links(''conta@e'', 99)', '42501', 'nem chama a liberação');
select teste.ok(public.comecar_apresentacao(teste.g('k')) ? 'pin', 'apresenta o próprio link');
select teste.sou('outra@e'); select teste.nega('select public.comecar_apresentacao(teste.g(''k''))', 'PT403', 'mas não o de outra pessoa'); select teste.nega('select public.apagar_link(teste.g(''k''), '''')', 'PT404', 'nem apaga o de outra pessoa');
select teste.ok((select count(*) from storage.objects) = 0, 'nem vê os arquivos dela');
select teste.sou('v1'); select teste.ok(public.abrir_link(teste.g('k'))->>'titulo' = 'Meu', 'quem recebe abre sem conta');
select teste.sou('ana@e'); select teste.ok(jsonb_array_length(public.criar_link('eq', teste.lista('k.ifc', 'k.frag'), teste.cena('k'))->'faltam') = 2, 'a equipe não reaproveita arquivo de conta de fora');
do $$ declare r jsonb := public.criar_link('eq2', teste.lista('k.ifc', 'k.frag'), teste.cena('k')); begin perform teste.envia(r); perform public.concluir_link(r->>'codigo', r->>'apagar'); end $$;
reset role; select teste.ok((select bool_and(confiavel) from merger.arquivos where sha in (teste.sha('k.ifc'), teste.sha('k.frag'))), 'e o envio dela passa a valer'); set role authenticated;
select teste.sou('conta@e'); select public.apagar_link(teste.g('k'), '');
select teste.nega('select public.criar_link(''t'', teste.lista(''k.ifc'', ''k.frag''), teste.cena(''k''))', 'PT409', 'apagar o link não devolve a vez');
select teste.ok(cardinality(public.limpar()) = 2, 'a conta recebe para remover só os arquivos dela'); do $$ declare n int; begin delete from storage.objects; get diagnostics n = row_count; perform teste.ok(n = 2, 'e só remove os dela'); end $$;
reset role; select teste.ok(merger.liberar_links('CONTA@e', 3) like '%3 link%', 'administrador libera mais links'); set role authenticated;
select teste.sou('conta@e'); select teste.ok(public.criar_link('Dois', teste.lista('m.ifc', 'm.frag'), teste.cena('m')) ? 'codigo', 'conta liberada cria outro');
select teste.ok(public.criar_link('Só o 3D', jsonb_build_array(jsonb_build_object('sha', teste.sha('n.frag'), 'tipo', 'frag', 'tamanho', 1000), jsonb_build_object('sha', teste.sha('n.meta'), 'tipo', 'meta', 'tamanho', 100)),
  jsonb_build_object('modelos', jsonb_build_array(jsonb_build_object('nome', 'n', 'sha', teste.sha('n.frag'), 'frag', teste.sha('n.frag'), 'meta', teste.sha('n.meta'))))) ? 'codigo', 'link sem o IFC, só com o 3D, é aceito');
-- imagens por e-mail
select teste.nega('select public.pedir_imagens(''t'', 3, 1000, null, true)', 'PT403', 'imagens são recusadas sem liberação');
reset role; select merger.liberar_premium('conta@e'); insert into auth.users (email, is_anonymous, email_confirmed_at) values ('pc@e', false, now()); select merger.autorizar_computador('pc@e', 'Escritório'); set role authenticated; select teste.sou('conta@e');
select teste.nega('select public.pedir_imagens(''t'', 25, 1000, null, true)', 'PT400', 'no máximo 24 imagens'); select teste.nega('select public.pedir_imagens(''t'', 3, 99000000, null, true)', 'PT413', 'cena grande demais é recusada'); select teste.nega('select public.pegar_imagens()', 'PT403', 'conta comum não pega pedidos');
do $$ declare r jsonb := public.pedir_imagens('Obra', 3, 1000, repeat('a', 32), true); begin perform teste.s('ped', r->>'id'); perform teste.ok(r->>'email' = 'conta@e', 'as imagens vão para o e-mail da conta');
  begin perform public.confirmar_imagens(r->>'id'); raise exception 'FALHOU: confirmou sem a cena'; exception when sqlstate 'PT409' then perform teste.ok(true, 'pedido sem a cena não entra na fila'); end;
  insert into storage.objects (bucket_id, name, metadata) values ('imagens', r->>'arquivo', '{"size":1000}'); perform public.confirmar_imagens(r->>'id'); end $$;
select teste.nega('insert into storage.objects (bucket_id, name) values (''imagens'', ''x/cena'')', '42501', 'não envia arquivo fora do pedido');
select teste.sou('outra@e'); select teste.ok((select count(*) from storage.objects where bucket_id = 'imagens') = 0, 'ninguém mais vê a cena'); select teste.nega('select public.terminar_imagens(teste.g(''ped''), true)', 'PT403', 'nem encerra o pedido');
select teste.sou('pc@e'); do $$ declare r jsonb := public.pegar_imagens(); begin perform teste.ok(r->'pedido'->>'id' = teste.g('ped') and r->'pedido'->>'email' = 'conta@e' and r->'apagar' = '[]', 'o computador pega o pedido'); end $$;
select teste.ok(public.pegar_imagens()->'pedido' = 'null', 'e ninguém pega o mesmo'); select teste.ok(public.terminar_imagens(teste.g('ped'), false, 'x') = 'fila', 'falha volta para a fila');
select teste.ok(public.pegar_imagens()->'pedido'->>'tentativa' = '2', 'e é tentada de novo'); select teste.ok(public.terminar_imagens(teste.g('ped'), true) = 'pronto', 'pedido concluído'); select teste.ok((select (x->>'primeira')::int = 1 and (x->>'total')::int = 3 from jsonb_array_elements(public.fila_imagens()) x where x->>'id' = teste.g('ped')), 'as imagens da conta são contadas e numeradas');
select teste.ok(public.pegar_imagens()->'apagar' = jsonb_build_array(teste.g('ped') || '/cena'), 'a cena pronta é listada para apagar'); do $$ declare n int; begin delete from storage.objects where bucket_id = 'imagens'; get diagnostics n = row_count; perform teste.ok(n = 1, 'e o computador apaga'); end $$;
-- painel do computador
select teste.ok((select x->>'email' = 'conta@e' and x->>'estado' = 'pronto' and (x->>'meu')::boolean and x->>'computador' = 'Escritório' from jsonb_array_elements(public.fila_imagens()) x), 'o painel vê pedido, e-mail e quem calculou');
select teste.sou('conta@e'); select teste.nega('select public.fila_imagens()', 'PT403', 'conta comum não vê a fila'); select teste.nega('select public.cancelar_imagens(teste.g(''ped''))', 'PT403', 'nem cancela'); select teste.nega('select public.refazer_imagens(teste.g(''ped''))', 'PT403', 'nem refaz');
reset role; select teste.ok(merger.liberar_premium('conta@e', p_largura => 3840) like '%até 3840%', 'administrador muda a resolução da conta'); set role authenticated; select teste.sou('conta@e'); select teste.ok((public.minha_conta()->>'imagensLargura')::int = 3840, 'e a conta vê a nova');
do $$ declare r jsonb := public.pedir_imagens('Obra 2', 24, 1000, p_aceite => true); begin perform teste.s('ped2', r->>'id'); insert into storage.objects (bucket_id, name, metadata) values ('imagens', r->>'arquivo', '{"size":1000}'); perform public.confirmar_imagens(r->>'id'); end $$;
select teste.sou('pc@e'); select teste.ok(public.cancelar_imagens(teste.g('ped2')) and not public.cancelar_imagens(teste.g('ped2')), 'o painel cancela o que está na fila'); select teste.ok(not public.refazer_imagens(teste.g('ped')), 'o que ficou pronto não volta para a fila');
select teste.ok(public.refazer_imagens(teste.g('ped2')) and (select x->>'tentativa' = '1' and x->>'largura' = '3840' and x->>'primeira' = '4' from (select public.pegar_imagens()->'pedido' x) y), 'o cancelado pode voltar, com as tentativas zeradas'); select teste.ok(public.refazer_imagens(teste.g('ped2')), 'o que ficou pela metade volta para a fila');
do $$ begin perform public.pegar_imagens(); perform teste.ok(public.cancelar_imagens(teste.g('ped2')) and public.terminar_imagens(teste.g('ped2'), true) is null, 'cancelado no meio não vira concluído'); delete from storage.objects where bucket_id = 'imagens'; end $$;
reset role; update merger.config set valor = '1' where chave = 'imagens_gratis'; update merger.contas set imagens = false; set role authenticated;
select teste.sou('outra@e'); select teste.ok(public.pedir_imagens('Grátis', 24, 1000, p_aceite => true)->>'email' = 'outra@e', 'conta sem liberação pede imagens enquanto for gratuito');
-- o computador informa o e-mail e a resolução
reset role; set role authenticated; select teste.sou('conta@e'); select teste.nega('select public.informar_computador(''a@b.c'', 1920, true)', 'PT403', 'conta comum não informa o computador');
select teste.sou('pc@e'); select teste.nega('select public.informar_computador(''sem arroba'', 1920, true)', 'PT400', 'e-mail inválido é recusado'); select teste.nega('select public.informar_computador(''a@b.c'', 100, true)', 'PT400', 'resolução inválida é recusada'); select public.informar_computador('Imagens@Empresa.com', 1280, true);
select teste.sou('conta@e'); select teste.ok(public.minha_conta() @> '{"imagensServico":"imagens@empresa.com","imagensLargura":3840}', 'quem contratou recebe o contratado'); select teste.sou('outra@e'); select teste.ok(public.minha_conta() @> '{"imagensLargura":1280}', 'quem não contratou recebe na resolução do computador');
select teste.sou('pc@e'); select public.informar_computador('imagens@empresa.com', 1280, false); select teste.sou('conta@e'); select teste.ok(public.minha_conta() @> '{"imagensLargura":1280}', 'sem a garantia, ninguém passa da resolução do computador');
select teste.sou('ana@e'); reset role; update auth.users set email_confirmed_at = now() where email = 'ana@e'; set role authenticated; select teste.nega('select public.pedir_imagens(''t'', 3, 1000)', 'PT400', 'sem concordar não envia');
select teste.sou('v1'); select teste.nega('select public.pedir_imagens(''t'', 3, 1000, null, true)', 'PT403', 'visitante sem conta não pede');
-- vistas repetidas: quem está na mesma visita guiada não faz o computador calcular a mesma imagem duas vezes
reset role; delete from merger.pedidos; delete from storage.objects where bucket_id = 'imagens'; update merger.computadores set largura = null; update merger.contas set imagens_largura = null;
create function teste.vista(x float8, giro float8 default 0, mao boolean default false) returns jsonb language sql as $$ select jsonb_build_object('p', jsonb_build_array(x, 1.6, 0), 'giro', giro, 'olhar', 0, 'campo', 60, 'sol', '[0.3,0.8,0.5]'::jsonb, 'corte', '', 'mao', mao) $$;
create function teste.pede(k text, v jsonb, sem boolean[] default null, link text default repeat('b', 32), grupo text default repeat('c', 64)) returns void language plpgsql as $$ declare r jsonb := public.pedir_imagens(k, jsonb_array_length(v), 1000, link, true, grupo, v, sem); begin perform teste.s(k, r->>'id'); insert into storage.objects (bucket_id, name, metadata) values ('imagens', r->>'arquivo', '{"size":1000}'); perform public.confirmar_imagens(r->>'id'); end $$;
set role authenticated;
select teste.sou('conta@e'); select teste.ok(public.casar_imagens(repeat('b', 32), repeat('c', 64), jsonb_build_array(teste.vista(0))) = '[]', 'com o programa antigo, ninguém aproveita'); select teste.sou('pc@e'); select public.pegar_imagens(true); select teste.sou('conta@e'); select teste.ok(public.casar_imagens(repeat('b', 32), repeat('c', 64), jsonb_build_array(teste.vista(0))) = '[false]', 'a primeira pessoa não tem o que aproveitar');
select teste.nega($$select public.casar_imagens(repeat('b', 32), repeat('c', 64), '[{"p":[1,2],"giro":0}]')$$, 'PT400', 'vista mal formada é recusada'); select teste.nega($$select public.pedir_imagens('t', 1, 10, null, true, repeat('c', 64), jsonb_build_array(teste.vista(0)))$$, 'PT400', 'vistas repetidas só dentro de um link');
select teste.pede('g1', jsonb_build_array(teste.vista(0), teste.vista(20), teste.vista(40, 1, true)));
select teste.sou('outra@e'); select teste.ok(public.casar_imagens(repeat('b', 32), repeat('c', 64), jsonb_build_array(teste.vista(0.8, 0.1), teste.vista(20, 1), teste.vista(40.1, 1, true), teste.vista(41, 1, true), teste.vista(0, 6.2831853))) = '[true,false,true,false,true]', 'a vista quase igual serve; outra direção ou outro enquadramento à mão, não');
select teste.ok(public.casar_imagens(repeat('d', 32), repeat('c', 64), jsonb_build_array(teste.vista(0))) = '[false]' and public.casar_imagens(repeat('b', 32), repeat('e', 64), jsonb_build_array(teste.vista(0))) = '[false]', 'outro link ou outros acabamentos não se misturam');
select teste.nega($$select teste.pede('x', jsonb_build_array(teste.vista(90)), '{true}')$$, 'PT409', 'sem o modelo, só se a imagem existir');
select teste.pede('g2', jsonb_build_array(teste.vista(0.5), teste.vista(40, 1, true)), '{true,true}');
select teste.sou('pc@e'); select teste.ok(public.pegar_imagens(false)->'pedido'->>'id' = teste.g('g1') and public.pegar_imagens(false)->'pedido' = 'null', 'um programa antigo não recebe pedido sem o modelo'); select public.refazer_imagens(teste.g('g1')); reset role; update merger.computadores set aproveita = true; set role authenticated;
select teste.sou('estranho@e'); reset role; update auth.users set email_confirmed_at = now() where email = 'estranho@e'; set role authenticated; select teste.pede('g3', jsonb_build_array(teste.vista(60)));
select teste.sou('pc@e'); select teste.s('p', public.pegar_imagens(true)->'pedido'->>'id'); select teste.ok(teste.g('p') = teste.g('g3'), 'o pedido menor passa um pouco à frente');
do $$ declare r jsonb := public.pegar_imagens(true); begin perform teste.ok(r->'pedido'->>'id' = teste.g('g1') and r->'pedido'->'reuso' = '[]', 'quem depende de outro pedido espera por ele'); perform teste.ok(public.pegar_imagens(true)->'pedido' = 'null', 'enquanto ele é calculado'); perform public.terminar_imagens(teste.g('g1'), true); perform public.terminar_imagens(teste.g('g3'), true); end $$;
select teste.sou('estranho@e'); select teste.pede('g4', jsonb_build_array(teste.vista(100))); select teste.sou('pc@e');
do $$ declare r jsonb := public.pegar_imagens(true); begin perform teste.ok(r->'pedido'->>'id' = teste.g('g2') and r->'pedido'->'reuso' = jsonb_build_array(jsonb_build_object('n', 1, 'de', teste.g('g1'), 'm', 1), jsonb_build_object('n', 2, 'de', teste.g('g1'), 'm', 3)), 'o que já está pronto sai na frente, com o caminho das imagens'); perform public.terminar_imagens(teste.g('g2'), true); end $$;
-- dois enviaram ao mesmo tempo: o segundo aproveita quando o primeiro termina
select teste.sou('conta@e'); select teste.pede('h1', jsonb_build_array(teste.vista(200))); reset role; update merger.vistas set de_pedido = null, de_n = null where pedido = teste.g('h1'); set role authenticated;
select teste.sou('outra@e'); select teste.pede('h2', jsonb_build_array(teste.vista(200), teste.vista(300))); reset role; update merger.vistas set de_pedido = null, de_n = null where pedido = teste.g('h2'); set role authenticated;
select teste.sou('pc@e'); do $$ declare r jsonb; begin loop r := public.pegar_imagens(true); exit when r->'pedido'->>'id' = teste.g('h2'); perform public.terminar_imagens(r->'pedido'->>'id', true); end loop; perform teste.ok(r->'pedido'->'reuso' = jsonb_build_array(jsonb_build_object('n', 1, 'de', teste.g('h1'), 'm', 1)), 'pedidos enviados juntos também aproveitam'); perform teste.ok((select (x->>'repetidas')::int = 1 from jsonb_array_elements(public.fila_imagens()) x where x->>'id' = teste.g('h2')), 'o painel mostra quantas foram aproveitadas'); perform public.terminar_imagens(teste.g('h2'), true); end $$;
-- o pedido de origem foi cancelado: a cena dele fica guardada para quem depende dela
select teste.sou('conta@e'); select teste.pede('i1', jsonb_build_array(teste.vista(500))); select teste.sou('outra@e'); select teste.pede('i2', jsonb_build_array(teste.vista(500)), '{true}');
select teste.sou('pc@e'); select public.cancelar_imagens(teste.g('i1')); do $$ declare r jsonb := public.pegar_imagens(true); begin perform teste.ok(r->'pedido'->>'id' = teste.g('i2') and r->'pedido'->'reuso'->0->>'de' = teste.g('i1') and not r->'apagar' ? (teste.g('i1') || '/cena'), 'com a origem cancelada, a cena dela não é apagada'); perform public.terminar_imagens(teste.g('i2'), true); perform teste.ok(public.pegar_imagens(true)->'apagar' ? (teste.g('i1') || '/cena'), 'e é apagada depois'); end $$;
select teste.sou('estranho@e'); select teste.nega('select * from merger.vistas', '42501', 'a tabela das vistas é fechada');
-- visita guiada: as imagens do apresentador vão para quem assiste com a conta; a cota é só dele
reset role; insert into merger.salas (id, link, pin, dono, expira, partes) select 'sala1', codigo, 'x', 'x', now() + interval '1 hour', '{}' from merger.links limit 1; insert into merger.membros select 'sala1', left(encode(merger.resumo(k), 'hex'), 12), gen_random_uuid(), k, k = 'host' from unnest(array['host', 'g1', 'g2']) k; set role authenticated;
select teste.sou('conta@e'); select teste.ok(public.assistir_apresentacao('sala1', 'host') and public.plateia_imagens('sala1') = 0, 'o apresentador entra com a conta dele'); select teste.sou('outra@e'); select teste.ok(public.assistir_apresentacao('sala1', 'g1') and public.plateia_imagens('sala1') = 0, 'quem assiste entra, sem saber quantos são'); select teste.sou('estranho@e'); select teste.ok(not public.assistir_apresentacao('sala1', 'chute'), 'quem não está na apresentação não entra na lista');
select teste.sou('conta@e'); select teste.ok(public.plateia_imagens('sala1') = 1, 'o apresentador vê quantos recebem'); reset role; delete from merger.salas where id = 'sala1'; set role authenticated; select teste.sou('conta@e');
do $$ declare r jsonb := public.pedir_imagens('Guiada', 2, 1000, null, true, p_sala => 'sala1'); begin perform teste.s('guia', r->>'id'); insert into storage.objects (bucket_id, name, metadata) values ('imagens', r->>'arquivo', '{"size":1000}'); perform public.confirmar_imagens(r->>'id'); end $$;
select teste.sou('outra@e'); do $$ declare r jsonb := public.pedir_imagens('Minha foto', 1, 1000, null, true, p_sala => 'sala1'); begin perform teste.s('foto', r->>'id'); insert into storage.objects (bucket_id, name, metadata) values ('imagens', r->>'arquivo', '{"size":1000}'); perform public.confirmar_imagens(r->>'id'); perform teste.ok(true, 'receber as do apresentador não ocupa a vez de quem assiste'); end $$;
select teste.sou('pc@e'); do $$ declare a jsonb := public.pegar_imagens(true)->'pedido'; b jsonb := public.pegar_imagens(true)->'pedido'; g jsonb := case when a->>'id' = teste.g('guia') then a else b end; f jsonb := case when a->>'id' = teste.g('guia') then b else a end; n int; begin
  perform teste.ok(g->>'email' = 'conta@e' and g->'tambem' = '["outra@e"]', 'as do apresentador vão também para quem assistiu, mesmo depois de encerrar'); perform teste.ok(f->>'email' = 'outra@e' and f->'tambem' = '[]', 'a foto de quem assiste vai só para ele'); perform public.terminar_imagens(g->>'id', true); end $$;
select teste.sou('estranho@e'); select teste.nega('select * from merger.plateia', '42501', 'a lista de quem assiste é fechada');
-- limite de envios à vista (base_13)
reset role; delete from merger.pedidos; insert into merger.pedidos (id, uid, email, titulo, vistas, tamanho, largura, estado, criado) select 'q' || k, u.id, u.email, 't', 1, 10, 1920, 'pronto', now() - k * interval '3 days' + interval '1 hour' from auth.users u, generate_series(1, 9) k where u.email = 'conta@e';
insert into merger.pedidos (id, uid, email, titulo, vistas, tamanho, largura, estado, criado) select x.i, u.id, u.email, 't', 1, 10, 1920, x.e, now() - x.d * interval '1 day' from auth.users u, (values ('qf', 'falhou', 1), ('qv', 'pronto', 31)) x (i, e, d) where u.email = 'conta@e';
update merger.contas set imagens_desde = now() - interval '27 days' where email = 'conta@e';
set role authenticated; select teste.sou('conta@e'); do $$ declare e jsonb := public.minha_conta()->'imagensEnvios'; begin perform teste.ok((e->>'usados')::int = 9 and (e->>'limite')::int = 10 and (e->>'andamento')::int = 0 and abs((e->>'volta')::float8 - extract(epoch from now() + interval '3 days')) < 5, 'a conta vê 9 de 10 envios e a data em que o limite volta; falhas e antigos não contam'); end $$;
do $$ declare r jsonb := public.pedir_imagens('Décimo', 1, 1000, null, true); begin perform teste.ok((public.minha_conta()->'imagensEnvios'->>'usados')::int = 9, 'pedido que ainda não chegou não conta'); insert into storage.objects (bucket_id, name, metadata) values ('imagens', r->>'arquivo', '{"size":1000}'); perform public.confirmar_imagens(r->>'id'); end $$;
do $$ declare e jsonb := public.minha_conta()->'imagensEnvios'; begin perform teste.ok((e->>'usados')::int = 10 and (e->>'andamento')::int = 1 and abs((e->>'volta')::float8 - extract(epoch from now() + interval '3 days')) < 5, 'no limite, a data continua a mesma'); end $$;
select teste.nega('select public.pedir_imagens(''t'', 1, 1000, null, true)', 'PT409', 'o décimo primeiro em 30 dias é recusado');
reset role; update merger.contas set imagens_desde = now() - interval '30 days 1 minute' where email = 'conta@e'; set role authenticated; select teste.sou('conta@e');
do $$ declare e jsonb := public.minha_conta()->'imagensEnvios'; r jsonb; begin perform teste.ok((e->>'usados')::int = 0 and e->>'volta' is null, 'no fim dos 30 dias o limite volta inteiro'); r := public.pedir_imagens('Novo período', 1, 1000, null, true); insert into storage.objects (bucket_id, name, metadata) values ('imagens', r->>'arquivo', '{"size":1000}'); perform public.confirmar_imagens(r->>'id');
  e := public.minha_conta()->'imagensEnvios'; perform teste.ok((e->>'usados')::int = 1 and abs((e->>'volta')::float8 - extract(epoch from now() + interval '30 days')) < 5, 'e outro período começa no envio seguinte'); end $$;
-- vários pedidos da mesma conta
reset role; delete from merger.pedidos; delete from storage.objects where bucket_id = 'imagens'; update merger.contas set imagens_prontas = 5 where email = 'conta@e'; insert into auth.users (email, is_anonymous) values ('pc2@e', false); do $$ begin perform merger.autorizar_computador('pc2@e', 'PC 2'); end $$; set role authenticated; select teste.sou('conta@e');
do $$ declare r jsonb; k int; begin for k in 1..3 loop r := public.pedir_imagens('Obra ' || k, 2, 1000, null, true); insert into storage.objects (bucket_id, name, metadata) values ('imagens', r->>'arquivo', '{"size":1000}'); perform public.confirmar_imagens(r->>'id'), teste.s('ob' || k, r->>'id'); end loop;
  perform teste.ok((public.minha_conta()->'imagensEnvios'->>'andamento')::int = 3, 'novo pedido sem esperar o anterior'); end $$;
select teste.sou('outra@e'); do $$ declare r jsonb := public.pedir_imagens('Outra', 2, 1000, null, true); begin insert into storage.objects (bucket_id, name, metadata) values ('imagens', r->>'arquivo', '{"size":1000}'); perform public.confirmar_imagens(r->>'id'), teste.s('ob4', r->>'id'); end $$;
reset role; update merger.pedidos set criado = now() - (4 - substr(titulo, 6)::int) * interval '1 minute' - interval '5 minutes' where titulo like 'Obra%'; set role authenticated;
do $$ declare a jsonb; b jsonb; c jsonb; begin perform teste.sou('pc@e'); a := public.pegar_imagens(true)->'pedido'; perform teste.sou('pc2@e'); b := public.pegar_imagens(true)->'pedido';
  perform teste.ok(a->>'id' = teste.g('ob1') and b->>'id' = teste.g('ob4'), 'quem fez vários pedidos não segura a vez dos outros'); perform public.terminar_imagens(b->>'id', true); c := public.pegar_imagens(true)->'pedido';
  perform teste.ok(c->>'id' = teste.g('ob2') and (a->>'primeira')::int = 6 and (c->>'primeira')::int = 8, 'dois computadores na mesma conta: a numeração não se repete');
  perform public.terminar_imagens(c->>'id', true); perform teste.sou('pc@e'); perform public.terminar_imagens(a->>'id', false, 'x'); a := public.pegar_imagens(true)->'pedido'; perform teste.ok(a->>'id' = teste.g('ob1') and (a->>'primeira')::int = 10, 'nem quando um deles é refeito'); perform public.terminar_imagens(a->>'id', true);
  a := public.pegar_imagens(true)->'pedido'; perform teste.ok((a->>'primeira')::int = 12, 'e segue do último número'); perform public.terminar_imagens(a->>'id', true); end $$;
-- cada Central vê as outras (base_14)
select teste.sou('conta@e'); select teste.nega('select public.informar_andamento(''{}'')', 'PT403', 'conta comum não informa andamento');
select teste.sou('pc@e'); select teste.nega('select public.informar_andamento(''[1]'')', 'PT400', 'andamento inválido é recusado');
select teste.ok(public.informar_andamento('{"maquina":"A","etapa":"calculando","imagem":3}')->'antes' = 'null', 'a primeira vez não acusa conta repetida'); select teste.ok(public.informar_andamento('{"maquina":"B"}')->>'antes' = 'A', 'duas máquinas com a mesma conta são percebidas'); select public.informar_andamento('{"maquina":"A","etapa":"calculando","imagem":3}');
select teste.sou('pc2@e'); do $$ declare r jsonb := public.informar_andamento('{"maquina":"C","etapa":"livre"}')->'computadores'; a jsonb; b jsonb; begin select x into a from jsonb_array_elements(r) x where not (x->>'eu')::boolean; select x into b from jsonb_array_elements(r) x where (x->>'eu')::boolean;
  perform teste.ok(jsonb_array_length(r) = 2 and a->'andamento'->>'imagem' = '3' and (a->>'informou')::int < 5 and b->'andamento'->>'etapa' = 'livre', 'uma Central vê o que a outra está fazendo');
  perform teste.ok((a->>'hoje')::int + (b->>'hoje')::int = (select coalesce(sum(vistas), 0) from (select (x->>'vistas')::int - (x->>'repetidas')::int as vistas from jsonb_array_elements(public.fila_imagens()) x where x->>'estado' = 'pronto') y), 'e quantas imagens cada uma já calculou, sem contar as aproveitadas');
  perform teste.ok(jsonb_array_length(a->'pedidos') + jsonb_array_length(b->'pedidos') = (select count(*) from jsonb_array_elements(public.fila_imagens()) x where x->>'estado' = 'fazendo'), 'os pedidos em andamento aparecem no computador que os pegou'); end $$;
-- o que falha três vezes em um computador passa para outro (base_15)
reset role; delete from merger.pedidos; delete from storage.objects where bucket_id = 'imagens'; set role authenticated; select teste.sou('conta@e');
do $$ declare r jsonb; k text; begin foreach k in array array['tm', 'so'] loop r := public.pedir_imagens('Teimoso ' || k, 1, 1000, null, true); insert into storage.objects (bucket_id, name, metadata) values ('imagens', r->>'arquivo', '{"size":1000}'); perform public.confirmar_imagens(r->>'id'), teste.s(k, r->>'id'); end loop; end $$;
reset role; update merger.pedidos set criado = now() - interval '1 hour' where id = teste.g('tm'); set role authenticated;
do $$ declare k int; e text; r jsonb; begin perform teste.sou('pc2@e'); perform public.informar_andamento('{"maquina":"C"}'); perform teste.sou('pc@e');
  for k in 1..3 loop perform teste.ok(public.pegar_imagens(true)->'pedido'->>'id' = teste.g('tm'), 'o primeiro computador tenta ' || k); e := public.terminar_imagens(teste.g('tm'), false, 'quebrou'); end loop;
  perform teste.ok(e = 'fila', 'na terceira falha, com outro computador ligado, o pedido volta para a fila');
  perform teste.ok(public.pegar_imagens(true)->'pedido'->>'id' = teste.g('so'), 'e quem desistiu dele não o pega de novo'); perform public.terminar_imagens(teste.g('so'), false, 'quebrou');
  perform teste.sou('pc2@e'); r := public.pegar_imagens(true)->'pedido'; perform teste.ok(r->>'id' = teste.g('tm') and r->>'tentativa' = '1', 'o outro computador o pega, com as tentativas zeradas');
  e := public.terminar_imagens(teste.g('tm'), false, 'quebrou'); for k in 2..3 loop perform public.pegar_imagens(true); e := public.terminar_imagens(teste.g('tm'), false, 'quebrou'); end loop;
  perform teste.ok(e = 'falhou', 'quando todos os computadores desistiram, falha de vez');
  perform teste.ok(public.refazer_imagens(teste.g('tm')) and public.pegar_imagens(true)->'pedido'->>'id' = teste.g('tm'), 'tentar de novo no painel vale para todos de novo'); perform public.terminar_imagens(teste.g('tm'), true);
  perform teste.sou('pc@e'); for k in 2..3 loop perform public.pegar_imagens(true); e := public.terminar_imagens(teste.g('so'), false, 'quebrou'); end loop; perform teste.ok(e = 'fila', 'outro pedido também passa adiante'); end $$;
reset role; update merger.computadores set visto = now() - interval '1 hour' where nome = 'PC 2'; set role authenticated; select teste.sou('pc@e');
select teste.ok(public.pegar_imagens(true)->'pedido' = 'null' and (select x->>'estado' from jsonb_array_elements(public.fila_imagens()) x where x->>'id' = teste.g('so')) = 'falhou', 'se o outro computador desliga antes de pegar, o pedido falha');
-- um computador livre ajuda no pedido de outro (base_16)
reset role; delete from merger.pedidos; delete from storage.objects where bucket_id = 'imagens'; update merger.computadores set visto = now(); set role authenticated; select teste.sou('conta@e');
do $$ declare r jsonb := public.pedir_imagens('Ajuda', 4, 1000, null, true); begin insert into storage.objects (bucket_id, name, metadata) values ('imagens', r->>'arquivo', '{"size":1000}'); perform public.confirmar_imagens(r->>'id'), teste.s('aj', r->>'id'); end $$;
select teste.nega('select public.ajudar_imagens()', 'PT403', 'conta comum não ajuda'); select teste.nega('select public.reservar_vista(''x'', 1)', 'PT403', 'nem reserva imagem');
do $$ declare id text := teste.g('aj'); r jsonb; begin perform teste.sou('pc@e'); perform teste.ok(public.pegar_imagens(true)->'pedido'->>'id' = id, 'o primeiro computador pega o pedido');
  perform teste.sou('pc2@e'); perform teste.ok(public.ajudar_imagens()->'pedido' = 'null', 'sem a Central nova no dono, ninguém ajuda');
  perform teste.sou('pc@e'); perform public.informar_andamento(jsonb_build_object('maquina', 'A', 'ajuda', true, 'pedido', id)); perform teste.ok(public.reservar_vista(id, 1), 'o dono reserva a imagem que vai calcular');
  perform teste.ok(public.ajudar_imagens()->'pedido' = 'null', 'o dono não ajuda a si mesmo');
  perform teste.sou('pc2@e'); r := public.ajudar_imagens(); perform teste.ok(r->'pedido'->>'id' = id and r->>'n' = '4' and r->'pedido'->>'dono' = 'Escritório', 'o computador livre pega a última imagem do pedido do outro');
  perform teste.ok(public.ajudar_imagens(id, 3)->>'n' = '3', 'e segue do fim para o começo'); perform teste.ok(public.ajudar_imagens(id, 2)->'pedido' = 'null' and public.ajudar_imagens()->'pedido' = 'null', 'mas deixa a próxima do dono');
  perform teste.sou('pc@e'); perform teste.ok(not public.reservar_vista(id, 4) and public.reservar_vista(id, 2), 'o dono não calcula as de quem ajuda');
  perform teste.sou('pc2@e'); perform teste.ok(public.terminar_vista(id, 4, true, 1234) and public.terminar_vista(id, 3, false) and not public.terminar_vista(id, 2, true, 1), 'quem ajuda avisa o que ficou pronto e o que devolveu, só das suas');
  perform teste.ok(not public.liberar_vista(id, 4) and public.partes_imagens(id) = '[]', 'só o dono vê e assume as partes');
  perform teste.sou('pc@e'); r := public.partes_imagens(id); perform teste.ok(jsonb_array_length(r) = 3 and r->2->>'n' = '4' and r->2->>'estado' = 'pronta' and r->2->>'tamanho' = '1234' and r->2->>'computador' = 'PC 2' and not (r->2->>'eu')::boolean, 'o dono vê a imagem pronta de quem ajudou');
  perform teste.ok(public.reservar_vista(id, 3), 'a imagem devolvida volta para o dono'); perform teste.ok(public.liberar_vista(id, 4) and (public.partes_imagens(id)->3->>'eu')::boolean, 'e ele assume a de quem parou');
  perform teste.ok(public.terminar_imagens(id, true) = 'pronto' and public.partes_imagens(id) = '[]', 'pedido pronto: as reservas acabam'); end $$;
-- pausar outro computador (base_17)
select teste.sou('conta@e'); select teste.nega('select public.comandar_computador(gen_random_uuid(), ''pausar'')', 'PT403', 'conta comum não pausa computador');
select teste.sou('pc@e'); select teste.nega('select public.comandar_computador(gen_random_uuid(), ''sumir'')', 'PT400', 'comando desconhecido é recusado');
do $$ declare r jsonb; b uuid; begin perform teste.sou('pc@e'); r := public.informar_andamento('{"maquina":"A"}'); select (x->>'id')::uuid into b from jsonb_array_elements(r->'computadores') x where x->>'nome' = 'PC 2';
  perform teste.ok(public.comandar_computador(b, 'pausar'), 'um computador pede para o outro pausar');
  perform teste.ok((select x->>'comando' from jsonb_array_elements(public.informar_andamento('{"maquina":"A"}')->'computadores') x where x->>'nome' = 'PC 2') = 'pausar' and public.informar_andamento('{"maquina":"A"}')->'comando' = 'null', 'o pedido aparece no quadro, mas não é para quem pediu');
  perform teste.sou('pc2@e'); r := public.informar_andamento('{"maquina":"C"}'); perform teste.ok(r->'comando'->>'acao' = 'pausar' and r->'comando'->>'de' = 'Escritório', 'o outro recebe o pedido e sabe de quem veio');
  perform teste.ok(public.informar_andamento('{"maquina":"C"}')->'comando' = 'null', 'e só uma vez'); end $$;
-- recursos Premium pela Central (base_18)
select teste.sou('conta@e'); select teste.nega('select public.premium_contas()', 'PT403', 'conta comum não vê os recursos Premium');
select teste.nega('select public.premium_alterar(''conta@e'', ''{"sem_marca": true}'')', 'PT403', 'nem muda os seus');
select teste.sou('pc@e'); select teste.nega('select public.premium_alterar(''conta@e'', ''{"dono": true}'')', 'PT400', 'campo desconhecido é recusado');
select teste.nega('select public.premium_alterar(''conta@e'', ''{"imagens_largura": 9000}'')', 'PT400', 'largura fora da faixa é recusada');
select teste.nega('select public.premium_alterar(''ninguem@e'', ''{"unreal": true}'')', 'PT404', 'e-mail sem conta é recusado');
do $$ declare r jsonb; begin perform teste.sou('pc@e');
  r := public.premium_alterar('CONTA@e', '{"sem_marca": true, "imagens_largura": 2560, "limite_links": 5}');
  perform teste.ok((r->>'sem_marca')::boolean and r->>'imagens_largura' = '2560' and r->>'limite_links' = '5' and r->'mudou'->>'computador' = 'Escritório', 'o computador muda vários recursos de uma vez e fica anotado');
  r := public.premium_alterar('conta@e', '{"imagens_largura": null}'); perform teste.ok(r->'imagens_largura' = 'null' and (r->>'sem_marca')::boolean and r->>'limite_links' = '5', 'vazio volta ao padrão e o resto não muda');
  r := public.premium_contas('CONTA@'); perform teste.ok(jsonb_array_length(r->'contas') = 1 and r->'contas'->0->>'email' = 'conta@e' and r->'padrao' ? 'largura', 'a busca acha a conta pelo e-mail');
  perform teste.ok(jsonb_array_length(public.premium_contas('%')->'contas') = 0 and jsonb_array_length(public.premium_historico('conta@e')) = 2, 'curinga na busca é texto; o histórico guarda as mudanças');
  perform teste.ok(public.recursos_do_pedido('não existe')->>'sem_marca' = 'false', 'pedido desconhecido sai com marca');
  r := public.premium_alterar('conta@e', '{"limite_envios": 3, "renovar_dias": 7}'); perform teste.ok(r->>'limite_envios' = '3' and r->>'renovar_dias' = '7' and r ? 'ocupado_mb' and r ? 'envios_usados', 'envios e período de cada conta; espaço em uso aparece');
  perform teste.nega('select public.premium_alterar(''conta@e'', ''{"renovar_dias": 0}'')', 'PT400', 'período de 0 dias é recusado');
  reset role; perform teste.ok(merger.dias_de((select id from auth.users where email = 'conta@e')) = 7 and merger.envios_limite((select id from auth.users where email = 'conta@e')) = 3, 'o pedido de imagens usa o período e o limite da conta'); perform teste.sou('pc@e');
  r := public.premium_alterar('conta@e', '{"renovar_agora": true, "limite_envios": null, "renovar_dias": null}'); perform teste.ok(r->'limite_envios' = 'null' and r->>'envios_usados' = '0', 'renovar agora zera os envios do período');
  r := public.premium_padrao('{"limite_envios": 12, "renovar_dias": 15, "sem_marca": true}'); perform teste.ok(r->>'envios' = '12' and r->>'dias' = '15' and (r->>'sem_marca')::boolean and r->'mudou'->>'computador' = 'Escritório', 'os valores padrão mudam pela primeira linha');
  perform teste.nega('select public.premium_padrao(''{"renovar_dias": 0}'')', 'PT400', 'padrão fora da faixa é recusado');
  reset role; insert into auth.users (id, email) values (gen_random_uuid(), 'nova@e'); perform teste.ok((select sem_marca from merger.contas where email = 'nova@e'), 'conta nova já nasce com o padrão');
  delete from auth.users where email = 'nova@e'; perform teste.sou('pc@e'); perform public.premium_padrao('{"limite_envios": 10, "renovar_dias": 30, "sem_marca": false}');
  r := public.premium_alterar('conta@e', '{"imagens_largura": 5120}'); perform teste.ok(r->>'imagens_largura' = '5120', 'SUPERWIDE é aceito');
  perform teste.nega('select public.premium_alterar(''conta@e'', ''{"imagens_largura": 4000}'')', 'PT400', 'acima de 3840 só o SUPERWIDE');
  reset role; perform teste.ok(merger.largura_da_conta((select id from auth.users where email = 'conta@e')) = 5120, 'o computador não reduz o SUPERWIDE'); perform teste.sou('pc@e');
  perform public.premium_alterar('conta@e', '{"imagens_largura": null}');
  perform public.premium_alterar('conta@e', '{"sem_marca": false, "limite_links": 1}'); end $$;
-- resolução de cada imagem (base_19)
reset role; select teste.ok(merger.resolucao_permitida(1920, 1138) and merger.resolucao_permitida(1920, 1920) and not merger.resolucao_permitida(1920, 2560) and not merger.resolucao_permitida(3840, 5120)
  and merger.resolucao_permitida(5120, 5120) and merger.resolucao_permitida(5120, 2560) and not merger.resolucao_permitida(5120, 3840), 'resoluções que cabem na da conta');
set role authenticated; select teste.sou('outra@e');
do $$ declare l int := public.minha_conta()->>'imagensLargura'; r jsonb; begin
  r := public.pedir_imagens('Cada uma', 2, 1000, p_aceite => true, p_larguras => array[1138, l]);
  reset role; perform teste.ok((select larguras from merger.pedidos where id = r->>'id') = array[1138, l], 'cada imagem com a sua resolução'); set role authenticated; perform teste.sou('outra@e');
  perform teste.nega(format('select public.pedir_imagens(''t'', 1, 1000, p_aceite => true, p_larguras => array[%s])', l + 640), 'PT403', 'acima da resolução da conta é recusado');
  perform teste.nega('select public.pedir_imagens(''t'', 2, 1000, p_aceite => true, p_larguras => array[1138])', 'PT400', 'uma resolução para cada imagem');
  perform teste.sou('pc@e'); perform teste.ok(public.recursos_do_pedido(r->>'id')->'larguras' = to_jsonb(array[1138, l]), 'a Central recebe as resoluções'); end $$;
-- painel no celular (base_20)
select teste.sou('outra@e'); select teste.nega('select public.central_celular()', 'PT403', 'só a equipe vê o painel do celular');
select teste.sou('ana@e'); select teste.ok((select r ? 'computadores' and r ? 'fila' and r ? 'recentes' and jsonb_array_length(r->'computadores') >= 1 from (select public.central_celular() r) x), 'a equipe vê computadores, fila e pedidos');
-- validade do link (base_21)
select teste.sou('pc@e');
do $$ declare r jsonb; begin
  r := public.premium_alterar('outra@e', '{"dias_link": 7}'); perform teste.ok(r->>'dias_link' = '7', 'validade do link por conta');
  perform teste.nega('select public.premium_alterar(''outra@e'', ''{"dias_link": 0}'')', 'PT400', 'validade fora da faixa é recusada');
  perform teste.ok((public.premium_padrao('{"dias_link": 45}'))->>'dias_link' = '45', 'validade padrão muda na linha Padrão');
  perform teste.nega('select public.premium_padrao(''{"dias_link": 4000}'')', 'PT400', 'validade padrão fora da faixa é recusada'); end $$;
select teste.sou('outra@e'); select teste.ok((public.minha_conta()->>'diasLink')::int = 7, 'a conta vê a sua validade');
do $$ declare r jsonb; begin
  reset role; update merger.contas set limite_links = limite_links + 1, limite_mb = null where email = 'outra@e'; set role authenticated; perform teste.sou('outra@e');
  r := public.criar_link('Validade', teste.lista('v.ifc', 'v.frag'), teste.cena('v'));
  perform teste.ok((r->>'expira')::timestamptz between now() + interval '7 days' - interval '1 minute' and now() + interval '7 days' + interval '1 minute', 'link novo vale os dias da conta'); end $$;
select teste.nega('select public.links_compartilhados()', 'PT403', 'só a equipe vê a lista de links');
select teste.sou('pc@e'); select teste.ok(exists (select 1 from jsonb_array_elements(public.premium_contas()->'links') x where x->>'titulo' = 'Validade' and x->>'email' = 'outra@e'), 'a Central vê os links e de quem são');
select teste.sou('ana@e'); select teste.ok(exists (select 1 from jsonb_array_elements(public.links_compartilhados()) x where x->>'titulo' = 'Validade' and (x->>'expira')::timestamptz > now() + interval '6 days'), 'a equipe vê os links com a validade');
-- pedido repetido e cancelamento (base_24)
reset role; create function teste.manda(k text, marca text, larg int[] default null) returns void language plpgsql as $$ declare r jsonb := public.pedir_imagens('Rep', 2, 1000, p_aceite => true, p_larguras => larg); begin perform teste.s(k, r->>'id');
  insert into storage.objects (bucket_id, name, metadata) values ('imagens', r->>'arquivo', jsonb_build_object('size', 1000, 'eTag', marca)); perform public.confirmar_imagens(r->>'id'); end $$;
grant execute on function teste.manda(text, text, int[]) to authenticated;
reset role; delete from merger.pedidos; delete from storage.objects where bucket_id = 'imagens'; set role authenticated;
select teste.sou('ana@e'); select teste.manda('r1', '"aa"'); select teste.manda('r2', '"aa"'); select teste.manda('r3', '"bb"'); select teste.manda('r4', '"aa"', array[1138, 1138]);
reset role; select teste.ok(exists (select 1 from merger.pedidos where id = teste.g('r1') and estado = 'fila') and not exists (select 1 from merger.pedidos where id = teste.g('r2')), 'o mesmo pedido enviado de novo não entra na fila');
select teste.ok((select count(*) from merger.pedidos where id in (teste.g('r3'), teste.g('r4')) and estado = 'fila') = 2, 'outra cena ou outra resolução é outro pedido');
update merger.pedidos set estado = 'pronto', fim = now() where id = teste.g('r1'); set role authenticated; select teste.sou('ana@e'); select teste.manda('r5', '"aa"');
reset role; select teste.ok(exists (select 1 from merger.pedidos where id = teste.g('r5') and estado = 'fila'), 'depois de pronto, pode pedir de novo');
update merger.pedidos set estado = 'fazendo', inicio = now(), computador = (select id from auth.users where email = 'pc@e') where id = teste.g('r5'); set role authenticated; select teste.sou('pc@e');
select teste.ok(public.partes_imagens(teste.g('r5')) = '[]', 'pedido em cálculo: ninguém ajudando ainda');
reset role; update merger.pedidos set estado = 'falhou', erro = 'Cancelado: repetido' where id = teste.g('r5'); update merger.computadores set andamento = jsonb_build_object('pedido', teste.g('r5')), andamento_em = now() where uid = (select id from auth.users where email = 'pc@e'); set role authenticated; select teste.sou('pc@e');
select teste.nega(format('select public.partes_imagens(%L)', teste.g('r5')), 'PT409', 'pedido cancelado avisa o computador');
select teste.ok(not public.refazer_imagens(teste.g('r5')), 'quem ainda o calculava não o devolve à fila');
reset role; update merger.computadores set andamento = '{}' where uid = (select id from auth.users where email = 'pc@e'); set role authenticated; select teste.sou('pc@e');
select teste.ok(public.refazer_imagens(teste.g('r5')), 'Tentar de novo, no painel, continua valendo');
-- "Tentar de novo" na dashboard (base_29)
reset role; update merger.pedidos set estado = 'falhou', erro = 'o Blender não terminou', fim = now(), tentativas = 3 where id = teste.g('r5'); delete from storage.objects where bucket_id = 'imagens' and name = teste.g('r5') || '/cena';
set role authenticated; select teste.sou('outra@e'); select teste.nega(format('select public.tentar_imagens(%L)', teste.g('r5')), 'PT403', 'só a equipe tenta de novo');
select teste.sou('ana@e'); select teste.nega(format('select public.tentar_imagens(%L)', teste.g('r5')), 'PT409', 'sem o modelo na nuvem não dá para tentar de novo'); select teste.nega('select public.tentar_imagens(''nada'')', 'PT404', 'pedido que não existe');
select teste.ok((select not (x->>'refaz')::boolean from jsonb_array_elements(public.central_celular()->'recentes') x where x->>'id' = teste.g('r5')), 'e a dashboard não mostra o botão');
reset role; insert into storage.objects (bucket_id, name, metadata) values ('imagens', teste.g('r5') || '/cena', '{"size":10}'); set role authenticated; select teste.sou('pc@e');
do $$ declare l jsonb := public.pegar_imagens(true)->'apagar'; begin perform teste.ok(not coalesce(l, '[]') ? (teste.g('r5') || '/cena'), 'a cena de quem falhou fica na nuvem'); end $$;
select teste.sou('ana@e'); select teste.ok((select (x->>'refaz')::boolean from jsonb_array_elements(public.central_celular()->'recentes') x where x->>'id' = teste.g('r5')), 'a dashboard mostra o botão');
select teste.ok(public.tentar_imagens(teste.g('r5')) and not public.tentar_imagens(teste.g('r5')), 'a equipe devolve à fila, uma vez só');
reset role; select teste.ok((select estado = 'fila' and tentativas = 0 and erro is null from merger.pedidos where id = teste.g('r5')), 'volta sem o erro e com as tentativas zeradas');
update merger.pedidos set estado = 'falhou', erro = 'Cancelado no painel', fim = now() where id = teste.g('r5'); set role authenticated; select teste.sou('ana@e'); select teste.nega(format('select public.tentar_imagens(%L)', teste.g('r5')), 'PT409', 'o cancelado não volta pela dashboard');
select teste.sou('pc@e'); do $$ declare l jsonb := public.pegar_imagens(true)->'apagar'; begin perform teste.ok(l ? (teste.g('r5') || '/cena'), 'a cena do cancelado sai da nuvem'); end $$;
-- a marca do micro-ônibus (base_25)
select teste.sou('v1'); select teste.nega('select public.meu_onibus()', 'PT403', 'visitante sem conta não guarda logotipo');
select teste.sou('outra@e'); select teste.ok(public.meu_onibus() = '{"salvo": null, "restam": 10}', 'conta sem logotipo, com os desenhos do mês');
do $$ declare p text := public.preparar_onibus()->>'pasta'; r jsonb; begin perform teste.s('onibus', p);
  perform teste.nega(format('select public.guardar_onibus(%L, %L, array[''#aabbcc''], true)', p || '/a-l.png', p || '/a-p.jpg'), 'PT409', 'sem as imagens, não guarda');
  insert into storage.objects (bucket_id, name) values ('onibus', p || '/a-l.png'), ('onibus', p || '/a-p.jpg');
  perform teste.nega(format('select public.guardar_onibus(%L, %L, array[''red''], true)', p || '/a-l.png', p || '/a-p.jpg'), 'PT400', 'cor inválida');
  r := public.guardar_onibus(p || '/a-l.png', p || '/a-p.jpg', array['#aabbcc'], true); perform teste.ok(r->'salvo'->>'pintura' = p || '/a-p.jpg' and public.meu_onibus() = r, 'o logotipo fica guardado para as próximas visitas');
  begin insert into storage.objects (bucket_id, name) values ('onibus', p || '/../x.svg'); raise exception 'FALHOU: aceitou outro tipo de arquivo'; exception when insufficient_privilege then perform teste.ok(true, 'só PNG e JPG na pasta da conta'); end;
  begin for k in 1..20 loop insert into storage.objects (bucket_id, name) values ('onibus', p || '/b' || k || '.jpg'); end loop; raise exception 'FALHOU: pasta sem limite'; exception when insufficient_privilege then perform teste.ok(true, 'a pasta da conta tem limite de arquivos'); end; end $$;
do $$ begin for k in 1..10 loop perform public.vez_do_onibus(); end loop; end $$;
select teste.nega('select public.vez_do_onibus()', 'PT429', 'limite de desenhos com IA por conta'); select teste.ok((public.meu_onibus()->>'restam')::int = 0, 'e o aplicativo sabe que acabou');
select teste.sou('ana@e'); select teste.ok(public.meu_onibus() = '{"salvo": null, "restam": null}', 'cada conta tem a sua; a equipe não tem limite por conta');
do $$ begin perform public.preparar_onibus(); begin insert into storage.objects (bucket_id, name) values ('onibus', teste.g('onibus') || '/x.jpg'); raise exception 'FALHOU: enviou para a pasta de outra conta'; exception when insufficient_privilege then perform teste.ok(true, 'ninguém envia para a pasta de outra conta'); end; end $$;
select teste.nega(format('select public.guardar_onibus(%L, %L, null, false)', teste.g('onibus') || '/a-l.png', teste.g('onibus') || '/a-p.jpg'), 'PT400', 'nem usa as imagens dela');
select teste.ok((select count(*) from storage.objects where bucket_id = 'onibus') = 0, 'nem lista os arquivos dela');
reset role; insert into merger.uso_onibus select id from auth.users, generate_series(1, 60) where email = 'outra@e'; set role authenticated; select teste.sou('ana@e'); select teste.nega('select public.vez_do_onibus()', 'PT429', 'limite do dia vale para todos'); select teste.nega('select * from merger.onibus', '42501', 'a tabela é fechada');
select teste.sou('outra@e'); select teste.ok(jsonb_array_length(public.apagar_onibus()) = 2 and public.meu_onibus()->'salvo' = 'null', 'esquecer a marca devolve os arquivos para apagar'); reset role; delete from storage.objects where bucket_id = 'onibus'; delete from merger.uso_onibus; set role authenticated;
-- equipe pelo domínio (base_23)
reset role; insert into auth.users (email) values ('novo@projestrutural.com.br'), ('fora@outro.com.br');
select teste.ok(not exists (select 1 from merger.equipe e join auth.users u on u.id = e.uid where u.email = 'novo@projestrutural.com.br'), 'sem confirmar o e-mail, não entra na equipe');
update auth.users set email_confirmed_at = now() where email in ('novo@projestrutural.com.br', 'fora@outro.com.br');
select teste.ok(exists (select 1 from merger.equipe e join auth.users u on u.id = e.uid where u.email = 'novo@projestrutural.com.br'), 'e-mail do domínio confirmado entra na equipe');
select teste.ok(not exists (select 1 from merger.equipe e join auth.users u on u.id = e.uid where u.email = 'fora@outro.com.br'), 'outro domínio não entra');
delete from auth.users where email in ('novo@projestrutural.com.br', 'fora@outro.com.br'); set role authenticated;
-- estender o link (base_22)
select teste.sou('pc@e');
do $$ declare c text; antes timestamptz; r jsonb; begin
  select x->>'codigo', (x->>'expira')::timestamptz into c, antes from jsonb_array_elements(public.links_compartilhados()) x where x->>'titulo' = 'Validade';
  perform teste.sou('outra@e'); perform teste.nega(format('select public.estender_link(%L, 5)', c), 'PT403', 'quem não é da equipe não estende'); perform teste.sou('pc@e');
  r := public.estender_link(c, 10); perform teste.ok((r->>'expira')::timestamptz = antes + interval '10 days', 'estender soma os dias à data de vencimento');
  perform teste.nega(format('select public.estender_link(%L, 0)', c), 'PT400', 'estender fora da faixa é recusado');
  perform teste.nega('select public.estender_link(''nao-existe'', 5)', 'PT404', 'link que não existe');
  perform teste.ok(exists (select 1 from jsonb_array_elements(public.premium_historico('outra@e')) h where h->'mudanca' ? 'estender_link'), 'estender fica no histórico da conta'); end $$;
select teste.sou('pc@e'); select public.premium_alterar('outra@e', '{"dias_link": null}');
select teste.sou('outra@e'); select teste.ok((public.minha_conta()->>'diasLink')::int = 45, 'sem validade própria, vale o padrão');
select teste.sou('pc@e'); select public.premium_padrao('{"dias_link": 30}');
-- base_27: a dashboard. A equipe vê; só muda quem tem a permissão.
select teste.sou('ana@e'); select teste.ok(jsonb_array_length(public.premium_contas()->'contas') > 0 and not (public.premium_contas()->>'pode_editar')::boolean, 'a equipe vê os recursos Premium');
select teste.nega('select public.premium_alterar(''outra@e'', ''{"unreal": true}'')', 'PT403', 'da equipe, sem a permissão, não muda uma conta'); select teste.nega('select public.premium_padrao(''{"dias_link": 9}'')', 'PT403', 'nem o padrão'); select teste.nega('update merger.equipe set premium = true', '42501', 'nem se autoriza');
reset role; update merger.equipe set premium = true where uid = (select id from auth.users where email = 'ana@e'); set role authenticated; select teste.sou('ana@e');
select teste.ok((public.premium_contas()->>'pode_editar')::boolean and public.premium_alterar('outra@e', '{"dias_link": 11}')->>'dias_link' = '11', 'com a permissão, muda');
select teste.ok(public.premium_historico('outra@e')->0->>'computador' = 'dashboard · ana', 'o histórico diz quem mudou pela dashboard'); select public.premium_alterar('outra@e', '{"dias_link": null}');
-- uso dos links (base_33)
do $$ declare c text; r jsonb; s1 text := repeat('a', 32); s2 text := repeat('b', 32); u jsonb := '{"baixado": 5000000, "guardado": 10, "tour": 60}'; k jsonb := '[{"n": 1700000000000, "ha": 90, "s": 80, "enviado": 1000000, "recebido": 2000000, "direta": 60, "central": 20, "servidor": 0, "pessoas": 2, "rtt": 40, "perda10": 12, "camera": true}]'; begin
  perform teste.sou('ana@e'); select x->>'codigo' into c from jsonb_array_elements(public.links_compartilhados()) x where (x->>'pronto')::boolean limit 1; perform teste.ok(c is not null, 'há um link para medir');
  perform teste.sou('v1'); perform public.registrar_uso(c, s1, ' Bia ', u, k); perform public.registrar_uso(c, s1, null, '{"baixado": 1}', k); perform public.registrar_uso(repeat('0', 32), s2, 'x', u, k);
  perform teste.nega(format('select public.registrar_uso(%L, ''curto'')', c), 'PT400', 'sessão inválida'); perform teste.nega('select public.estatisticas()', 'PT403', 'visitante não vê as estatísticas'); perform teste.nega('select * from merger.uso_links', '42501', 'nem a tabela');
  perform teste.sou('outra@e'); perform public.registrar_uso(c, s2, 'Outra', '{"baixado": "x", "tour": -5}', '[{"n": 5, "s": 1e30, "ha": 5, "enviado": -3, "pessoas": 9999}, {"n": 0}, 3]'); perform teste.nega('select public.estatisticas()', 'PT403', 'conta comum também não');
  perform teste.sou('ana@e'); r := public.estatisticas(7); perform teste.ok(jsonb_array_length(r->'links') = 1 and jsonb_array_length(r->'links'->0->'aberturas') = 2 and jsonb_array_length(r->'links'->0->'chamadas') = 2, 'link que não existe não conta; repetir não duplica');
  r := (select x from jsonb_array_elements(r->'links'->0->'aberturas') x where x->>'baixado' = '5000000'); perform teste.ok(not r ?| array['nome', 'email', 'uid', 'sessao'] and r->>'p' <> 'dono', 'a abertura não identifica a pessoa; o total não diminui');
  r := (select x from jsonb_array_elements(public.estatisticas(7)->'links'->0->'chamadas') x where x->>'s' = '80'); perform teste.ok(not r ?| array['nome', 'email'] and r->>'pessoas' = '2' and r->>'direta' = '60' and r->>'central' = '20' and (r->>'perda')::numeric = 1.2 and (r->>'camera')::boolean, 'a chamada, com o caminho');
  r := (select x from jsonb_array_elements(public.estatisticas(7)->'links'->0->'chamadas') x where x->>'s' = '86400'); perform teste.ok(not r ? 'email' and r->>'enviado' = '0' and r->>'pessoas' = '100', 'conta de quem só abre também não aparece; números absurdos são contidos');
  perform public.registrar_uso(c, repeat('c', 32), 'Ana', u, k); r := public.estatisticas(7)->'links'->0; perform teste.s('ln', c); end $$;
reset role; do $$ declare c text := teste.g('ln'); d uuid; begin select dono into d from merger.links where codigo = c; perform teste.ok(not exists (select 1 from information_schema.columns where table_schema = 'merger' and table_name in ('uso_links', 'uso_chamadas') and column_name in ('nome', 'email', 'uid', 'sessao')), 'as colunas saíram do banco');
  perform teste.ok((select bool_and(chave is not null) and count(*) filter (where apresentador) = (case when d = (select id from auth.users where email = 'ana@e') then 1 else 0 end) from merger.uso_links), 'só quem criou o link é marcado como apresentador'); update merger.uso_links set visto = now() - interval '25 hours'; end $$;
set role authenticated; select teste.sou('ana@e'); select public.estatisticas(7); reset role; select teste.ok((select count(*) = 3 and bool_and(chave is null) from merger.uso_links), 'depois de 24 h, o código da aba some e os números ficam'); delete from merger.uso_links; set role authenticated;
-- quem edita (base_31)
reset role; insert into merger.equipe (uid, nome) select id, 'outra' from auth.users where email = 'outra@e'; set role authenticated;
select teste.sou('outra@e'); select teste.ok(not (public.premium_equipe()->>'pode')::boolean, 'da equipe, sem a permissão, só vê quem edita');
select teste.nega('select public.premium_autorizar(''outra@e'', true)', 'PT403', 'ninguém se autoriza'); select teste.nega('select public.premium_autorizar(''ana@e'', false)', 'PT403', 'nem bloqueia os outros');
select teste.sou('conta@e'); select teste.nega('select public.premium_equipe()', 'PT403', 'conta comum não vê a equipe'); select teste.nega('select public.premium_autorizar(''conta@e'', true)', 'PT403', 'conta comum não autoriza');
select teste.sou('pc@e'); select teste.nega('select public.premium_autorizar(''outra@e'', true)', 'PT403', 'o computador da Central não autoriza pessoas');
select teste.sou('ana@e'); select teste.nega('select public.premium_autorizar(''ana@e'', false)', 'PT409', 'ninguém muda a própria permissão'); select teste.nega('select public.premium_autorizar(''conta@e'', true)', 'PT404', 'só quem é da equipe é liberado');
select teste.ok((select (x->>'premium')::boolean from jsonb_array_elements(public.premium_autorizar('OUTRA@e', true)->'pessoas') x where x->>'email' = 'outra@e'), 'quem tem a permissão libera outra pessoa');
select teste.ok(public.premium_historico('outra@e')->0->'mudanca' = '{"editar_premium": true}' and public.premium_historico('outra@e')->0->>'computador' = 'dashboard · ana', 'a liberação fica no histórico');
select teste.sou('outra@e'); select teste.ok((public.premium_contas()->>'pode_editar')::boolean, 'a pessoa liberada passa a editar');
select teste.sou('ana@e'); select public.premium_autorizar('outra@e', false); select teste.sou('outra@e'); select teste.ok(not (public.premium_contas()->>'pode_editar')::boolean, 'e bloqueada deixa de editar');
-- cada pessoa da equipe com os seus recursos (base_31)
select teste.sou('ana@e'); do $$ declare r jsonb; begin
  select x into r from jsonb_array_elements(public.premium_contas('outra@e')->'contas') x; perform teste.ok((r->>'incluir_ifc')::boolean and (r->>'unreal')::boolean and r->'limite_links' = 'null' and r->'limite_mb' = 'null' and r->'limite_envios' = 'null', 'a equipe começa com tudo liberado e sem limites');
  r := public.premium_alterar('outra@e', '{"unreal": false, "limite_links": 0, "limite_mb": 7, "limite_envios": 2}'); perform teste.ok(not (r->>'unreal')::boolean and (r->>'incluir_ifc')::boolean and r->>'limite_links' = '0' and r->>'cota_mb' = '7' and r->>'limite_envios' = '2', 'ajustar uma pessoa da equipe muda só o que foi pedido');
  perform teste.sou('outra@e'); r := public.minha_conta(); perform teste.ok((r->>'equipe')::boolean and not (r->'recursos'->>'unreal')::boolean and (r->'recursos'->>'ifc')::boolean and r->>'limiteLinks' = '0' and r->'imagensEnvios'->>'limite' = '2', 'e vale para a pessoa, que continua na equipe');
  perform teste.sou('ana@e'); r := public.minha_conta(); perform teste.ok((r->'recursos'->>'unreal')::boolean and r->'limiteLinks' = 'null', 'as outras pessoas da equipe seguem com tudo'); end $$;
select teste.sou('outra@e'); select teste.nega('select public.criar_link(''t'', teste.lista(''g.ifc'', ''g.frag''), teste.cena(''g''))', 'PT409', 'da equipe, com 0 links, não cria');
select teste.sou('ana@e'); do $$ declare r jsonb := public.premium_alterar('outra@e', '{"unreal": true, "limite_links": null, "limite_mb": null, "limite_envios": null}'); begin
  perform teste.ok((r->>'unreal')::boolean and r->'limite_links' = 'null' and r->'cota_mb' = 'null' and r->'limite_envios' = 'null', 'vazio e liberado voltam a sem limite'); end $$;
select teste.nega('select public.premium_alterar(''conta@e'', ''{"limite_links": null}'')', 'PT400', 'fora da equipe o total de links não fica vazio');
reset role; select teste.ok((select ajustes = '{}' from merger.equipe where nome = 'outra'), 'sem ajustes sobrando'); set role authenticated;
reset role; delete from merger.equipe where nome = 'outra'; update merger.equipe set premium = false; set role authenticated;
select teste.sou('conta@e'); select teste.nega('select public.premium_historico()', 'PT403', 'conta comum não vê o histórico'); select teste.sou('pc@e');
-- base_28: imagens guardadas
reset role; insert into merger.pedidos (id, uid, email, titulo, vistas, tamanho, estado) select repeat('9', 32), id, email, 'Guardar', 2, 1, 'pronto' from auth.users where email = 'conta@e'; set role authenticated;
select teste.sou('conta@e'); select teste.nega('select public.imagens_guardadas()', 'PT403', 'conta comum não vê as imagens guardadas'); select teste.nega(format('select public.guardar_imagens(%L, true)', jsonb_build_array(jsonb_build_object('id', repeat('9', 32), 'n', 1))), 'PT403', 'nem guarda'); select teste.nega('select * from merger.guardadas', '42501', 'nem lê a tabela');
do $$ declare a jsonb := jsonb_build_array(jsonb_build_object('id', repeat('9', 32), 'n', 1), jsonb_build_object('id', repeat('9', 32), 'n', 2)); r jsonb; v text := repeat('8', 32); begin
  perform teste.sou('ana@e'); r := public.guardar_imagens(a, true); perform teste.ok(jsonb_array_length(r) = 2 and r->0->>'estado' = 'pedida' and r->0->>'titulo' = 'Guardar' and r->0->>'quem' = 'ana', 'a equipe pede para guardar pela dashboard');
  perform teste.nega(format('select public.guardar_imagens(%L, true)', jsonb_build_array(jsonb_build_object('id', repeat('9', 32), 'n', 3))), 'PT400', 'imagem que o pedido não tem'); perform teste.nega(format('select public.guardar_imagens(%L, true)', jsonb_build_array(jsonb_build_object('id', v, 'n', 1, 'titulo', 'x'))), 'PT404', 'pedido que saiu do banco, só pela Central');
  perform teste.nega(format('select public.pegar_guardada(%L, 1)', repeat('9', 32)), 'PT403', 'a equipe não faz o papel da Central');
  perform teste.sou('pc@e'); perform teste.ok(not public.concluir_guardada(repeat('9', 32), 1, 'guardada'), 'não conclui sem pegar'); perform teste.ok(public.pegar_guardada(repeat('9', 32), 1) and public.concluir_guardada(repeat('9', 32), 1, 'guardada') and not public.pegar_guardada(repeat('9', 32), 1), 'a Central pega, copia e conclui');
  r := public.guardar_imagens(jsonb_build_array(jsonb_build_object('id', v, 'n', 5, 'titulo', 'Antigo', 'email', 'x@e', 'largura', 1707, 'criado', 1766000000.5)), true); perform teste.ok(exists (select 1 from jsonb_array_elements(r) g where g->>'titulo' = 'Antigo' and g->>'largura' = '1707' and g->>'criado' like '2025-12-%'), 'a Central guarda um pedido antigo com os dados da ficha');
  perform teste.sou('ana@e'); r := public.guardar_imagens(a, false); perform teste.ok((select count(*) from jsonb_array_elements(r) g where g->>'estado' = 'tirar') = 2, 'deixar de guardar');
  perform teste.sou('pc@e'); perform teste.ok(public.pegar_guardada(repeat('9', 32), 1), 'a Central pega para apagar'); perform teste.sou('ana@e'); perform public.guardar_imagens(a, true); perform teste.sou('pc@e');
  perform teste.ok(not public.concluir_guardada(repeat('9', 32), 1, 'tirada') and (select g->>'estado' from jsonb_array_elements(public.imagens_guardadas()) g where g->>'id' = repeat('9', 32) and g->>'n' = '1') = 'pedida', 'guardou de novo no meio: volta a ser copiada');
  perform public.guardar_imagens(a, false); perform teste.ok(public.pegar_guardada(repeat('9', 32), 2) and public.concluir_guardada(repeat('9', 32), 2, 'tirada'), 'a Central apaga'); perform teste.ok(jsonb_array_length(public.imagens_guardadas()) = 2, 'apagada, sai da lista'); end $$;
reset role; delete from merger.guardadas; delete from merger.pedidos where id = repeat('9', 32); set role authenticated;
-- ponte de voz (base_26)
reset role; update merger.links set pronto = true where titulo = 'Validade'; set role authenticated;
do $$ declare c text; r text; j jsonb; begin
  perform teste.sou('pc@e'); select x->>'codigo' into c from jsonb_array_elements(public.links_compartilhados()) x where x->>'titulo' = 'Validade';
  perform teste.sou('v1'); perform teste.nega(format('select public.pedir_ponte(%L, ''aaaa1'', ''bbbb1'')', c), 'PT403', 'quem não abriu o link não pede ponte'); perform public.abrir_link(c);
  perform teste.ok(public.pedir_ponte(c, 'aaaa1', 'bbbb1') is null, 'sem Central que sirva, não há ponte');
  perform teste.sou('pc@e'); perform teste.ok((public.informar_andamento('{"maquina":"A","voz":{"serve":true}}')->>'voz')::boolean is false, 'nenhuma ponte esperando');
  perform teste.sou('v1'); r := public.pedir_ponte(c, 'aaaa1', 'bbbb1'); perform teste.ok(r ~ '^[0-9a-f]{32}$', 'ponte pedida');
  perform teste.nega(format('select public.pedir_ponte(%L, ''a;b'', ''bbbb1'')', c), 'PT400', 'nome inválido'); perform teste.nega('select public.pontes_de_voz(null, true)', 'PT403', 'visitante não atende pontes'); perform teste.nega('select * from merger.pontes', '42501', 'nem vê a tabela');
  perform public.furar_ponte(r, 'a', '["200.1.2.3:5000"]'); perform teste.nega(format('select public.furar_ponte(%L, ''a'', ''["x.com:80"]'')', r), 'PT400', 'só endereços IP'); 
  perform teste.sou('ana@e'); perform teste.nega(format('select public.furar_ponte(%L, ''b'', ''[]'')', r), 'PT404', 'quem não está no tour não mexe na ponte');
  perform teste.sou('pc@e'); perform teste.ok((public.informar_andamento('{"maquina":"A","voz":{"serve":true}}')->>'voz')::boolean, 'a Central fica sabendo');
  j := public.pontes_de_voz(null, true); perform teste.ok(j->0->>'id' = r and j->0->'a'->>0 = '200.1.2.3:5000', 'e recebe a ponte com os endereços');
  perform teste.sou('pc2@e'); perform teste.ok(public.pontes_de_voz(jsonb_build_array(jsonb_build_object('id', r, 'a', '[]'::jsonb, 'b', '[]'::jsonb)), true) = '[]', 'outra Central não pega a mesma');
  perform teste.sou('pc@e'); perform public.pontes_de_voz(jsonb_build_array(jsonb_build_object('id', r, 'a', '["1.1.1.1:1000"]'::jsonb, 'b', '["1.1.1.1:1001"]'::jsonb)), false); end $$;
reset role; select teste.ok((select count(*) from realtime.messages where event = 'r' and topic like 'tour:%' and payload->'eb'->>0 = '1.1.1.1:1001') = 1, 'os dois lados recebem os endereços, uma vez'); set role authenticated;
-- marca da fila (base_30)
do $$ declare a jsonb; b jsonb; x text; g text := repeat('ab', 16); begin
  perform teste.sou('pc@e'); a := public.informar_andamento('{"maquina":"A"}')->'marca'; b := public.informar_andamento('{"maquina":"A","etapa":"livre"}')->'marca';
  perform teste.ok(a->>'fila' ~ '^[0-9a-f]{32}$' and a->>'guardadas' ~ '^[0-9a-f]{32}$', 'o aviso de andamento traz a marca da fila e a das guardadas'); perform teste.ok(a = b, 'sem novidade, a marca não muda');
  perform teste.sou('pc2@e'); perform teste.ok(public.informar_andamento('{"maquina":"C"}')->'marca' = a, 'a marca é a mesma para as duas Centrais'); perform teste.nega('select merger.marcas()', '42501', 'a marca não é chamada direto'); end $$;
reset role; create table teste.m30 as select merger.marcas() m; insert into merger.pedidos (id, uid, email, titulo, vistas, tamanho, estado) select repeat('cd', 16), id, 'x@e', 'Marca', 3, 10, 'enviando' from auth.users where email = 'pc@e';
select teste.ok(merger.marcas() = (select m from teste.m30), 'um envio pela metade não muda a marca'); update merger.pedidos set estado = 'fila' where id = repeat('cd', 16);
select teste.ok(merger.marcas()->>'fila' <> (select m->>'fila' from teste.m30) and merger.marcas()->>'guardadas' = (select m->>'guardadas' from teste.m30), 'pedido novo na fila muda a marca da fila'); update teste.m30 set m = merger.marcas();
insert into merger.partes (pedido, n, computador) select repeat('cd', 16), 2, id from auth.users where email = 'pc2@e'; select teste.ok(merger.marcas()->>'fila' <> (select m->>'fila' from teste.m30), 'imagem reservada também'); update teste.m30 set m = merger.marcas();
insert into merger.guardadas (pedido, n, titulo) values (repeat('cd', 16), 1, 'Marca'); select teste.ok(merger.marcas()->>'guardadas' <> (select m->>'guardadas' from teste.m30) and merger.marcas()->>'fila' = (select m->>'fila' from teste.m30), 'imagem guardada muda só a marca das guardadas');
delete from merger.guardadas where pedido = repeat('cd', 16); delete from merger.pedidos where id = repeat('cd', 16); set role authenticated;
reset role; delete from auth.users where email = 'pc2@e'; set role authenticated;
select teste.sou('ana@e'); select teste.ok(public.minha_conta()->'imagensEnvios'->>'limite' is null, 'a equipe não tem limite'); select teste.ok(public.minha_conta() ? 'cotaMB' and public.minha_conta()->>'cotaMB' is null, 'nem de espaço'); select teste.nega('select merger.envios_de(auth.uid())', '42501', 'a contagem não é chamada direto');
reset role; delete from merger.pedidos; delete from storage.objects where bucket_id = 'imagens'; set role authenticated;
reset role; delete from auth.users where email = 'pc@e'; update merger.contas set limite_mb = 1 where email = 'outra@e'; set role authenticated; select teste.sou('outra@e');
select teste.nega('select public.criar_link(''t'', jsonb_build_array(jsonb_build_object(''sha'', teste.sha(''g.ifc''), ''tipo'', ''ifc'', ''tamanho'', 1000), jsonb_build_object(''sha'', teste.sha(''g.frag''), ''tipo'', ''frag'', ''tamanho'', 2000000)), teste.cena(''g''))', 'PT413', 'modelo maior que o espaço da conta');
do $$ declare r jsonb := public.criar_link('mentiu', teste.lista('g.ifc', 'g.frag'), teste.cena('g')); a text := teste.sha('g.ifc') || '/' || (r->>'envio'); begin
  insert into storage.objects (bucket_id, name, metadata) values ('modelos', a || '/0', '{"size":2000000}');
  begin insert into storage.objects (bucket_id, name, metadata) values ('modelos', a || '/1', '{"size":2000000}'); raise exception 'FALHOU: passou do espaço declarando menos'; exception when insufficient_privilege then perform teste.ok(true, 'declarar um tamanho menor não contorna o espaço'); end; end $$;
-- loja (base_34)
reset role; grant usage on schema teste to service_role; grant all on teste.v to service_role; insert into auth.users (email, is_anonymous, email_confirmed_at) values ('compra@e', false, now()); update merger.config set valor = '0' where chave in ('imagens_gratis', 'padrao_imagens'); set role authenticated;
select teste.sou('compra@e'); select teste.nega('select public.loja_ver()', 'PT403', 'loja fechada para quem não está na lista'); select teste.nega('select public.loja_pedir(''envios-10'')', 'PT403', 'nem compra'); select teste.ok((public.minha_conta()->>'loja')::boolean is false, 'e o aplicativo sabe que não mostra');
select teste.nega('select public.loja_pagamento(''x'', ''1'', ''approved'', 1, ''BRL'')', '42501', 'ninguém registra pagamento pelo navegador'); select teste.nega('select public.loja_cancelada(''x'')', '42501', 'nem cancelamento'); select teste.nega('select public.loja_ligar(''x'', ''y'')', '42501', 'nem referência'); select teste.nega('select public.loja_gestao()', 'PT403', 'quem compra não administra'); select teste.nega('select public.loja_item(''envios-10'', ''{"preco":100}'')', 'PT403', 'nem muda preço'); select teste.nega('select public.loja_abrir(true, ''{}'')', 'PT403', 'nem abre a loja'); select teste.nega('select * from merger.compras', '42501', 'compras fechadas para a API');
reset role; insert into merger.loja_acesso values ('compra@e'); set role authenticated;
do $$ declare r jsonb; c text; p text; k jsonb; begin
  perform teste.sou('compra@e'); r := public.loja_ver(); perform teste.ok(jsonb_array_length(r->'itens') = 8 and r->>'aberta' = 'false' and (r->'conta'->>'loja')::boolean, 'quem está na lista vê a loja');
  perform teste.nega('select public.loja_pedir(''nada'')', 'PT404', 'item que não existe');
  k := public.minha_conta(); r := public.loja_pedir('links-5'); c := r->>'id'; perform teste.ok(r->>'estado' = 'criada' and (r->>'preco')::int = 2900 and r->>'email' = 'compra@e', 'pedido com o preço do banco');
  perform teste.ok(public.minha_conta()->>'limiteLinks' = k->>'limiteLinks', 'sem pagar, nada muda'); perform teste.s('c1', c); perform teste.s('l0', k->>'limiteLinks'); perform teste.s('mb0', k->>'cotaMB');
  perform teste.s('c2', public.loja_pedir('envios-10')->>'id'); perform teste.s('c3', public.loja_pedir('acabamento-30')->>'id'); perform teste.s('c4', public.loja_pedir('plano-profissional')->>'id'); perform teste.s('c5', public.loja_pedir('acabamento-30')->>'id');
  perform teste.sou('outra@e'); perform teste.nega(format('select public.loja_minha(%L)', c), 'PT404', 'ninguém vê a compra de outro'); end $$;
set role service_role;
do $$ declare r jsonb; i int; begin
  r := public.loja_pagamento(teste.g('c1'), '900', 'pending', 2900, 'BRL'); perform teste.ok(r->>'estado' = 'pendente' and not (r->>'valendo')::boolean, 'Pix esperando');
  r := public.loja_pagamento(teste.g('c1'), '900', 'approved', 100, 'BRL'); perform teste.ok(r->>'estado' = 'pendente' and r->>'pago' is null, 'valor menor que o preço não libera'); r := public.loja_pagamento(teste.g('c1'), '900', 'approved', 2900, 'USD'); perform teste.ok(r->>'pago' is null, 'nem outra moeda');
  for i in 1 .. 3 loop r := public.loja_pagamento(teste.g('c1'), '900', 'approved', 2900, 'BRL'); end loop; perform teste.ok(r->>'estado' = 'paga' and r->>'vence' is null, 'pago; avisos repetidos');
  r := public.loja_pagamento(teste.g('c1'), '900', 'pending', 2900, 'BRL'); perform teste.ok(r->>'estado' = 'paga', 'aviso atrasado não desfaz'); r := public.loja_pagamento(teste.g('c1'), '899', 'refunded', 100, 'BRL'); perform teste.ok(r->>'estado' = 'paga', 'estorno de um valor de validação não conta');
  perform teste.nega(format('select public.loja_pagamento(%L, ''900'', ''refunded'', 2900, ''BRL'')', teste.g('c2')), 'PT409', 'um pagamento é de uma compra só');
  perform public.loja_pagamento(teste.g('c2'), '901', 'approved', 4900, 'BRL'); perform public.loja_pagamento(teste.g('c3'), '902', 'approved', 3900, 'BRL'); end $$;
set role authenticated; select teste.sou('compra@e');
do $$ declare k jsonb := public.minha_conta(); begin
  perform teste.ok((k->>'limiteLinks')::int = teste.g('l0')::int + 5 and (k->>'cotaMB')::numeric = teste.g('mb0')::numeric + 500 and (k->>'diasLink')::int = 90, 'links: contam uma vez, com espaço e validade');
  perform teste.ok((k->'recursos'->>'imagens')::boolean and not (k->'recursos'->>'unreal')::boolean, 'envios comprados liberam as imagens, e só elas'); perform teste.ok((k->>'imagensLargura')::int = 3840 and (k->>'semMarca')::boolean, '4K sem marca'); end $$;
do $$ declare q int := (public.minha_conta()->'imagensEnvios'->>'limite')::int - 10; i int; r jsonb; begin
  for i in 1 .. q + 1 loop r := public.pedir_imagens('T', 1, 10, null, true); perform teste.s('ped', r->>'id'); execute 'reset role'; update merger.pedidos set estado = 'pronto' where id = r->>'id'; execute 'set role authenticated'; end loop;
  perform teste.ok((public.loja_ver()->'conta'->>'enviosSaldo')::int = 9, 'acabou o período: usa um comprado'); r := public.minha_conta()->'imagensEnvios'; perform teste.ok((r->>'limite')::int = q + 10 and (r->>'usados')::int = q + 1 and (r->>'incluidos')::int = q, 'a conta mostra incluídos e comprados');
  r := public.pedir_imagens('T', 1, 10, null, true); perform teste.ok((public.loja_ver()->'conta'->>'enviosSaldo')::int = 8, 'mais um'); r := public.pedir_imagens('T', 1, 10, null, true); perform teste.ok((public.loja_ver()->'conta'->>'enviosSaldo')::int = 8, 'envio abandonado devolve o crédito'); perform teste.s('ped', r->>'id'); end $$;
reset role; update merger.pedidos set estado = 'fila' where id = teste.g('ped'); update merger.pedidos set estado = 'falhou' where id = teste.g('ped'); select teste.ok((select envios_saldo from merger.contas where email = 'compra@e') = 9, 'pedido que falhou devolve o crédito');
update merger.pedidos set estado = 'fila' where id = teste.g('ped'); select teste.ok((select envios_saldo from merger.contas where email = 'compra@e') = 8, 'tentar de novo usa outra vez'); update merger.pedidos set estado = 'pronto' where id = teste.g('ped'); delete from merger.pedidos where id = teste.g('ped'); select teste.ok((select envios_saldo from merger.contas where email = 'compra@e') = 8, 'limpar a lista de prontos não devolve');
set role service_role;
do $$ declare r jsonb; begin
  r := public.loja_pagamento(teste.g('c5'), '903', 'approved', 3900, 'BRL'); perform teste.ok((r->>'vence')::timestamptz > now() + interval '59 days', 'comprar de novo soma os dias'); perform public.loja_ligar(teste.g('c4'), 'pre1');
  r := public.loja_pagamento(teste.g('c4'), '904', 'approved', 14900, 'BRL'); perform teste.ok((r->>'vence')::timestamptz between now() + interval '30 days' and now() + interval '35 days', 'plano: um mês e a folga'); end $$;
set role authenticated; select teste.sou('compra@e');
do $$ declare k jsonb := public.minha_conta(); begin perform teste.ok((k->>'limiteLinks')::int = teste.g('l0')::int + 25 and (k->>'diasLink')::int = 180 and (k->'recursos'->>'unreal')::boolean, 'plano pago vale'); perform teste.ok((public.loja_ver()->'conta'->>'enviosSaldo')::int = 38, 'com os envios do mês'); perform teste.nega('select public.loja_pedir(''plano-essencial'')', 'PT409', 'um plano por vez'); perform teste.ok(public.loja_minha(teste.g('c4'))->>'ref' = 'pre1', 'quem comprou vê a referência'); end $$;
set role service_role;
do $$ declare r jsonb; begin r := public.loja_pagamento(teste.g('c4'), '905', 'approved', 14900, 'BRL'); r := public.loja_cancelada(teste.g('c4')); perform teste.ok(r->>'estado' = 'cancelada' and (r->>'valendo')::boolean, 'cancelado vale até o fim do mês pago');
  perform public.loja_pagamento(teste.g('c1'), '900', 'refunded', 2900, 'BRL'); r := public.loja_pagamento(teste.g('c1'), '900', 'refunded', 2900, 'BRL'); perform teste.ok(r->>'estado' = 'devolvida', 'devolvido');
  r := public.loja_pagamento(teste.g('c1'), '900', 'approved', 2900, 'BRL'); perform teste.ok(r->>'estado' = 'devolvida', 'e não volta'); end $$;
set role authenticated; select teste.sou('compra@e'); select teste.ok((public.minha_conta()->>'limiteLinks')::int = teste.g('l0')::int + 40, 'segunda mensalidade soma, devolução tira'); select teste.ok((public.loja_ver()->'conta'->>'enviosSaldo')::int = 68, 'envios da segunda mensalidade');
reset role; update merger.compras set vence = now() - interval '1 second' where vence is not null; set role authenticated; select teste.sou('compra@e');
select teste.ok(not (public.minha_conta()->'recursos'->>'unreal')::boolean and not (public.minha_conta()->>'semMarca')::boolean and (public.minha_conta()->>'imagensLargura')::int < 3840, 'vencido, o recurso sai'); select teste.ok((public.minha_conta()->>'limiteLinks')::int = teste.g('l0')::int + 40, 'e as cotas ficam');
reset role; update merger.equipe set premium = true where uid = (select id from auth.users where email = 'ana@e'); set role authenticated; select teste.sou('ana@e');
do $$ declare r jsonb := public.loja_gestao(); begin perform teste.ok(jsonb_array_length(r->'vendas') = 5 and (r->>'recebido_30')::int = 4900 + 3900 * 2 + 14900 * 2 and r->'vendas'->0 ? 'email', 'gestão: vendas e recebido');
  r := public.loja_item('envios-10', '{"preco": 5500, "envios": 12, "ativo": false, "nome": "12 envios"}'); perform teste.ok(exists (select 1 from jsonb_array_elements(r->'itens') i where i->>'id' = 'envios-10' and i->>'preco' = '5500' and i->'concede'->>'envios' = '12' and i->>'ativo' = 'false'), 'gestão: muda o item');
  perform teste.nega('select public.loja_item(''envios-10'', ''{"preco": 5}'')', 'PT400', 'preço baixo demais'); perform teste.nega('select public.loja_item(''envios-10'', ''{"links": 5}'')', 'PT400', 'item de envios não vira de links'); perform teste.nega('select public.loja_item(''envios-10'', ''{"nome": null}'')', 'PT400', 'nome vazio'); perform teste.nega('select public.loja_abrir(false, ''{"sem arroba"}'')', 'PT400', 'e-mail inválido');
  r := public.loja_abrir(true, '{"Ana@e.com"}'); perform teste.ok((r->>'aberta')::boolean and r->'acesso' = '["ana@e.com"]', 'abre para todos'); end $$;
select teste.sou('outra@e'); select teste.ok(jsonb_array_length(public.loja_ver()->'itens') = 7 and jsonb_array_length(public.loja_ver()->'compras') = 0, 'aberta, qualquer conta vê, sem o item desligado'); select teste.nega('select public.loja_pedir(''envios-10'')', 'PT404', 'nem compra o desligado');
select teste.sou('v1'); select teste.nega('select public.loja_ver()', 'PT403', 'visitante sem conta não');
reset role; delete from merger.pedidos; delete from merger.pagamentos; delete from merger.compras; delete from auth.users where email = 'compra@e'; set role authenticated;
-- Limites gratuitos (base_36)
reset role; insert into auth.users (email, is_anonymous) values ('lim@e', false); set role authenticated; select teste.sou('lim@e');
select public.registrar_recusas('[{"onde":"envio","motivo":"cota","n":3,"ha":60,"origem":"central"},{"onde":"envio","motivo":"cota"},{"onde":"nada","motivo":"cota"},{"onde":"ia","motivo":"x"}]');
select teste.nega('select public.limites_gratis()', 'PT403', 'só a equipe vê os limites'); select teste.nega('select public.registrar_recusas(''{}'')', 'PT400', 'recusas: só lista'); select teste.sou('ana@e');
do $$ declare r jsonb := public.limites_gratis(); begin perform teste.ok((select sum((x->>'vezes')::int) from jsonb_array_elements(r->'recusas') x) = 4 and not exists (select 1 from jsonb_array_elements(r->'recusas') x where x->>'origem' <> 'aplicativo' or x->>'onde' <> 'envio'), 'recusas somadas, só o que é válido, e "central" só da equipe');
  perform teste.ok((r->>'banco')::bigint > 0 and (r->>'arquivos')::bigint >= 0 and (r->>'trafego')::bigint >= 0 and (r->>'ativos')::int >= 0, 'medidas'); end $$;
reset role; delete from auth.users where email = 'lim@e'; delete from merger.recusas;
reset role; select teste.ok(not exists (select 1 from auth.users where email = 'v3') and (select count(*) from auth.users) = 6, 'só visitantes antigos são removidos'); drop schema teste cascade;
