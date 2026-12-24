-- Tour virtual em conjunto: quem abriu o mesmo link vê os outros e conversa. Tudo passa só pelo Realtime; nada é gravado.
-- Canal privado "tour:<link>": entra quem abriu o link (acessos) ou está na apresentação dele (convites), enquanto o link valer.
create function merger.no_tour(topico text) returns boolean language sql stable security definer set search_path = '' as $$
  select topico ~ '^tour:[0-9a-f]{32}$' and exists (select 1 from merger.links l where l.codigo = split_part(topico, ':', 2) and l.pronto and l.expira > now()
    and (exists (select 1 from merger.acessos a where a.link = l.codigo and a.uid = auth.uid())
      or exists (select 1 from merger.convites c join merger.salas s on s.id = c.sala where s.link = l.codigo and c.uid = auth.uid() and s.expira > now()))) $$;
revoke execute on function merger.no_tour(text) from public, anon;
grant execute on function merger.no_tour(text) to authenticated;
create policy "merger: ouvir o tour" on realtime.messages for select to authenticated using (extension in ('broadcast', 'presence') and merger.no_tour(realtime.topic()));
create policy "merger: falar no tour" on realtime.messages for insert to authenticated with check (extension in ('broadcast', 'presence') and merger.no_tour(realtime.topic()));
