-- ---------------------------------------------------------------- links
create function public.minha_conta() returns jsonb language sql stable security definer set search_path = '' as $$ select jsonb_build_object('equipe', merger.eh_equipe(), 'diasLink', merger.cfg('dias_link'), 'limiteArquivoMB', merger.cfg('limite_arquivo_mb')) $$;

create function public.criar_link(p_titulo text, p_arquivos jsonb, p_cena jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare quem uuid := merger.exige_equipe(); c text := merger.codigo(); chave text := merger.codigo(); cena jsonb; r jsonb; vence timestamptz := now() + make_interval(days => merger.cfg('dias_link')::int); begin
  cena := merger.ler_partes(p_cena, array(select sha from merger.ler_lista(p_arquivos)));
  if not cena ? 'modelos' then perform merger.erro(400, 'A cena veio vazia ou inválida.'); end if;
  r := merger.preparar(p_arquivos, quem);
  insert into merger.links (codigo, apagar, dono, expira, titulo, cena) values (c, merger.resumo(chave), quem, vence, coalesce(nullif(left(trim(p_titulo), 200), ''), 'Projeto'), cena || jsonb_build_object('vista', p_cena->'vista'));
  insert into merger.link_arquivos select c, x.* from merger.ler_lista(p_arquivos) x;
  return r || jsonb_build_object('codigo', c, 'apagar', chave, 'expira', vence);
end $$;

create function public.concluir_arquivo(p_sha text, p_envio text, p_partes int, p_gz boolean) returns void language plpgsql security definer set search_path = '' as $$
declare pasta text := p_sha || '/' || p_envio; begin
  if exists (select 1 from merger.arquivos where caminho = pasta) then return; end if; -- a resposta anterior se perdeu no caminho
  if not exists (select 1 from merger.envios where id = p_envio and sha = p_sha and uid = merger.eu()) then perform merger.erro(403, 'Envio não autorizado.'); end if;
  if p_partes not between 1 and 200 or (select count(*) from storage.objects o where o.bucket_id = 'modelos' and o.name in (select pasta || '/' || n from generate_series(0, p_partes - 1) n)) <> p_partes then perform merger.erro(409, 'Ainda falta enviar uma parte do arquivo.'); end if;
  insert into merger.arquivos (sha, caminho, gz, partes) values (p_sha, pasta, p_gz, p_partes) on conflict (sha) do nothing;
  delete from merger.envios where id = p_envio and sha = p_sha;
end $$;

create function merger.do_dono(c text, chave text) returns void language plpgsql security definer set search_path = '' as $$ begin
  if not exists (select 1 from merger.links where codigo = c and expira > now() and (apagar = merger.resumo(coalesce(chave, '')) or (dono = auth.uid() and merger.eh_equipe()))) then perform merger.erro(404, 'Link não encontrado (já foi apagado ou venceu).'); end if;
end $$;
create function public.concluir_link(p_codigo text, p_apagar text) returns void language plpgsql security definer set search_path = '' as $$ begin
  perform merger.do_dono(p_codigo, p_apagar);
  if exists (select 1 from merger.link_arquivos l where l.link = p_codigo and not exists (select 1 from merger.arquivos a where a.sha = l.sha)) then perform merger.erro(409, 'Ainda falta enviar um dos arquivos.'); end if;
  update merger.links set pronto = true where codigo = p_codigo;
end $$;
create function merger.pronto(c text) returns merger.links language plpgsql stable security definer set search_path = '' as $$ declare l merger.links; begin
  select * into l from merger.links where codigo = c and pronto and expira > now();
  if l.codigo is null then perform merger.erro(404, 'Link inválido ou vencido.'); end if; return l;
end $$;
create function public.abrir_link(p_codigo text) returns jsonb language plpgsql security definer set search_path = '' as $$ declare l merger.links := merger.pronto(p_codigo); begin
  insert into merger.acessos values (p_codigo, merger.eu()) on conflict do nothing;
  return jsonb_build_object('titulo', l.titulo, 'expira', l.expira, 'cena', l.cena);
end $$;
create function public.apagar_link(p_codigo text, p_apagar text) returns void language plpgsql security definer set search_path = '' as $$ declare s text; begin
  perform merger.do_dono(p_codigo, p_apagar);
  for s in select id from merger.salas where link = p_codigo loop perform merger.avisar(s, '{"t":"fim","motivo":"O link desta apresentação foi apagado."}'); end loop;
  delete from merger.links where codigo = p_codigo;
end $$;

/* Onde estão as partes de um arquivo, para quem abriu o link ou participa da apresentação. */
create function merger.pode_ver(p_sha text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from merger.link_arquivos f join merger.links l on l.codigo = f.link join merger.acessos a on a.link = l.codigo where f.sha = p_sha and a.uid = auth.uid() and l.pronto and l.expira > now())
      or exists (select 1 from merger.convites c join merger.salas s on s.id = c.sala where c.uid = auth.uid() and s.expira > now()
                 and (exists (select 1 from merger.sala_arquivos f where f.sala = s.id and f.sha = p_sha) or exists (select 1 from merger.link_arquivos f where f.link = s.link and f.sha = p_sha)))
$$;
create function public.arquivo(p_sha text) returns jsonb language plpgsql stable security definer set search_path = '' as $$ declare a merger.arquivos; begin
  if not merger.pode_ver(p_sha) then perform merger.erro(403, 'Este arquivo não faz parte do link.'); end if;
  select * into a from merger.arquivos where sha = p_sha;
  if a.sha is null then perform merger.erro(404, 'O arquivo ainda não terminou de chegar.'); end if;
  return jsonb_build_object('caminho', a.caminho, 'gz', a.gz, 'partes', a.partes);
end $$;

-- ---------------------------------------------------------------- apresentação ao vivo
-- Dois tipos de canal, ambos privados: "sala:<sala>" só o banco escreve (estado, condução, avisos);
-- "sala:<sala>:<participante>" só o próprio participante escreve (câmera, seleção e tour). Todos seguem o canal de quem conduz.
create function merger.avisar(p_sala text, m jsonb) returns void language sql volatile security definer set search_path = '' as $$ select realtime.send(m, 'm', 'sala:' || p_sala, true) $$;
create function merger.sala_viva(p_sala text) returns merger.salas language plpgsql volatile security definer set search_path = '' as $$ declare s merger.salas; begin
  select * into s from merger.salas where id = p_sala and expira > now() for update;
  if s.id is null then perform merger.erro(410, 'A apresentação já foi encerrada.'); end if; return s;
end $$;
/* Participante desta aba: a sessão é um segredo da aba e só vale com a conta que entrou. */
create function merger.membro(p_sala text, p_sessao text) returns merger.membros language plpgsql stable security definer set search_path = '' as $$ declare m merger.membros; begin
  select * into m from merger.membros where sala = p_sala and id = left(encode(merger.resumo(p_sessao), 'hex'), 12) and uid = auth.uid();
  if m.id is null then perform merger.erro(403, 'Entre na apresentação de novo.'); end if; return m;
end $$;
create function merger.conduzir(p_sala text, quem text) returns void language plpgsql security definer set search_path = '' as $$ begin
  update merger.salas set condutor = quem, visto = now() where id = p_sala; perform merger.avisar(p_sala, jsonb_build_object('t', 'condutor', 'uid', quem));
end $$;
create function merger.permitidos(s merger.salas) returns text[] language sql stable security definer set search_path = '' as $$ select array(select sha from merger.link_arquivos where link = s.link union select sha from merger.sala_arquivos where sala = s.id) $$;
/* O estado da apresentação passa a ser o conteúdo do link. */
create function merger.aplicar(s merger.salas) returns void language plpgsql security definer set search_path = '' as $$ declare usa text[]; begin
  if s.versao = 0 and s.vista is null then return; end if;
  select array_agg(distinct x) into usa from jsonb_array_elements(s.partes->'modelos') m, unnest(array[m->>'sha', m->>'frag', m->>'meta']) x where x is not null;
  if usa is null or exists (select 1 from unnest(usa) x where not exists (select 1 from merger.arquivos a where a.sha = x)) then return; end if;
  insert into merger.link_arquivos select s.link, sha, tipo, tamanho from merger.sala_arquivos where sala = s.id and sha = any (usa) on conflict do nothing;
  if not exists (select 1 from merger.salas o where o.link = s.link and o.id <> s.id) then delete from merger.link_arquivos where link = s.link and not (sha = any (usa)); end if;
  update merger.links set cena = s.partes || jsonb_build_object('vista', s.vista) where codigo = s.link;
end $$;

create function public.comecar_apresentacao(p_codigo text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare l merger.links; i text := merger.codigo(); d text := merger.codigo(); p text; b bytea; vence timestamptz := now() + interval '12 hours'; begin
  perform merger.exige_equipe(); l := merger.pronto(p_codigo);
  loop
    b := uuid_send(gen_random_uuid());
    select string_agg(substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', (get_byte(b, n) & 31) + 1, 1), '') into p from generate_series(0, 3) n;
    exit when not exists (select 1 from merger.salas s where s.link = p_codigo and s.pin = merger.resumo(s.id || ':' || p));
  end loop;
  insert into merger.salas (id, link, pin, dono, expira, partes, vista) values (i, p_codigo, merger.resumo(i || ':' || p), merger.resumo(d), vence, l.cena - 'vista', nullif(l.cena->'vista', 'null'));
  insert into merger.convites values (i, auth.uid());
  return jsonb_build_object('id', i, 'pin', p, 'chave', '', 'dono', d, 'expira', vence);
end $$;
/* Código errado volta como {"erro"}: uma exceção desfaria a contagem das tentativas. */
create function public.entrar_apresentacao(p_codigo text, p_pin text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s merger.salas; t merger.tentativas; begin
  perform merger.eu(); perform merger.pronto(p_codigo);
  insert into merger.tentativas values (p_codigo, 0, null) on conflict do nothing; select * into t from merger.tentativas where link = p_codigo for update;
  if t.ate > now() then return jsonb_build_object('erro', 'Muitas tentativas erradas. Aguarde 1 minuto.', 'status', 429); end if;
  select * into s from merger.salas x where x.link = p_codigo and x.expira > now() and x.pin = merger.resumo(x.id || ':' || upper(regexp_replace(coalesce(p_pin, ''), '\s', '', 'g')));
  if s.id is null then
    update merger.tentativas set n = case when t.n >= 4 then 0 else t.n + 1 end, ate = case when t.n >= 4 then now() + interval '1 minute' end where link = p_codigo;
    return jsonb_build_object('erro', 'Código inválido ou expirado.', 'status', 403);
  end if;
  update merger.tentativas set n = 0, ate = null where link = p_codigo;
  insert into merger.convites values (s.id, auth.uid()) on conflict do nothing;
  return jsonb_build_object('id', s.id, 'chave', '', 'expira', s.expira);
end $$;

create function public.sala_entrar(p_sala text, p_sessao text, p_dono text, p_nome text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare s merger.salas := merger.sala_viva(p_sala); i text := left(encode(merger.resumo(p_sessao), 'hex'), 12); host boolean := s.dono = merger.resumo(coalesce(p_dono, '')); n text := coalesce(nullif(left(trim(p_nome), 40), ''), 'Convidado'); begin
  if length(coalesce(p_sessao, '')) < 16 or not exists (select 1 from merger.convites where sala = p_sala and uid = merger.eu()) then perform merger.erro(403, 'Digite o código de acesso para entrar.'); end if;
  if not exists (select 1 from merger.membros where sala = p_sala and id = i) and (select count(*) from merger.membros where sala = p_sala) >= 100 then perform merger.erro(409, 'A sala da apresentação está cheia.'); end if;
  insert into merger.membros values (p_sala, i, auth.uid(), n, host) on conflict (sala, id) do update set nome = excluded.nome, anfitriao = excluded.anfitriao where membros.uid = excluded.uid;
  perform merger.membro(p_sala, p_sessao);
  if host and s.condutor is null then perform merger.conduzir(p_sala, i); s.condutor := i; end if;
  if s.condutor = i then update merger.salas set visto = now() where id = p_sala; end if;
  return jsonb_build_object('uid', i, 'partes', s.partes, 'vista', s.vista, 'selecao', s.selecao, 'condutor', s.condutor, 'expira', s.expira, 'versao', s.versao);
end $$;
create function public.sala_pessoas(p_sala text) returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin
  if not merger.na_sala(p_sala) then perform merger.erro(403, 'Entre na apresentação de novo.'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('uid', id, 'nome', nome, 'anfitriao', anfitriao) order by nome), '[]') from merger.membros where sala = p_sala);
end $$;
/* Estado completo, ou só as partes pedidas (as grandes demais para uma mensagem do Realtime). */
create function public.sala_sincronizar(p_sala text, p_chaves text[] default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$ declare s merger.salas; begin
  if not merger.na_sala(p_sala) then perform merger.erro(410, 'A apresentação já foi encerrada.'); end if;
  select * into s from merger.salas where id = p_sala;
  return jsonb_build_object('versao', s.versao, 'vista', s.vista, 'selecao', s.selecao, 'condutor', s.condutor, 'partes', case when p_chaves is null then s.partes else (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(s.partes) where key = any (p_chaves)) end);
end $$;
create function public.sala_estado(p_sala text, p_sessao text, p_partes jsonb) returns int language plpgsql security definer set search_path = '' as $$
declare s merger.salas := merger.sala_viva(p_sala); p jsonb; m jsonb; begin
  if s.condutor is distinct from (merger.membro(p_sala, p_sessao)).id then return s.versao; end if; -- a condução mudou no caminho
  p := merger.ler_partes(p_partes, merger.permitidos(s));
  update merger.salas set partes = partes || p, versao = versao + 1, visto = now() where id = p_sala returning * into s;
  m := jsonb_build_object('t', 'estado', 'versao', s.versao, 'partes', p);
  if octet_length(m::text) > 200000 then m := jsonb_build_object('t', 'estado', 'versao', s.versao, 'chaves', (select jsonb_agg(k) from jsonb_object_keys(p) k)); end if;
  perform merger.avisar(p_sala, m); return s.versao;
end $$;
/* De quem conduz, a cada poucos segundos: guarda câmera, seleção e posição no tour para quem entrar depois. */
create function public.sala_pulso(p_sala text, p_sessao text, p_vista jsonb, p_selecao jsonb, p_tour text, p_tour_estado jsonb) returns boolean language plpgsql security definer set search_path = '' as $$
declare s merger.salas := merger.sala_viva(p_sala); begin
  if s.condutor is distinct from (merger.membro(p_sala, p_sessao)).id then return false; end if;
  if octet_length(coalesce(p_vista::text, '')) + octet_length(coalesce(p_selecao::text, '')) + octet_length(coalesce(p_tour_estado::text, '')) > 65536 then perform merger.erro(413, 'Pedido grande demais.'); end if;
  update merger.salas set visto = now(), vista = coalesce(p_vista, vista), selecao = p_selecao, partes = case when p_tour_estado is not null and partes->'tour'->>'id' = p_tour then jsonb_set(partes, '{tour,estado}', p_tour_estado) else partes end where id = p_sala;
  return true;
end $$;
create function public.sala_pedir(p_sala text, p_sessao text) returns void language plpgsql security definer set search_path = '' as $$
declare s merger.salas := merger.sala_viva(p_sala); m merger.membros := merger.membro(p_sala, p_sessao); begin
  if s.condutor = m.id then return; end if;
  if s.condutor is null or s.visto < now() - interval '20 seconds' then perform merger.conduzir(p_sala, m.id);
  else perform merger.avisar(p_sala, jsonb_build_object('t', 'pedido', 'para', s.condutor, 'uid', m.id, 'nome', m.nome)); end if;
end $$;
create function public.sala_responder(p_sala text, p_sessao text, p_quem text, p_aceita boolean) returns void language plpgsql security definer set search_path = '' as $$
declare s merger.salas := merger.sala_viva(p_sala); begin
  if s.condutor is distinct from (merger.membro(p_sala, p_sessao)).id or not exists (select 1 from merger.membros where sala = p_sala and id = p_quem) then return; end if;
  if p_aceita then perform merger.conduzir(p_sala, p_quem); else perform merger.avisar(p_sala, jsonb_build_object('t', 'recusado', 'para', p_quem, 'motivo', 'O apresentador recusou o pedido para conduzir.')); end if;
end $$;
/* Quem criou a apresentação sempre pode voltar a conduzir. */
create function public.sala_retomar(p_sala text, p_sessao text) returns void language plpgsql security definer set search_path = '' as $$ declare s merger.salas := merger.sala_viva(p_sala); m merger.membros := merger.membro(p_sala, p_sessao); begin
  if m.anfitriao and s.condutor is distinct from m.id then perform merger.conduzir(p_sala, m.id); end if;
end $$;
/* Chamado por quem percebe que o condutor sumiu; só vale se ele parou mesmo de dar sinal. */
create function public.sala_vaga(p_sala text, p_sessao text) returns void language plpgsql security definer set search_path = '' as $$ declare s merger.salas := merger.sala_viva(p_sala); m merger.membros := merger.membro(p_sala, p_sessao); begin
  if s.condutor is null or s.condutor = m.id or s.visto > now() - interval '20 seconds' then return; end if;
  perform merger.aplicar(s); perform merger.conduzir(p_sala, case when m.anfitriao then m.id end);
end $$;
create function public.sala_encerrar(p_sala text, p_sessao text) returns void language plpgsql security definer set search_path = '' as $$ declare s merger.salas := merger.sala_viva(p_sala); begin
  if not (merger.membro(p_sala, p_sessao)).anfitriao then perform merger.erro(403, 'Só quem criou a apresentação pode encerrá-la.'); end if;
  perform merger.aplicar(s); perform merger.avisar(p_sala, '{"t":"fim","motivo":"A apresentação foi encerrada."}'); delete from merger.salas where id = p_sala;
end $$;
/* Modelo novo durante a apresentação: só quem conduz envia. */
create function public.sala_anexar(p_sala text, p_sessao text, p_arquivos jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$ declare s merger.salas := merger.sala_viva(p_sala); r jsonb; begin
  if s.condutor is distinct from (merger.membro(p_sala, p_sessao)).id then perform merger.erro(403, 'Só quem está conduzindo envia modelos aos participantes.'); end if;
  if (select count(*) from merger.sala_arquivos where sala = p_sala) > 140 then perform merger.erro(413, 'Muitos arquivos nesta apresentação.'); end if;
  r := merger.preparar(p_arquivos, auth.uid());
  insert into merger.sala_arquivos select p_sala, x.* from merger.ler_lista(p_arquivos) x on conflict do nothing;
  return r;
end $$;

-- Até a parte 3 liberar cada função, ninguém de fora chama nada.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as nome from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'merger' or (n.nspname = 'public' and p.proowner = current_user::regrole) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.nome);
  end loop;
end $$;
