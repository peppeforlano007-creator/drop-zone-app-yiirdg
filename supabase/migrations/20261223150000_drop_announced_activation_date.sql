-- Optional date the admin announces to customers for a drop that is not active yet.
-- Empty: the drop is still collecting interest ("Lascia il tuo interesse").
-- Set: customers see "Si attiva il <data>". It is only an announcement: the admin still activates the drop.
-- Additive and nullable, so published clients (which select explicit columns) are unaffected.
alter table public.drops add column if not exists announced_activation_date date;

comment on column public.drops.announced_activation_date is
  'Data di attivazione annunciata ai clienti (solo annuncio, non attiva il drop).';
