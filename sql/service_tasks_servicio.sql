-- Integración Servicios -> Troya Gestión (etapa 1: programación)
-- Guarda qué renglón del sistema Servicios se programó en cada tarea de
-- servicio del Plan de turnos. Se puede correr más de una vez.

alter table public.service_tasks
  add column if not exists servicio_renglon_id uuid,
  add column if not exists servicio_codigo text;

create index if not exists service_tasks_servicio_renglon_idx
  on public.service_tasks (servicio_renglon_id);

notify pgrst, 'reload schema';
