---
name: customer-number
description: "Numero fisso \"N° Cliente\" per ordine (drop+punto ritiro), DB trigger + Excel + dashboard punto ritiro, 28/12"
metadata:
  node_type: memory
  type: project
  originSessionId: ecf8f11c-2f9c-47aa-8486-887a7b85b8f5
  modified: 2026-12-28T18:27:54.840Z
---

order_items.customer_number: numero fisso per (order_id, user_id), assegnato dal trigger trg_assign_order_customer_number (insert = max+1 o numero già esistente del cliente; update non lo cambia). Backfill 28/12 per ordine di prima prenotazione (557 clienti, nessun duplicato). Migrazione 20261228100000_order_customer_numbers.sql, live.
UI: Excel admin "Esporta Ordini" ha prima colonna "N° Cliente", righe ordinate per punto di ritiro + numero; dashboard punto ritiro mostra badge "CLIENTE N°" e la ricerca accetta "12", "#12", "n 12". La UI arriva agli operatori solo con una nuova release (dopo 2.8.18). Non verificato su device (login operatore).

**Why:** gli operatori etichettano le scatole per cliente; i vecchi numeri (indice x/n) cambiavano spostando gli ordini.
**How to apply:** non rinumerare mai; i numeri si ripetono tra punti di ritiro diversi dello stesso drop.
