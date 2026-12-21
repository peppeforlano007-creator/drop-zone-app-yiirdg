-- Ogni 5 minuti riprende i drop chiusi rimasti a metà (vedi finalize_drop_completion).
SELECT cron.schedule('resume-unfinished-drops', '*/5 * * * *', 'SELECT public.resume_unfinished_drops();');
