-- Product format (book, guide, video, ...): drives the marketplace badge and cover mockup.
-- Additive: existing products become 'guide'.
-- Rollback: alter table public.products drop column if exists format;
alter table public.products
  add column if not exists format text not null default 'guide'
  check (format in ('book', 'guide', 'workbook', 'checklist', 'template', 'mini_course', 'video', 'audio', 'prompt_pack'));
