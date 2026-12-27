-- base_25: o micro-ônibus do Tour virtual com a marca de quem apresenta. Cada conta guarda um logotipo e a imagem que cobre o veículo.
-- As imagens ficam em uma pasta pública, de nome sorteado, porque quem assiste à visita também precisa vê-las; quem desenha é a função "onibus".
insert into merger.config (chave, valor) values ('onibus_por_mes', '10'), ('onibus_por_dia_total', '60') on conflict (chave) do nothing;
insert into storage.buckets (id, name, public, file_size_limit) values ('onibus', 'onibus', true, 4194304) on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit;

create table merger.onibus (uid uuid primary key references auth.users on delete cascade, pasta uuid not null unique default gen_random_uuid(), logo text, pintura text, cores text[] not null default '{}', ia boolean not null default false, alterado timestamptz not null default now());
create table merger.uso_onibus (uid uuid not null references auth.users on delete cascade, quando timestamptz not null default now());
create index uso_onibus_quando on merger.uso_onibus (quando);
alter table merger.onibus enable row level security; alter table merger.uso_onibus enable row level security; revoke all on merger.onibus, merger.uso_onibus from public, anon, authenticated;

create function merger.minha_pasta_onibus(nome text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from merger.onibus o where o.uid = auth.uid() and split_part(nome, '/', 1) = o.pasta::text) and nome ~ '^[0-9a-f-]{36}/[a-z0-9-]{1,40}\.(png|jpg)$' $$;
create function merger.cabe_no_onibus(nome text) returns boolean language sql stable security definer set search_path = '' as $$
  select merger.minha_pasta_onibus(nome) and (select count(*) from storage.objects o where o.bucket_id = 'onibus' and o.name like split_part(nome, '/', 1) || '/%') < 16 $$;
create policy "merger: guardar a marca do onibus" on storage.objects for insert to authenticated with check (bucket_id = 'onibus' and merger.cabe_no_onibus(name));
create policy "merger: ver a marca do onibus" on storage.objects for select to authenticated using (bucket_id = 'onibus' and merger.minha_pasta_onibus(name));
create policy "merger: apagar a marca do onibus" on storage.objects for delete to authenticated using (bucket_id = 'onibus' and merger.minha_pasta_onibus(name));

/* O que esta conta tem guardado e quantos desenhos da IA ainda pode pedir nos próximos 30 dias (null = sem limite). */
create function public.meu_onibus() returns jsonb language plpgsql security definer set search_path = '' as $$ declare quem uuid := merger.exige_conta(); begin
  return jsonb_build_object('salvo', (select jsonb_build_object('logo', o.logo, 'pintura', o.pintura, 'cores', to_jsonb(o.cores), 'ia', o.ia) from merger.onibus o where o.uid = quem and o.pintura is not null),
    'restam', case when not merger.eh_equipe() then greatest(0, merger.cfg('onibus_por_mes') - (select count(*) from merger.uso_onibus where uid = quem and quando > now() - interval '30 days')) end);
end $$;
/* Pasta em que esta conta envia as duas imagens, e o que já sobrou nela. */
create function public.preparar_onibus() returns jsonb language plpgsql security definer set search_path = '' as $$ declare quem uuid := merger.exige_conta(); o merger.onibus; begin
  insert into merger.onibus (uid) values (quem) on conflict (uid) do nothing; select * into o from merger.onibus where uid = quem;
  -- As últimas pinturas ficam: um link já enviado pode mostrar o veículo como ele estava.
  return jsonb_build_object('pasta', o.pasta, 'lixo', (select coalesce(jsonb_agg(x.name), '[]') from (select s.name from storage.objects s where s.bucket_id = 'onibus' and s.name like o.pasta || '/%' and s.name is distinct from o.logo and s.name is distinct from o.pintura order by s.created_at desc offset 6) x));
end $$;
create function public.guardar_onibus(p_logo text, p_pintura text, p_cores text[], p_ia boolean) returns jsonb language plpgsql security definer set search_path = '' as $$ declare quem uuid := merger.exige_conta(); begin
  if not (coalesce(merger.minha_pasta_onibus(p_logo), false) and coalesce(merger.minha_pasta_onibus(p_pintura), false) and p_logo like '%.png' and p_pintura like '%.jpg') then perform merger.erro(400, 'Imagem inválida.'); end if;
  if (select count(*) from storage.objects where bucket_id = 'onibus' and name in (p_logo, p_pintura)) <> 2 then perform merger.erro(409, 'As imagens não chegaram inteiras. Tente de novo.'); end if;
  if coalesce(cardinality(p_cores), 0) > 6 or exists (select 1 from unnest(p_cores) c where c is null or c !~ '^#[0-9a-f]{6}$') then perform merger.erro(400, 'Cores inválidas.'); end if;
  update merger.onibus set logo = p_logo, pintura = p_pintura, cores = coalesce(p_cores, '{}'), ia = coalesce(p_ia, false), alterado = now() where uid = quem; return public.meu_onibus();
end $$;
/* Esquece a marca e devolve os arquivos, que o aplicativo apaga pelo Storage. */
create function public.apagar_onibus() returns jsonb language plpgsql security definer set search_path = '' as $$ declare quem uuid := merger.exige_conta(); p uuid; begin
  update merger.onibus set logo = null, pintura = null, cores = '{}', ia = false, alterado = now() where uid = quem returning pasta into p;
  return (select coalesce(jsonb_agg(s.name), '[]') from storage.objects s where s.bucket_id = 'onibus' and s.name like p || '/%');
end $$;
/* Chamada pela função "onibus" com a sessão de quem pediu: cada desenho da IA custa, então conta por conta e no total do dia. */
create function public.vez_do_onibus() returns void language plpgsql security definer set search_path = '' as $$ declare quem uuid := merger.exige_conta(); begin
  perform pg_advisory_xact_lock(hashtext('onibus')); delete from merger.uso_onibus where quando < now() - interval '31 days';
  if not merger.eh_equipe() and (select count(*) from merger.uso_onibus where uid = quem and quando > now() - interval '30 days') >= merger.cfg('onibus_por_mes') then perform merger.erro(429, format('Sua conta já pediu os %s desenhos com IA dos últimos 30 dias.', merger.cfg('onibus_por_mes'))); end if;
  if (select count(*) from merger.uso_onibus where quando > now() - interval '1 day') >= merger.cfg('onibus_por_dia_total') then perform merger.erro(429, 'O limite de desenhos com IA de hoje foi atingido. Tente amanhã.'); end if;
  insert into merger.uso_onibus (uid) values (quem);
end $$;

revoke execute on function merger.minha_pasta_onibus(text), merger.cabe_no_onibus(text) from public, anon, authenticated;
grant execute on function merger.minha_pasta_onibus(text), merger.cabe_no_onibus(text) to authenticated;
do $$ declare f text; begin foreach f in array array['meu_onibus()', 'preparar_onibus()', 'guardar_onibus(text, text, text[], boolean)', 'apagar_onibus()', 'vez_do_onibus()'] loop
  execute 'revoke execute on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop; end $$;
notify pgrst, 'reload schema';
