-- base_18: aba "Recursos Premium" da Central de imagens. Lista as contas e muda, conta a conta, o que cada uma pode: links e espaço, IFC no link,
-- Unreal Engine, imagens por e-mail, resolução das imagens e imagens sem marca d'água (novo). Só as contas autorizadas a calcular imagens
-- (merger.computadores) usam estas funções; cada mudança fica anotada em merger.premium_historico, com quem mudou e quando.
alter table merger.contas add column sem_marca boolean not null default false;
comment on column merger.contas.sem_marca is 'Premium: as imagens realistas saem sem a marca d''água da J B Dorr.';
create table merger.premium_historico (id bigserial primary key, quando timestamptz not null default now(), quem uuid, computador text, email text not null, mudanca jsonb not null);
create index on merger.premium_historico (email, quando desc);
alter table merger.premium_historico enable row level security; revoke all on merger.premium_historico from public, anon, authenticated;

create function merger.conta_premium(c merger.contas) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('email', c.email, 'criado', c.criado, 'equipe', exists (select 1 from merger.equipe e where e.uid = c.uid),
    'limite_links', c.limite_links, 'links_criados', c.links_criados, 'limite_mb', c.limite_mb, 'incluir_ifc', c.incluir_ifc, 'unreal', c.unreal, 'imagens', c.imagens,
    'imagens_largura', c.imagens_largura, 'imagens_prontas', c.imagens_prontas, 'sem_marca', c.sem_marca,
    'pedidos', (select count(*) from merger.pedidos p where p.uid = c.uid), 'ultimo_pedido', (select max(p.criado) from merger.pedidos p where p.uid = c.uid),
    'mudou', (select jsonb_build_object('quando', h.quando, 'computador', h.computador) from merger.premium_historico h where lower(h.email) = lower(c.email) order by h.quando desc limit 1)) $$;

/* As contas (as mais novas primeiro, até 300), filtradas pelo e-mail, e os valores que valem quando um campo da conta está vazio. */
create function public.premium_contas(p_busca text default '') returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a mudar recursos Premium.'); end if;
  return jsonb_build_object('padrao', jsonb_build_object('links', merger.cfg('links_por_conta'), 'mb_por_link', merger.cfg('mb_por_link'), 'largura', merger.cfg('imagens_largura'), 'imagens_gratis', coalesce(merger.cfg('imagens_gratis'), 0) = 1),
    'contas', coalesce((select jsonb_agg(merger.conta_premium(c) order by c.criado desc) from (select * from merger.contas c where c.email is not null and c.email ilike '%' || replace(replace(replace(coalesce(trim(p_busca), ''), '\', '\\'), '%', '\%'), '_', '\_') || '%' order by c.criado desc limit 300) c), '[]'));
end $$;

/* Muda só os campos enviados. Vazio (null) em limite_mb e imagens_largura volta ao valor padrão. */
create function public.premium_alterar(p_email text, p_campos jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c merger.contas; k text; ok text[] := array['limite_links', 'limite_mb', 'incluir_ifc', 'unreal', 'imagens', 'imagens_largura', 'sem_marca']; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a mudar recursos Premium.'); end if;
  if p_campos is null or jsonb_typeof(p_campos) <> 'object' or p_campos = '{}' then perform merger.erro(400, 'Nada para mudar.'); end if;
  for k in select jsonb_object_keys(p_campos) loop if not k = any (ok) then perform merger.erro(400, format('Campo desconhecido: %s.', k)); end if; end loop;
  for k in select unnest(array['incluir_ifc', 'unreal', 'imagens', 'sem_marca']) loop
    if p_campos ? k and jsonb_typeof(p_campos -> k) <> 'boolean' then perform merger.erro(400, format('%s deve ser sim ou não.', k)); end if; end loop;
  if p_campos ? 'limite_links' and (jsonb_typeof(p_campos -> 'limite_links') <> 'number' or (p_campos ->> 'limite_links')::numeric not between 0 and 100000 or (p_campos ->> 'limite_links')::numeric % 1 <> 0) then perform merger.erro(400, 'O total de links vai de 0 a 100000.'); end if;
  if p_campos ? 'limite_mb' and jsonb_typeof(p_campos -> 'limite_mb') <> 'null' and (jsonb_typeof(p_campos -> 'limite_mb') <> 'number' or (p_campos ->> 'limite_mb')::numeric not between 1 and 10000000 or (p_campos ->> 'limite_mb')::numeric % 1 <> 0) then perform merger.erro(400, 'O espaço vai de 1 a 10000000 MB, ou fica vazio.'); end if;
  if p_campos ? 'imagens_largura' and jsonb_typeof(p_campos -> 'imagens_largura') <> 'null' and (jsonb_typeof(p_campos -> 'imagens_largura') <> 'number' or (p_campos ->> 'imagens_largura')::numeric not between 640 and 3840 or (p_campos ->> 'imagens_largura')::numeric % 1 <> 0) then perform merger.erro(400, 'A largura das imagens vai de 640 a 3840 pixels, ou fica vazia.'); end if;
  update merger.contas set
    limite_links = case when p_campos ? 'limite_links' then (p_campos ->> 'limite_links')::int else limite_links end,
    limite_mb = case when p_campos ? 'limite_mb' then (p_campos ->> 'limite_mb')::int else limite_mb end,
    incluir_ifc = case when p_campos ? 'incluir_ifc' then (p_campos ->> 'incluir_ifc')::boolean else incluir_ifc end,
    unreal = case when p_campos ? 'unreal' then (p_campos ->> 'unreal')::boolean else unreal end,
    imagens = case when p_campos ? 'imagens' then (p_campos ->> 'imagens')::boolean else imagens end,
    imagens_largura = case when p_campos ? 'imagens_largura' then (p_campos ->> 'imagens_largura')::int else imagens_largura end,
    sem_marca = case when p_campos ? 'sem_marca' then (p_campos ->> 'sem_marca')::boolean else sem_marca end
    where lower(email) = lower(trim(p_email)) returning * into c;
  if c.uid is null then perform merger.erro(404, format('Não há conta com o e-mail %s.', p_email)); end if;
  insert into merger.premium_historico (quem, computador, email, mudanca) values (auth.uid(), (select nome from merger.computadores where uid = auth.uid()), c.email, p_campos);
  return merger.conta_premium(c);
end $$;

/* As últimas mudanças, de uma conta ou de todas. */
create function public.premium_historico(p_email text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a mudar recursos Premium.'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('quando', h.quando, 'computador', h.computador, 'email', h.email, 'mudanca', h.mudanca) order by h.quando desc)
    from (select * from merger.premium_historico h where p_email is null or lower(h.email) = lower(trim(p_email)) order by h.quando desc limit 100) h), '[]');
end $$;

/* Para a Central, ao calcular um pedido: os recursos Premium de quem pediu que mudam o cálculo. */
create function public.recursos_do_pedido(p_id text) returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  return jsonb_build_object('sem_marca', coalesce((select c.sem_marca from merger.pedidos p join merger.contas c on c.uid = p.uid where p.id = p_id), false));
end $$;

revoke execute on function merger.conta_premium(merger.contas) from public, anon, authenticated;
revoke execute on function public.premium_contas(text), public.premium_alterar(text, jsonb), public.premium_historico(text), public.recursos_do_pedido(text) from public, anon;
grant execute on function public.premium_contas(text), public.premium_alterar(text, jsonb), public.premium_historico(text), public.recursos_do_pedido(text) to authenticated;
