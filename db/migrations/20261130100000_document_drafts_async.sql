-- Лаб. 2: асинхронний розбір документа (Azure Service Bus + Azure Functions; шаблон Queue-Based Load Leveling).
-- Було (Лаб. 1): дія сторінки запуску чекала відповідь «моделі» в запиті користувача, нічого не зберігаючи.
-- Стало: дія створює чернетку (pending), текст іде в Blob Storage, повідомлення — у чергу; Function розбирає документ
-- і записує пропозицію значень у чернетку (ready / refused / unavailable). Людина, як і раніше, перевіряє значення
-- і зберігає їх save_run_document — чернетка лише тимчасово тримає пропозицію між двома кроками.
-- Чернетки видаляються після збереження значень і за таймером (purge_document_drafts) — довго не зберігаються.

-- ── 1. Роль фонового обробника (Azure Functions) ─────────────────────────────────────────────────────────────
-- Без прав на таблиці: лише дві функції нижче (принцип найменших прав). Логін-роль pw_worker отримує її членство
-- під час розгортання (db/migrate-cli.mjs).
create role document_worker nologin;
grant usage on schema public to document_worker;

-- ── 2. Чернетки ───────────────────────────────────────────────────────────────────────────────────────────────
create table public.document_drafts (
  id           uuid primary key default gen_random_uuid(),
  run_id       uuid not null references public.runs (id) on delete cascade,
  requested_by uuid not null references public.profiles (id) on delete cascade,
  status       text not null default 'pending'
               constraint document_drafts_status_check check (status in ('pending', 'ready', 'refused', 'unavailable')),
  -- Пропозиція значень (схема Draft, src/lib/ai/schema.ts) — лише для status = 'ready'.
  draft        jsonb constraint document_drafts_draft_check check (draft is null or jsonb_typeof(draft) = 'object'),
  model        text constraint document_drafts_model_check check (model is null or model ~ '^[A-Za-z0-9._:/-]{1,120}$'),
  created_at   timestamptz not null default now(),
  completed_at timestamptz,
  constraint document_drafts_ready_has_draft check ((status = 'ready') = (draft is not null))
);

comment on table public.document_drafts is
  'Тимчасова пропозиція значень документа від фонового розбору (Лаб. 2). Тексту документа тут немає.';

create index document_drafts_created_at_idx on public.document_drafts (created_at);

alter table public.document_drafts enable row level security;
revoke all on table public.document_drafts from anon, authenticated, document_worker;

-- Чернетку бачить лише той, хто її запросив; змінює — лише обробник через функцію.
grant select on table public.document_drafts to authenticated;
create policy document_drafts_select_own on public.document_drafts
  for select to authenticated
  using (requested_by = auth.uid());

-- ── 3. Створення чернетки (дія сторінки запуску) ──────────────────────────────────────────────────────────────
-- Ті самі права, що й для документа запуску (check_run_document: менеджер запуску чи адміністратор).
create or replace function private.request_document_draft(p_run_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  perform private.check_run_document(p_run_id);
  insert into public.document_drafts (run_id, requested_by) values (p_run_id, auth.uid()) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.request_document_draft(p_run_id uuid)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select private.request_document_draft(p_run_id);
$$;

revoke execute on function private.request_document_draft(uuid) from public;
revoke execute on function public.request_document_draft(uuid) from public, anon;
grant execute on function public.request_document_draft(uuid) to authenticated;

-- ── 4. Результат розбору (Azure Function) ─────────────────────────────────────────────────────────────────────
-- Записується лише в чернетку в стані pending: повторна доставка повідомлення (at-least-once у Service Bus)
-- не перезапише вже готовий результат — обробка ідемпотентна. Повертає true, якщо чернетку оновлено.
create or replace function private.complete_document_draft(p_id uuid, p_status text, p_draft jsonb, p_model text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated integer;
begin
  update public.document_drafts
     set status = p_status,
         draft = case when p_status = 'ready' then p_draft end,
         model = p_model,
         completed_at = now()
   where id = p_id and status = 'pending';
  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;

create or replace function public.complete_document_draft(p_id uuid, p_status text, p_draft jsonb, p_model text)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  select private.complete_document_draft(p_id, p_status, p_draft, p_model);
$$;

-- ── 5. Прибирання (таймер Azure Functions) ────────────────────────────────────────────────────────────────────
create or replace function private.purge_document_drafts(p_older_than interval)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  delete from public.document_drafts where created_at < now() - greatest(p_older_than, interval '10 minutes');
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

create or replace function public.purge_document_drafts(p_older_than interval default interval '1 day')
returns integer
language sql
security invoker
set search_path = ''
as $$
  select private.purge_document_drafts(p_older_than);
$$;

revoke execute on function private.complete_document_draft(uuid, text, jsonb, text), private.purge_document_drafts(interval) from public;
revoke execute on function public.complete_document_draft(uuid, text, jsonb, text), public.purge_document_drafts(interval) from public, anon, authenticated;
grant execute on function public.complete_document_draft(uuid, text, jsonb, text), public.purge_document_drafts(interval) to document_worker;
-- Wrapper — security invoker: обробнику потрібне право виклику private.*, а таблиць він не бачить.
grant usage on schema private to document_worker;
grant execute on function private.complete_document_draft(uuid, text, jsonb, text), private.purge_document_drafts(interval) to document_worker;

-- ── 6. Огляд для таймера: «застряглі» запуски (відкриті задачі без змін довше N днів) ─────────────────────────
create or replace function private.stale_runs(p_days integer)
returns table (run_id uuid, manager_id uuid, open_tasks integer, idle_days integer)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.run_manager_id, count(*) filter (where t.status <> 'done')::integer,
         extract(day from now() - greatest(r.created_at, coalesce(max(t.done_at), r.created_at)))::integer
    from public.runs r
    join public.run_tasks t on t.run_id = r.id
   where r.status <> 'completed'
   group by r.id, r.run_manager_id
  having count(*) filter (where t.status <> 'done') > 0
     and greatest(r.created_at, coalesce(max(t.done_at), r.created_at)) < now() - make_interval(days => greatest(p_days, 1))
   order by 4 desc
   limit 200;
$$;

create or replace function public.stale_runs(p_days integer default 7)
returns table (run_id uuid, manager_id uuid, open_tasks integer, idle_days integer)
language sql
stable
security invoker
set search_path = ''
as $$
  select * from private.stale_runs(p_days);
$$;

revoke execute on function private.stale_runs(integer) from public;
revoke execute on function public.stale_runs(integer) from public, anon, authenticated;
grant execute on function private.stale_runs(integer), public.stale_runs(integer) to document_worker;
