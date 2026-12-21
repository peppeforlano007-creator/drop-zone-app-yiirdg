---
name: drop-completion
description: How a drop is closed (SQL finalize in batches + cron resume) and the Andria repair of 21/12/2026
metadata:
  node_type: memory
  type: project
  originSessionId: ecf8f11c-2f9c-47aa-8486-887a7b85b8f5
  modified: 2026-12-21T08:19:38.881Z
---

Drop closing is done by SQL `finalize_drop_completion(drop, 400)`. It runs in batches, can be rerun safely without duplicates, and never touches loyalty points (those are earned at pickup).
- The edge function capture-drop-payments (v47) just loops over it.
- Closing an active drop early requires an admin. An already-expired drop can be completed by anyone.
- The cron `resume-unfinished-drops`, every 5 minutes, picks up drops closed within the last 7 days that were left halfway.

On 21/12/2026 DROP CITTÀ DI ANDRIA was left halfway by the old function: 387 bookings were still active, with no order and no notifications. Repaired: 943 confirmed at 50% plus loyalty, 1 order with 943 lines, 158 notifications.
- Correct net €18,164.24, gross €36,674.57.
- €19,300 is the booked value that set the discount.
- The other 19 completed drops were fine.

The Excel export fix (Valore Totale = gross, a warning when bookings are unconfirmed, pagination past 1000 rows) reaches the app only with the next published version.
**Why:** the old sequential function was cut off on large drops.
**How to apply:** for a drop with wrong totals, check for active bookings or bookings without order_items and run finalize_drop_completion.

Server-side Excel export (21/12/2026): edge function export-drop-excel, opened by a temporary link `?t=<token>`. The token is created via SQL in drop_export_links (expiry plus a maximum number of downloads). The file has every column (SKU, lot, EAN, ASIN…) with no row limit. Useful when the app's export is broken or too slow.
The supplier's cost: the import (app/admin/create-list.tsx) reads only sku, lotto, nome, descrizione, immagini, prezzo, taglia, colore, condizione, categoria, brand and stock. A "costo" column in the supplier file is discarded and is not in the database.
