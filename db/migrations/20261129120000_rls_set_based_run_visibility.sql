-- Лаб. 1, оптимізація за результатами профілювання: RLS-політики runs і run_tasks викликали
-- private.can_see_run(id) для КОЖНОГО рядка (SECURITY DEFINER-функцію планувальник не вбудовує), тож список запусків
-- менеджера коштував O(N) підзапитів: 1000 запусків — ~146 мс на запит проти ~18 мс в адміністратора (EXPLAIN ANALYZE:
-- Seq Scan on runs, Filter: private.can_see_run(id)).
-- Тепер видимість обчислюється ОДИН раз на запит як множина id (private.visible_run_ids()), а політика перевіряє
-- належність до неї (hashed SubPlan). Семантика та сама: admin — усі запуски; manager — де він менеджер запуску або
-- виконавець хоча б однієї задачі; vendor — як і раніше, лише через vendor_runs() і лише свої задачі.
-- Права перевіряють ті самі тести бази (tests/db/*-db.test.ts), що й до зміни.

create or replace function private.visible_run_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select r.id from public.runs as r
  where (select private.current_app_role()) = 'admin' or r.run_manager_id = (select auth.uid())
  union
  select t.run_id from public.run_tasks as t
  where t.assignee_id = (select auth.uid());
$$;

revoke execute on function private.visible_run_ids() from public, anon;
grant execute on function private.visible_run_ids() to authenticated;

alter policy runs_select_visible on public.runs
  using (
    (select auth.uid()) is not null
    and id in (select private.visible_run_ids())
    and (select private.current_app_role()) is distinct from 'vendor'
  );

alter policy run_tasks_select_visible on public.run_tasks
  using (
    (select auth.uid()) is not null
    and run_id in (select private.visible_run_ids())
    and ((select private.current_app_role()) is distinct from 'vendor' or assignee_id = (select auth.uid()))
  );

-- Список запусків сортується «від новіших» з пагінацією: індекс під order by created_at desc, id.
create index if not exists runs_created_at_id_idx on public.runs (created_at desc, id);
