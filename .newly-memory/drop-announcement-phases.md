---
name: drop-announcement-phases
description: Due fasi dei drop da attivare (interesse vs data annunciata), colonna announced_activation_date, 23/12
metadata:
  type: project
---

Drop non attivi (approved/pending_approval/inactive) hanno due fasi:
- senza data: pill blu "Lascia il tuo interesse", badge "Potrebbe attivarsi";
- con drops.announced_activation_date (date, nullable): pill verde "Si attiva il 27 dic", badge "Tra N giorni/Domani/Oggi", banner pagina drop con la data.
L'admin la imposta in Gestisci Drop ("📅 Annuncia data di attivazione", Modifica, Togli data). Solo annuncio: NON attiva il drop.
Helper in utils/dropAnnouncement.ts. In 2.8.17, non pubblicata; non verificato su device (simulatore non loggato).

**Why:** prima tutti i drop mostravano "A breve" + "Potrebbe attivarsi" e confondevano i clienti; l'utente ha scelto una sola data.
**How to apply:** non aggiungere auto-attivazione dalla data senza richiesta esplicita.
