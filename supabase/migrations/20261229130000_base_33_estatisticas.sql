-- base_33: estatísticas de uso de cada link, para a aba Uso da dashboard: quem abriu (nome, e-mail da conta), tempo no tour, MB de modelos e as
-- chamadas (duração, participantes, MB, ligação direta, pela Central ou pelo servidor). Nada da conversa. Os números vêm do navegador de cada pessoa.
-- Saem sozinhas depois de 180 dias (dias_estatisticas em merger.config).
create table merger.uso_links (
  sessao text primary key check (sessao ~ '^[0-9a-f]{32}$'), link text not null, titulo text not null, dono uuid, criado timestamptz, uid uuid, email text, nome text,
  inicio timestamptz not null default now(), visto timestamptz not null default now(), baixado bigint not null default 0, guardado bigint not null default 0, tour int not null default 0);
create index on merger.uso_links (link); create index on merger.uso_links (visto); create index on merger.uso_links (uid, inicio);
create table merger.uso_chamadas (
  sessao text not null references merger.uso_links on delete cascade, n bigint not null, inicio timestamptz not null, visto timestamptz not null default now(), s int not null default 0, enviado bigint not null default 0, recebido bigint not null default 0,
  direta int not null default 0, central int not null default 0, servidor int not null default 0, pessoas int not null default 0, rtt int not null default 0, perda real not null default 0, camera boolean not null default false, primary key (sessao, n));
alter table merger.uso_links enable row level security; alter table merger.uso_chamadas enable row level security;
revoke all on merger.uso_links, merger.uso_chamadas from public, anon, authenticated;
insert into merger.config values ('dias_estatisticas', '180') on conflict (chave) do nothing;

/* Um número do navegador, dentro do aceitável. */
create function merger.medida(v jsonb, maximo bigint) returns bigint language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(v) = 'number' then least(greatest(round((v #>> '{}')::numeric), 0), maximo)::bigint else 0 end $$;

/* Cada aba tem um código próprio (p_sessao), que só ela conhece, e manda os totais até agora; repetir não soma de novo. */
create function public.registrar_uso(p_link text, p_sessao text, p_nome text default null, p_uso jsonb default '{}', p_chamadas jsonb default '[]') returns void language plpgsql security definer set search_path = '' as $$
declare quem uuid := auth.uid(); l merger.links; e text; nm text := nullif(left(trim(p_nome), 40), ''); c jsonb; k bigint; dur int; begin
  if quem is null then perform merger.erro(403, 'Entre para continuar.'); end if;
  if p_sessao is null or p_sessao !~ '^[0-9a-f]{32}$' then perform merger.erro(400, 'Sessão inválida.'); end if;
  if jsonb_typeof(p_uso) is distinct from 'object' or jsonb_typeof(p_chamadas) is distinct from 'array' or jsonb_array_length(p_chamadas) > 20 then perform merger.erro(400, 'Uso inválido.'); end if;
  select email into e from auth.users where id = quem and not coalesce(is_anonymous, false);
  if not exists (select 1 from merger.uso_links where sessao = p_sessao) then
    select * into l from merger.links where codigo = p_link and pronto and expira > now();
    if l.codigo is null or (select count(*) from merger.uso_links where uid = quem and inicio > now() - interval '1 day') >= 200 then return; end if;
    delete from merger.uso_links where visto < now() - make_interval(days => coalesce(merger.cfg('dias_estatisticas'), 180)::int);
    insert into merger.uso_links (sessao, link, titulo, dono, criado, uid, email, nome) values (p_sessao, l.codigo, l.titulo, l.dono, l.criado, quem, e, nm) on conflict do nothing;
  end if;
  update merger.uso_links u set visto = now(), nome = coalesce(nm, u.nome), uid = case when e is not null then quem else u.uid end, email = coalesce(e, u.email),
    baixado = greatest(u.baixado, merger.medida(p_uso -> 'baixado', 1000000000000)), guardado = greatest(u.guardado, merger.medida(p_uso -> 'guardado', 1000000000000)),
    tour = greatest(u.tour, least(merger.medida(p_uso -> 'tour', 604800), extract(epoch from now() - u.inicio)::bigint + 120)) where sessao = p_sessao and link = p_link;
  if not found then return; end if;
  for c in select * from jsonb_array_elements(p_chamadas) loop
    k := merger.medida(c -> 'n', 100000000000000); dur := merger.medida(c -> 's', 86400); continue when k = 0 or dur < 3;
    continue when not exists (select 1 from merger.uso_chamadas where sessao = p_sessao and n = k) and (select count(*) from merger.uso_chamadas where sessao = p_sessao) >= 100;
    insert into merger.uso_chamadas as x (sessao, n, inicio, s, enviado, recebido, direta, central, servidor, pessoas, rtt, perda, camera)
      values (p_sessao, k, now() - make_interval(secs => merger.medida(c -> 'ha', 604800)), dur, merger.medida(c -> 'enviado', 1000000000000), merger.medida(c -> 'recebido', 1000000000000), merger.medida(c -> 'direta', 86400), merger.medida(c -> 'central', 86400), merger.medida(c -> 'servidor', 86400),
        merger.medida(c -> 'pessoas', 100), merger.medida(c -> 'rtt', 60000), least(100, merger.medida(c -> 'perda10', 1000) / 10.0), coalesce(c -> 'camera' = 'true', false))
      on conflict (sessao, n) do update set visto = case when excluded.s > x.s then now() else x.visto end, s = greatest(x.s, excluded.s), enviado = greatest(x.enviado, excluded.enviado), recebido = greatest(x.recebido, excluded.recebido), direta = greatest(x.direta, excluded.direta), central = greatest(x.central, excluded.central),
        servidor = greatest(x.servidor, excluded.servidor), pessoas = greatest(x.pessoas, excluded.pessoas), rtt = excluded.rtt, perda = excluded.perda, camera = x.camera or excluded.camera;
  end loop;
end $$;

/* Só para a equipe. "p" junta as aberturas da mesma pessoa; o código da sessão não sai daqui. */
create function public.estatisticas(p_dias int default 30) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare d timestamptz := now() - make_interval(days => least(greatest(coalesce(p_dias, 30), 1), 365)); begin
  if not merger.eh_equipe() then perform merger.erro(403, 'Só a equipe vê as estatísticas.'); end if;
  return (with s as (select u.*, 'p' || left(md5(coalesce(u.uid::text, u.sessao)), 12) as p from merger.uso_links u where u.visto > d order by u.visto desc limit 3000)
    select jsonb_build_object('agora', now(), 'guarda_dias', coalesce(merger.cfg('dias_estatisticas'), 180), 'links', coalesce(jsonb_agg(x.j order by x.visto desc), '[]')) from (
      select max(s.visto) as visto, jsonb_build_object('codigo', s.link, 'titulo', coalesce((select l.titulo from merger.links l where l.codigo = s.link), (array_agg(s.titulo order by s.visto desc))[1]), 'criado', min(s.criado),
        'dono', coalesce((select email from auth.users where id = (array_agg(s.dono))[1]), '(conta apagada)'), 'expira', (select l.expira from merger.links l where l.codigo = s.link and l.expira > now()),
        'aberturas', jsonb_agg(jsonb_build_object('p', s.p, 'nome', s.nome, 'email', s.email, 'inicio', s.inicio, 'visto', s.visto, 'baixado', s.baixado, 'guardado', s.guardado, 'tour', s.tour) order by s.inicio),
        'chamadas', coalesce((select jsonb_agg(jsonb_build_object('p', z.p, 'nome', z.nome, 'email', z.email, 'inicio', c.inicio, 'fim', c.visto, 's', c.s, 'enviado', c.enviado, 'recebido', c.recebido, 'direta', c.direta, 'central', c.central, 'servidor', c.servidor, 'pessoas', c.pessoas, 'rtt', c.rtt, 'perda', c.perda, 'camera', c.camera) order by c.inicio)
          from merger.uso_chamadas c join s z on z.sessao = c.sessao where z.link = s.link), '[]')) as j from s group by s.link) x);
end $$;
revoke execute on function merger.medida(jsonb, bigint) from public, anon, authenticated;
do $$ declare f text; begin foreach f in array array['registrar_uso(text, text, text, jsonb, jsonb)', 'estatisticas(int)'] loop
  execute 'revoke execute on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop; end $$;
notify pgrst, 'reload schema';
