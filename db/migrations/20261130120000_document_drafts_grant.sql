-- Лаб. 2, виправлення 20261130100000: публічна обгортка request_document_draft (security invoker) викликає
-- private.request_document_draft, тож ролі authenticated потрібне право виконання приватної функції — як у
-- check_run_document і save_run_document. Без нього дія сторінки отримувала «permission denied» (знайшов
-- наскрізний тест у Azure; тест бази tests/db/document-drafts.test.ts тепер це перевіряє).
grant execute on function private.request_document_draft(uuid) to authenticated;

-- Як і для решти таблиць проєкту: службова роль (обслуговування, сид) має повний доступ до чернеток.
grant select, insert, update, delete on table public.document_drafts to service_role;
