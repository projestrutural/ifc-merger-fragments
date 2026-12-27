-- Ponte de voz: quando dois participantes do Tour virtual não conseguem se ligar diretamente, uma Central de imagens encaminha os pacotes
-- entre eles. Ela liga para fora (não abre porta no roteador) e não abre os pacotes: a voz segue cifrada de um navegador ao outro.
create table merger.pontes (
  id text primary key default merger.codigo(), link text not null references merger.links (codigo) on delete cascade, a text not null, b text not null,
  pediu uuid, computador uuid, lado_a jsonb not null default '[]', lado_b jsonb not null default '[]', pronta boolean not null default false, criado timestamptz not null default now());
create index on merger.pontes (criado); create index on merger.pontes (link);
alter table merger.pontes enable row level security; revoke all on merger.pontes from public, anon, authenticated;

/* Alguma Central ligada agora disse que a internet dela serve para a voz. */
create function merger.tem_ponte() returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from merger.computadores where andamento_em > now() - interval '45 seconds' and andamento -> 'voz' ->> 'serve' = 'true') $$;

/* De quem está no tour. Nulo: nenhuma Central pode ajudar agora. */
create function public.pedir_ponte(p_link text, p_a text, p_b text) returns text language plpgsql security definer set search_path = '' as $$ declare r text; begin
  if p_a is null or p_b is null or p_a !~ '^[a-z0-9]{4,20}$' or p_b !~ '^[a-z0-9]{4,20}$' or p_a = p_b then perform merger.erro(400, 'Pedido inválido.'); end if;
  if not coalesce(merger.no_tour('tour:' || p_link), false) then perform merger.erro(403, 'Você não está neste tour.'); end if;
  delete from merger.pontes where criado < now() - interval '1 hour';
  if not merger.tem_ponte() or (select count(*) from merger.pontes where link = p_link and criado > now() - interval '10 minutes') >= 40 or (select count(*) from merger.pontes) >= 300 then return null; end if;
  insert into merger.pontes (link, a, b, pediu) values (p_link, p_a, p_b, auth.uid()) returning id into r; return r;
end $$;

/* Os endereços de internet de um dos lados, para a Central abrir o caminho até ele. */
create function public.furar_ponte(p_id text, p_lado text, p_enderecos jsonb) returns void language plpgsql security definer set search_path = '' as $$ declare k merger.pontes; begin
  select * into k from merger.pontes where id = p_id and criado > now() - interval '2 minutes';
  if k.id is null or not coalesce(merger.no_tour('tour:' || k.link), false) then perform merger.erro(404, 'Essa ponte não existe mais.'); end if;
  if p_lado is null or p_lado not in ('a', 'b') or jsonb_typeof(p_enderecos) is distinct from 'array' or jsonb_array_length(p_enderecos) > 6 or exists (select 1 from jsonb_array_elements_text(p_enderecos) x where x !~ '^\d{1,3}(\.\d{1,3}){3}:\d{2,5}$') then perform merger.erro(400, 'Endereço inválido.'); end if;
  if p_lado = 'a' then update merger.pontes set lado_a = p_enderecos where id = p_id; else update merger.pontes set lado_b = p_enderecos where id = p_id; end if;
end $$;

/* Da Central: avisa as que abriu e recebe as novas (com `p_novas`) e os endereços das que está abrindo. `p_prontas`: [{"id", "a": ["ip:porta"], "b": [...]}]. */
create function public.pontes_de_voz(p_prontas jsonb, p_novas boolean) returns jsonb language plpgsql security definer set search_path = '' as $$ declare x jsonb; k merger.pontes; begin
  if not merger.eh_computador() then perform merger.erro(403, 'Esta conta não está autorizada a calcular imagens.'); end if;
  for x in select * from jsonb_array_elements(coalesce(p_prontas, '[]')) loop
    update merger.pontes set pronta = true where id = x ->> 'id' and computador = auth.uid() and not pronta returning * into k;
    if found then perform realtime.send(jsonb_build_object('id', k.id, 'a', k.a, 'b', k.b, 'ea', x -> 'a', 'eb', x -> 'b'), 'r', 'tour:' || k.link, true); end if;
  end loop;
  if p_novas then update merger.pontes set computador = auth.uid() where id in (select id from merger.pontes where computador is null and criado > now() - interval '40 seconds' order by criado limit 10 for update skip locked); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'a', lado_a, 'b', lado_b) order by criado) from merger.pontes where computador = auth.uid() and criado > now() - interval '1 minute'), '[]');
end $$;

/* A Central já fala com o servidor a cada 10 segundos: a resposta passa a dizer se há ponte esperando. A função da base_17 continua igual, por dentro. */
alter function public.informar_andamento(jsonb) set schema merger;
create function public.informar_andamento(p jsonb) returns jsonb language sql security definer set search_path = '' as $$
  select merger.informar_andamento(p) || jsonb_build_object('voz', exists (select 1 from merger.pontes where computador is null and criado > now() - interval '40 seconds')) $$;

revoke execute on function merger.tem_ponte(), merger.informar_andamento(jsonb), public.pedir_ponte(text, text, text), public.furar_ponte(text, text, jsonb), public.pontes_de_voz(jsonb, boolean), public.informar_andamento(jsonb) from public, anon, authenticated;
grant execute on function public.pedir_ponte(text, text, text), public.furar_ponte(text, text, jsonb), public.pontes_de_voz(jsonb, boolean), public.informar_andamento(jsonb) to authenticated;
notify pgrst, 'reload schema';
