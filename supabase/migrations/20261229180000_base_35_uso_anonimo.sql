-- base_35: as estatísticas de uso deixam de identificar quem participa. Saem o nome usado no tour, o e-mail e o identificador da conta, e o código da
-- sessão. Ficam, de cada abertura, data e hora, tempo, MB, qualidade, câmera e caminho da chamada, e se foi a do apresentador (quem criou o link).
-- Para os totais não contarem duas vezes, o resumo do código da aba fica só enquanto ela pode mandar mais dados: some 24 h depois do último aviso.
-- O que já estava gravado perde os mesmos campos. Não há volta.
alter table merger.uso_links add column id bigint generated always as identity, add column apresentador boolean not null default false, add column chave bytea;
update merger.uso_links set apresentador = coalesce(uid = dono, false), chave = case when visto > now() - interval '24 hours' then sha256(sessao::bytea) end where true;
alter table merger.uso_chamadas add column abertura bigint;
update merger.uso_chamadas c set abertura = u.id from merger.uso_links u where u.sessao = c.sessao;
alter table merger.uso_chamadas drop column sessao; -- leva junto a chave primária e a ligação antigas
alter table merger.uso_links drop column sessao, drop column uid, drop column email, drop column nome;
alter table merger.uso_links add primary key (id), add unique (chave);
alter table merger.uso_chamadas alter column abertura set not null, add primary key (abertura, n), add foreign key (abertura) references merger.uso_links on delete cascade;

create function merger.esquece_uso() returns void language sql security definer set search_path = '' as $$
  update merger.uso_links set chave = null where chave is not null and visto < now() - interval '24 hours';
  delete from merger.uso_links where visto < now() - make_interval(days => coalesce(merger.cfg('dias_estatisticas'), 180)::int) $$;

/* p_sessao evita contar duas vezes; p_nome é aceito das páginas antigas ainda abertas e descartado. Da conta, só se usa agora se é a de quem criou o link. */
create or replace function public.registrar_uso(p_link text, p_sessao text, p_nome text default null, p_uso jsonb default '{}', p_chamadas jsonb default '[]') returns void language plpgsql security definer set search_path = '' as $$
declare quem uuid := auth.uid(); l merger.links; k0 bytea; a bigint; c jsonb; k bigint; dur int; begin
  if quem is null then perform merger.erro(403, 'Entre para continuar.'); end if;
  if p_sessao is null or p_sessao !~ '^[0-9a-f]{32}$' then perform merger.erro(400, 'Sessão inválida.'); end if;
  if jsonb_typeof(p_uso) is distinct from 'object' or jsonb_typeof(p_chamadas) is distinct from 'array' or jsonb_array_length(p_chamadas) > 20 then perform merger.erro(400, 'Uso inválido.'); end if;
  k0 := sha256(p_sessao::bytea);
  if not exists (select 1 from merger.uso_links where chave = k0) then
    select * into l from merger.links where codigo = p_link and pronto and expira > now();
    if l.codigo is null or (select count(*) from merger.uso_links where link = p_link and inicio > now() - interval '1 day') >= 1000 then return; end if;
    perform merger.esquece_uso();
    insert into merger.uso_links (chave, link, titulo, dono, criado) values (k0, l.codigo, l.titulo, l.dono, l.criado) on conflict do nothing;
  end if;
  update merger.uso_links u set visto = now(), apresentador = u.apresentador or coalesce(u.dono = quem, false),
    baixado = greatest(u.baixado, merger.medida(p_uso -> 'baixado', 1000000000000)), guardado = greatest(u.guardado, merger.medida(p_uso -> 'guardado', 1000000000000)),
    tour = greatest(u.tour, least(merger.medida(p_uso -> 'tour', 604800), extract(epoch from now() - u.inicio)::bigint + 120)) where chave = k0 and link = p_link returning id into a;
  if a is null then return; end if;
  for c in select * from jsonb_array_elements(p_chamadas) loop
    k := merger.medida(c -> 'n', 100000000000000); dur := merger.medida(c -> 's', 86400); continue when k = 0 or dur < 3;
    continue when not exists (select 1 from merger.uso_chamadas where abertura = a and n = k) and (select count(*) from merger.uso_chamadas where abertura = a) >= 100;
    insert into merger.uso_chamadas as x (abertura, n, inicio, s, enviado, recebido, direta, central, servidor, pessoas, rtt, perda, camera)
      values (a, k, now() - make_interval(secs => merger.medida(c -> 'ha', 604800)), dur, merger.medida(c -> 'enviado', 1000000000000), merger.medida(c -> 'recebido', 1000000000000), merger.medida(c -> 'direta', 86400), merger.medida(c -> 'central', 86400), merger.medida(c -> 'servidor', 86400),
        merger.medida(c -> 'pessoas', 100), merger.medida(c -> 'rtt', 60000), least(100, merger.medida(c -> 'perda10', 1000) / 10.0), coalesce(c -> 'camera' = 'true', false))
      on conflict (abertura, n) do update set visto = case when excluded.s > x.s then now() else x.visto end, s = greatest(x.s, excluded.s), enviado = greatest(x.enviado, excluded.enviado), recebido = greatest(x.recebido, excluded.recebido), direta = greatest(x.direta, excluded.direta), central = greatest(x.central, excluded.central),
        servidor = greatest(x.servidor, excluded.servidor), pessoas = greatest(x.pessoas, excluded.pessoas), rtt = excluded.rtt, perda = excluded.perda, camera = x.camera or excluded.camera;
  end loop;
end $$;

/* Só para a equipe. "p" separa uma abertura da outra; as do apresentador ficam juntas. */
create or replace function public.estatisticas(p_dias int default 30) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare d timestamptz := now() - make_interval(days => least(greatest(coalesce(p_dias, 30), 1), 365)); begin
  if not merger.eh_equipe() then perform merger.erro(403, 'Só a equipe vê as estatísticas.'); end if;
  perform merger.esquece_uso();
  return (with s as (select u.*, case when u.apresentador then 'dono' else 'a' || u.id end as p from merger.uso_links u where u.visto > d order by u.visto desc limit 3000)
    select jsonb_build_object('agora', now(), 'guarda_dias', coalesce(merger.cfg('dias_estatisticas'), 180), 'links', coalesce(jsonb_agg(x.j order by x.visto desc), '[]')) from (
      select max(s.visto) as visto, jsonb_build_object('codigo', s.link, 'titulo', coalesce((select l.titulo from merger.links l where l.codigo = s.link), (array_agg(s.titulo order by s.visto desc))[1]), 'criado', min(s.criado),
        'dono', coalesce((select email from auth.users where id = (array_agg(s.dono))[1]), '(conta apagada)'), 'expira', (select l.expira from merger.links l where l.codigo = s.link and l.expira > now()),
        'aberturas', jsonb_agg(jsonb_build_object('p', s.p, 'apresentador', s.apresentador, 'inicio', s.inicio, 'visto', s.visto, 'baixado', s.baixado, 'guardado', s.guardado, 'tour', s.tour) order by s.inicio),
        'chamadas', coalesce((select jsonb_agg(jsonb_build_object('p', z.p, 'inicio', c.inicio, 'fim', c.visto, 's', c.s, 'enviado', c.enviado, 'recebido', c.recebido, 'direta', c.direta, 'central', c.central, 'servidor', c.servidor, 'pessoas', c.pessoas, 'rtt', c.rtt, 'perda', c.perda, 'camera', c.camera) order by c.inicio)
          from merger.uso_chamadas c join s z on z.id = c.abertura where z.link = s.link), '[]')) as j from s group by s.link) x);
end $$;
revoke execute on function merger.esquece_uso() from public, anon, authenticated;
notify pgrst, 'reload schema';
