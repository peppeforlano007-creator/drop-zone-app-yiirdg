---
name: overfunded-products-count
description: "Drop oltre soglia mostrano \"+€ max\" e \"N prodotti ordinati\" (card + header feed), RPC get_drop_order_counts"
metadata:
  node_type: memory
  type: project
  originSessionId: ecf8f11c-2f9c-47aa-8486-887a7b85b8f5
  modified: 2026-12-23T15:56:38.880Z
---

Dal 23/12, sui drop oltre max_reservation_value (attivi e terminati) l'app non mostra il valore reale. Mostra "+€ <soglia>" in verde e "N prodotti ordinati" (prenotazioni non annullate). Vale in DropCard e nell'header del feed (drop-details).
Il conteggio arriva dalla RPC get_drop_order_counts (security definer, restituisce solo i numeri, applicata in produzione). Lato app è in hooks/useDropOrderCount.ts. Esce con la 2.8.17, non pubblicata.
Non è stato verificato sul dispositivo perché il simulatore non ha fatto l'accesso.

**Why:** la richiesta era nascondere il valore reale oltre soglia e mostrare il volume degli ordini.
**How to apply:** i client pubblicati non sono toccati. Prima di pubblicare, controllare a vista con un account vero.
