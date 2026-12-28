-- base_29: "Tentar de novo" na dashboard. Um pedido que falhou volta para a fila pela equipe, não só por uma Central.
-- Para isso a cena de quem falhou fica 7 dias na nuvem: antes, a primeira Central que olhava a fila a apagava. A dos cancelados continua saindo logo.
do $do$ declare f text := pg_get_functiondef('public.pegar_imagens(boolean)'::regprocedure); de text := $x$q.id = split_part(o.name, '/', 1) and q.estado in ('enviando', 'fila', 'fazendo'))$x$; begin
  if (length(f) - length(replace(f, de, ''))) / length(de) <> 1 then raise exception 'pegar_imagens mudou: confira a base_29'; end if;
  execute replace(f, de, $x$q.id = split_part(o.name, '/', 1) and (q.estado in ('enviando', 'fila', 'fazendo') or (merger.pode_tentar(q) and q.fim > now() - interval '7 days')))$x$); end $do$;
create function merger.pode_tentar(p merger.pedidos) returns boolean language sql immutable set search_path = '' as $$ select p.estado = 'falhou' and coalesce(p.erro, '') not like 'Cancelado%' $$;
create function merger.tem_cena(p_id text) returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from storage.objects where bucket_id = 'imagens' and name = p_id || '/cena') $$;
revoke execute on function merger.pode_tentar(merger.pedidos), merger.tem_cena(text) from public, anon, authenticated;

create or replace function merger.pedido_celular(p merger.pedidos) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'titulo', p.titulo, 'email', p.email, 'estado', p.estado, 'vistas', p.vistas, 'largura', p.largura, 'criado', p.criado, 'inicio', p.inicio,
    'fim', p.fim, 'tentativas', p.tentativas, 'erro', p.erro, 'computador', (select c.nome from merger.computadores c where c.uid = p.computador), 'refaz', merger.pode_tentar(p) and merger.tem_cena(p.id)) $$;

create function public.tentar_imagens(p_id text) returns boolean language plpgsql security definer set search_path = '' as $$ declare q merger.pedidos; begin
  perform merger.exige_equipe_ou_computador();
  select * into q from merger.pedidos where id = p_id for update;
  if q.id is null then perform merger.erro(404, 'Este pedido já saiu da lista.'); end if;
  if q.estado <> 'falhou' then return false; end if;  -- outra pessoa já tentou de novo
  if not merger.pode_tentar(q) then perform merger.erro(409, 'Este pedido foi cancelado. Envie as imagens de novo pelo Tour virtual.'); end if;
  if not merger.tem_cena(q.id) then perform merger.erro(409, 'O modelo deste pedido já saiu da nuvem. Envie as imagens de novo pelo Tour virtual.'); end if;
  update merger.pedidos set estado = 'fila', tentativas = 0, erro = null, inicio = null, fim = null, desistiram = '{}' where id = p_id;
  return true; end $$;
revoke execute on function public.tentar_imagens(text) from public, anon; grant execute on function public.tentar_imagens(text) to authenticated;
