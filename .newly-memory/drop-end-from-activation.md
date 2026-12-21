---
name: drop-end-from-activation
description: "Drop duration (app_settings drop_duration_days) counts from first activation, via server trigger"
metadata:
  node_type: memory
  type: project
  originSessionId: ecf8f11c-2f9c-47aa-8486-887a7b85b8f5
  modified: 2026-12-21T15:46:19.525Z
---

Dal 21/12 la fine del drop viene calcolata alla PRIMA attivazione: il trigger a_drop_end_on_activation su drops (funzione set_drop_end_on_activation) imposta end_time = now() + drop_duration_days (1-30, default 5) e start_time = now() quando lo stato passa ad 'active' con activated_at nullo. Se un drop viene riattivato dopo una disattivazione, mantiene la fine originale.

**Why:** il titolare vuole che i giorni di durata partano dall'attivazione, non dalla creazione. Prima end_time era fissato alla creazione e non veniva mai ricalcolato.
**How to apply:** non ricalcolare end_time nel client. Il trigger vale anche per le versioni admin già pubblicate.
