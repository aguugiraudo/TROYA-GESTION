-- Integración Servicios -> Troya Gestión (programación y cumplimiento)
-- Guarda qué renglón del sistema Servicios se programó en cada tarea de
-- servicio del Plan de turnos y en qué etapa (corte, plegado o soldadura).
-- Solo agrega columnas: no borra ni cambia datos. Se puede correr más de una vez.

alter table public.service_tasks
  add column if not exists servicio_renglon_id uuid,
  add column if not exists servicio_codigo text,
  add column if not exists etapa text;

create index if not exists service_tasks_servicio_renglon_idx
  on public.service_tasks (servicio_renglon_id);

notify pgrst, 'reload schema';
