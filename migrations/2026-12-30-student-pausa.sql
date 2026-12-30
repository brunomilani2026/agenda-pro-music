-- Pausa de aluno (cobrança suspensa com previsão de volta).
alter table public.student add column if not exists paused_until date, add column if not exists pause_note text;
