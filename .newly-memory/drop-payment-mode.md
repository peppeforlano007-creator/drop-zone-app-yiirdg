---
name: drop-payment-mode
description: Per-drop payment mode (al ritiro / solo carta / carta o al ritiro) and the forced-update gate
metadata:
  type: project
---

drops.payment_mode: 'cod' (default) | 'card' | 'both'. SQL card_checkout_mode(user,drop) → required/optional/none; card_user_allowed = mode<>'none'. 'both' is offered only to clients that send supports_choice (2.8.17+); old clients stay on COD. On a 'card' drop old clients 2.8.11+ get the card; COD raises CARD_ONLY_DROP. Set from create-drop and manage-drops; Excel exports show "Metodo di Pagamento" and the card/pickup split.
Forced update (2.8.17+): app_settings min_app_version_ios / _android ('' = off), store_url_*; UpdateGate in _layout(.native).tsx, editable in Admin → Impostazioni. Versions before 2.8.17 cannot be forced.
**Why:** the owner wants to pick payment per drop and push users onto new versions.
**How to apply:** set the minimum only once the version is live in BOTH stores. Before the first real card-only drop: written OK + a real test. 2.8.17 is not published yet (21/12).
Update 21/12: the owner gave the written OK to use the card flow on real drops without further tests (the first card drop will be in a small city with few orders, and they'll check the real takings on Stripe before a big city). Live keys and webhook are present, mode live, no open attempts. live_open is still false (no OK for that).
