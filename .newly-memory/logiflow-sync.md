---
name: logiflow-sync
description: How customers are sent to LogiFlow (store discount at the till) and its status
metadata:
  node_type: memory
  type: project
  originSessionId: ecf8f11c-2f9c-47aa-8486-887a7b85b8f5
  modified: 2026-12-21T10:25:35.716Z
---

Consumers are sent to LogiFlow (import-app-customer) from the server only: trigger z_enqueue_logiflow_customer on profiles → queue logiflow_customer_sync → edge function logiflow-sync (pg_cron every 2 min, batches of 200, retry with backoff). Run log: logiflow_sync_runs.
Status 19/12/2026: deployed; 4936 existing customers queued (backfill). It sends nothing until the user saves LOGIFLOW_IMPORT_KEY in the Supabase Function secrets.
Update 20/12/2026: LogiFlow accepts nameless customers too (empty name/surname). Trigger and function now send every consumer with a phone, including those who asked for deletion. Bulk resend of 6163: 31 batches, 1186 created, 0 linked, 4977 updated, 0 errors.
Update 21/12/2026: every profile edit (name, phone, email, pickup point), by the user or an admin, is sent IMMEDIATELY (the trigger starts logiflow-sync via pg_net, ~1 s); the 2-min cron stays for retries. Bulk resend: pause the cron (cron.alter_job active false), queue everyone with source 'bulk', call the function in a loop, re-enable the cron. The DB doesn't record which field changed (updated_at isn't updated).
**Why:** in-store discount at the till for app customers.
**How to apply:** once the key is saved, check logiflow_sync_runs and report created/linked/updated counts and missing data. ~1090 customers without a name are not sent.
