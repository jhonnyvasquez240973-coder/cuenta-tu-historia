-- Buzón de pruebas: une el formulario y el panel de demostración entre equipos distintos.
-- Cómo usarlo: en Supabase abre SQL Editor, pega TODO este archivo y presiona Run.
-- El resultado muestra la CLAVE DEL PANEL una sola vez. Si la pierdes, vuelve a ejecutarlo: entrega otra y no borra mensajes.
-- Solo para datos inventados. Los mensajes se eliminan a los 30 días.

create schema if not exists buzon;
revoke all on schema buzon from public;

create table if not exists buzon.entradas (
  id bigint generated always as identity primary key,
  envio uuid not null unique,
  datos jsonb not null,
  creado_en timestamptz not null default now()
);
create table if not exists buzon.acceso (
  id int primary key check (id = 1),
  huella text not null
);
alter table buzon.entradas enable row level security;
alter table buzon.acceso enable row level security;

-- La usa el formulario: solo permite dejar un mensaje, nunca leer.
create or replace function public.buzon_enviar(envio uuid, datos jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  previo jsonb;
begin
  -- De a uno: así el número de orden siempre crece y el panel no se salta ninguno.
  perform pg_catalog.pg_advisory_xact_lock(240973);
  select e.datos into previo from buzon.entradas e where e.envio = buzon_enviar.envio;
  if found then
    return pg_catalog.jsonb_build_object('codigo', previo ->> 'codigo');
  end if;
  if envio is null or datos is null
     or coalesce(datos ->> 'tipo', '') not in ('historia', 'eliminacion')
     or coalesce(datos ->> 'codigo', '') !~ '^[A-Z0-9-]{4,30}$'
     or pg_catalog.octet_length(datos::text) > 60000 then
    raise sqlstate 'PT400' using message = 'Mensaje no válido';
  end if;
  if (select count(*) from buzon.entradas e where e.creado_en > now() - interval '10 minutes') >= 100
     or (select count(*) from buzon.entradas) >= 2000 then
    raise sqlstate 'PT429' using message = 'Buzón de pruebas lleno';
  end if;
  delete from buzon.entradas e where e.creado_en < now() - interval '30 days';
  insert into buzon.entradas (envio, datos) values (buzon_enviar.envio, buzon_enviar.datos);
  return pg_catalog.jsonb_build_object('codigo', datos ->> 'codigo');
end $$;

-- La usa el panel: sin la clave no entrega nada.
create or replace function public.buzon_leer(clave text, desde bigint default 0)
returns table (id bigint, envio uuid, datos jsonb, creado_en timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from buzon.acceso a
                 where a.huella = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(buzon_leer.clave, 'UTF8')), 'hex')) then
    raise sqlstate 'PT403' using message = 'Clave incorrecta';
  end if;
  return query select e.id, e.envio, e.datos, e.creado_en from buzon.entradas e
    where e.id > buzon_leer.desde and e.creado_en > now() - interval '30 days' order by e.id limit 200;
end $$;

revoke all on function public.buzon_enviar(uuid, jsonb) from public;
revoke all on function public.buzon_leer(text, bigint) from public;
grant execute on function public.buzon_enviar(uuid, jsonb) to anon;
grant execute on function public.buzon_leer(text, bigint) to anon;
notify pgrst, 'reload schema';

with nueva as (
  select replace(gen_random_uuid()::text, '-', '') as clave
), guardada as (
  insert into buzon.acceso (id, huella)
  select 1, encode(sha256(convert_to(clave, 'UTF8')), 'hex') from nueva
  on conflict (id) do update set huella = excluded.huella
  returning id
)
select clave as "CLAVE DEL PANEL (guárdala, se muestra una vez)" from nueva, guardada;
