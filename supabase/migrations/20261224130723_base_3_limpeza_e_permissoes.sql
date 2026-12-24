-- ---------------------------------------------------------------- classificações e IA
create function public.classificacoes() returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin perform merger.exige_equipe(); return (select coalesce(jsonb_object_agg(nome, itens), '{}') from merger.classificacoes); end $$;
create function public.salvar_classificacao(p_nome text, p_itens jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$ declare n text := left(trim(coalesce(p_nome, '')), 100); begin
  perform merger.exige_equipe();
  if n in ('', '__proto__') or (p_itens is not null and jsonb_typeof(p_itens) <> 'object') or octet_length(coalesce(p_itens::text, '')) > 2097152 then perform merger.erro(400, 'Classificação inválida.'); end if;
  if p_itens is null then delete from merger.classificacoes where nome = n;
  else
    if (select count(*) from merger.classificacoes where nome <> n) >= 200 then perform merger.erro(413, 'Já há 200 classificações salvas. Apague alguma antes.'); end if;
    insert into merger.classificacoes values (n, p_itens, auth.uid(), now()) on conflict (nome) do update set itens = excluded.itens, uid = excluded.uid, quando = now();
  end if;
  return public.classificacoes();
end $$;
/* Chamada pela função "ia" com a conta de quem pediu: confere a equipe e conta o uso. */
create function public.vez_da_ia() returns void language plpgsql security definer set search_path = '' as $$ declare u uuid := merger.exige_equipe(); begin
  delete from merger.uso_ia where quando < now() - interval '1 day';
  if (select count(*) from merger.uso_ia where quando > now() - interval '1 hour') >= merger.cfg('ia_por_hora') then perform merger.erro(429, 'Limite de pedidos de IA por hora atingido. Tente mais tarde.'); end if;
  insert into merger.uso_ia (uid) values (u);
end $$;

-- ---------------------------------------------------------------- limpeza
/* Apaga o que venceu e devolve os arquivos sem uso; o aplicativo os remove pelo Storage (a única forma de liberar o espaço). Roda a cada link criado. */
create function public.limpar() returns text[] language plpgsql security definer set search_path = '' as $$ declare s merger.salas; begin
  perform merger.exige_equipe();
  for s in select * from merger.salas where expira <= now() for update skip locked loop perform merger.aplicar(s); perform merger.avisar(s.id, '{"t":"fim","motivo":"O código da apresentação venceu (12 horas)."}'); delete from merger.salas where id = s.id; end loop;
  delete from merger.links where expira <= now() or (not pronto and criado < now() - interval '1 day');
  delete from merger.envios where criado < now() - interval '1 day';
  delete from merger.arquivos a where a.criado < now() - interval '1 hour' and not exists (select 1 from merger.link_arquivos f where f.sha = a.sha) and not exists (select 1 from merger.sala_arquivos f where f.sha = a.sha);
  delete from auth.users u where u.is_anonymous and u.created_at < now() - interval '60 days' and not exists (select 1 from merger.convites c where c.uid = u.id); -- visitantes antigos: ao voltar, ganham outra sessão
  return array(select o.name from storage.objects o where o.bucket_id = 'modelos' and merger.sem_uso(o.name) limit 1000);
end $$;
create function merger.pasta(nome text) returns text language sql immutable set search_path = '' as $$ select split_part(nome, '/', 1) || '/' || split_part(nome, '/', 2) $$;
create function merger.sem_uso(nome text) returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from merger.arquivos a where a.caminho = merger.pasta(nome)) and not exists (select 1 from merger.envios e where e.sha = split_part(nome, '/', 1) and e.id = split_part(nome, '/', 2)) $$;
create function merger.pode_enviar(nome text) returns boolean language sql stable security definer set search_path = '' as $$ select nome ~ '^[0-9a-f]{64}/[0-9a-f]{32}/\d{1,3}$' and exists (select 1 from merger.envios e where e.id = split_part(nome, '/', 2) and e.sha = split_part(nome, '/', 1) and e.uid = auth.uid() and e.criado > now() - interval '1 day') $$;
create function merger.pode_baixar(nome text) returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from merger.arquivos a where a.caminho = merger.pasta(nome) and merger.pode_ver(a.sha)) or merger.pode_enviar(nome) or (merger.eh_equipe() and merger.sem_uso(nome)) $$;
create function merger.na_sala(p_sala text) returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from merger.convites c join merger.salas s on s.id = c.sala where c.sala = p_sala and c.uid = auth.uid() and s.expira > now()) $$;
create function merger.canal_meu(topico text) returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from merger.membros m join merger.salas s on s.id = m.sala where topico = 'sala:' || m.sala || ':' || m.id and m.uid = auth.uid() and s.expira > now()) $$;

-- ---------------------------------------------------------------- Storage e Realtime
insert into storage.buckets (id, name, public, file_size_limit) values ('modelos', 'modelos', false, 41943040) on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;
create policy "merger: enviar partes autorizadas" on storage.objects for insert to authenticated with check (bucket_id = 'modelos' and merger.pode_enviar(name));
create policy "merger: baixar do link ou da sala" on storage.objects for select to authenticated using (bucket_id = 'modelos' and merger.pode_baixar(name));
create policy "merger: equipe remove sem uso" on storage.objects for delete to authenticated using (bucket_id = 'modelos' and merger.eh_equipe() and merger.sem_uso(name));

create policy "merger: ouvir a sala" on realtime.messages for select to authenticated using (extension in ('broadcast', 'presence') and split_part(realtime.topic(), ':', 1) = 'sala' and merger.na_sala(split_part(realtime.topic(), ':', 2)));
create policy "merger: falar no proprio canal" on realtime.messages for insert to authenticated with check ((extension = 'broadcast' and merger.canal_meu(realtime.topic())) or (extension = 'presence' and realtime.topic() ~ '^sala:[0-9a-f]{32}$' and merger.na_sala(split_part(realtime.topic(), ':', 2))));

-- ---------------------------------------------------------------- permissões
revoke execute on all functions in schema merger from public, anon, authenticated;
grant execute on function merger.eh_equipe(), merger.sem_uso(text), merger.pode_enviar(text), merger.pode_baixar(text), merger.na_sala(text), merger.canal_meu(text) to authenticated;
do $$ declare f text; begin
  foreach f in array array['minha_conta()', 'criar_link(text,jsonb,jsonb)', 'concluir_arquivo(text,text,int,boolean)', 'concluir_link(text,text)', 'abrir_link(text)', 'apagar_link(text,text)', 'arquivo(text)', 'comecar_apresentacao(text)', 'entrar_apresentacao(text,text)', 'sala_entrar(text,text,text,text)', 'sala_pessoas(text)', 'sala_sincronizar(text,text[])', 'sala_estado(text,text,jsonb)', 'sala_pulso(text,text,jsonb,jsonb,text,jsonb)', 'sala_pedir(text,text)', 'sala_responder(text,text,text,boolean)', 'sala_retomar(text,text)', 'sala_vaga(text,text)', 'sala_encerrar(text,text)', 'sala_anexar(text,text,jsonb)', 'classificacoes()', 'salvar_classificacao(text,jsonb)', 'vez_da_ia()', 'limpar()'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
notify pgrst, 'reload schema';
