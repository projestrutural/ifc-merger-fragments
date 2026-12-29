-- base_36: a Dashboard avisa quando um limite do plano gratuito está perto, e quando algo foi recusado por ter passado de um deles.
-- As recusas chegam somadas por hora, sem dizer de quem: só onde foi, por que e quantas vezes. Saem sozinhas depois de 90 dias.
create table merger.recusas (hora timestamptz not null, origem text not null, onde text not null, motivo text not null, vezes int not null default 1, ultima timestamptz not null default now(), primary key (hora, origem, onde, motivo));
alter table merger.recusas enable row level security; revoke all on merger.recusas from public, anon, authenticated;

/* p_itens: [{"onde": "envio", "motivo": "cota", "n": 1, "ha": 12}], com "ha" em segundos: se o servidor recusava tudo, o aviso só chega depois. */
create function public.registrar_recusas(p_itens jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare i jsonb; t timestamptz; begin
  if auth.uid() is null then perform merger.erro(403, 'Entre para continuar.'); end if;
  if jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) > 20 then perform merger.erro(400, 'Recusas inválidas.'); end if;
  delete from merger.recusas where ultima < now() - interval '90 days';
  for i in select * from jsonb_array_elements(p_itens) loop
    continue when coalesce(i ->> 'onde', '') not in ('envio', 'download', 'conta', 'dados', 'ia', 'ao_vivo') or coalesce(i ->> 'motivo', '') not in ('cota', 'taxa', 'tamanho');
    t := now() - make_interval(secs => merger.medida(i -> 'ha', 2592000));
    insert into merger.recusas as r (hora, origem, onde, motivo, vezes, ultima) values (date_trunc('hour', t), case when merger.eh_equipe() and i ->> 'origem' = 'central' then 'central' else 'aplicativo' end, i ->> 'onde', i ->> 'motivo', greatest(1, merger.medida(i -> 'n', 100)), t)
      on conflict (hora, origem, onde, motivo) do update set vezes = least(r.vezes + excluded.vezes, 100000), ultima = greatest(r.ultima, excluded.ultima);
  end loop;
end $$;

/* Só para a equipe. O tráfego é uma parte do total: modelos dos links, chamadas que passaram pelo servidor e cenas baixadas pela Central. */
create function public.limites_gratis() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare d timestamptz := now() - interval '30 days'; begin
  if not merger.eh_equipe() then perform merger.erro(403, 'Só a equipe vê os limites.'); end if;
  return jsonb_build_object('agora', now(), 'banco', pg_database_size(current_database()),
    'arquivos', (select coalesce(sum((o.metadata ->> 'size')::bigint), 0) from storage.objects o),
    'ativos', (select count(*) from auth.users where last_sign_in_at > d),
    'trafego', (select coalesce(sum(baixado), 0) from merger.uso_links where visto > d) + (select coalesce(sum(recebido * servidor / nullif(direta + central + servidor, 0)), 0)::bigint from merger.uso_chamadas where inicio > d)
      + (select coalesce(sum(tamanho), 0) from merger.pedidos where criado > d and estado = 'pronto'),
    'recusas', (select coalesce(jsonb_agg(jsonb_build_object('origem', x.origem, 'onde', x.onde, 'motivo', x.motivo, 'vezes', x.vezes, 'ultima', x.ultima) order by x.ultima desc), '[]')
      from (select origem, onde, motivo, sum(vezes)::int as vezes, max(ultima) as ultima from merger.recusas where ultima > d group by 1, 2, 3) x));
end $$;
revoke execute on function public.registrar_recusas(jsonb), public.limites_gratis() from public, anon; grant execute on function public.registrar_recusas(jsonb), public.limites_gratis() to authenticated;
notify pgrst, 'reload schema';
