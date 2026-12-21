---
name: drop-scale-fixes
description: "Fix del 21/12 per drop grandi (~3000 articoli): caricamento, foto Android, export, notifica scadenza"
metadata:
  node_type: memory
  type: project
  originSessionId: ecf8f11c-2f9c-47aa-8486-887a7b85b8f5
  modified: 2026-12-21T15:29:47.723Z
---

Fix applicati il 21/12 dopo il drop da ~3000 articoli (commit "Fix big-drop load...").
- Notifica "drop in scadenza": funzione SQL notify_drops_ending() con cron pg_cron 'notify-drops-ending-5min' (*/5). Avvisa tutti i consumer del punto di ritiro + chi ha prenotato, a 2 ore dalla fine, push Expo in blocchi da 100 via pg_net, nessun duplicato. Il vecchio cron orario dell'edge function notify-drop-ending è stato rimosso (funzione lasciata nel repo). Già attiva per tutti.
- Feed drop: niente più realtime/reload completo ogni 15 s; polling ogni ~20 s dell'RPC drop_stock_changes(list, since) (colonna products.stock_changed_at + trigger). Richiede la nuova versione app (2.8.17+).
- Export "carico aggiornato": prodotti e prenotazioni paginati a 1000 (lato app, serve nuova versione).
- Scheda prodotto: foto principale con expo-image + recyclingKey; removeClippedSubviews solo iOS.

**Why:** l'app restava in caricamento, foto sbagliate su Android, export troncato, notifica non ricevuta.
**How to apply:** prima del prossimo drop grande attivare l'aggiornamento obbligatorio. Restano da fare: doppio trigger sconto sulla riga drop a ogni prenotazione, realtime useRealtimeDrops in home, query wishlist per scheda, upgrade compute/CDN immagini/load test. Verifica sul dispositivo del feed non fatta (simulatore senza login).
