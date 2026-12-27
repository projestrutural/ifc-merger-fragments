-- base_23: toda conta com e-mail @projestrutural.com.br entra na equipe sozinha, assim que o e-mail for confirmado
-- (sem a confirmação, qualquer pessoa poderia se cadastrar com um endereço do domínio que não é dela).
create function merger.equipe_do_dominio() returns trigger language plpgsql security definer set search_path = '' as $$ begin
  if new.email_confirmed_at is not null and lower(coalesce(new.email, '')) like '%@projestrutural.com.br' and not coalesce(new.is_anonymous, false) then
    insert into merger.equipe (uid, nome) values (new.id, split_part(new.email, '@', 1)) on conflict (uid) do nothing;
  end if;
  return new;
end $$;
revoke execute on function merger.equipe_do_dominio() from public, anon, authenticated;
create trigger merger_equipe_do_dominio after insert or update of email, email_confirmed_at on auth.users for each row execute function merger.equipe_do_dominio();
