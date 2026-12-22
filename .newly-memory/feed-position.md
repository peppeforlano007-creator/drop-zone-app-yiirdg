---
name: feed-position
description: "Drop feed no longer reloads on session refresh; per-drop resume \"Ripreso dall'articolo X di Y\" (22/12)"
metadata:
  node_type: memory
  type: project
  originSessionId: ecf8f11c-2f9c-47aa-8486-887a7b85b8f5
  modified: 2026-12-22T17:48:09.263Z
---

On 22/12 the drop feed (app/drop-details.tsx) was fixed for users losing their place while scrolling big drops (3,000 items).
- Cause: loadUserBookings depended on the whole `user` object. A token refresh made a new object, which re-ran the full load with the spinner. The deps are now user?.id.
- Reloads of the drop already on screen now run silently (loadedDropRef): no spinner, feed stays put, and a failed refresh keeps the feed.
- A position beyond the first page of 500 waits for the full catalogue instead of being clamped.
- The last article is saved per drop in AsyncStorage `dropFeedPos:<dropId>` (14 days, full feed only). Reopening resumes there with the pill "Ripreso dall'articolo X di Y" and "Torna all'inizio" (testID feed-back-to-start). If the product is gone, it lands on the next one.
**Why:** user complaints about having to scroll the whole feed again.
**How to apply:** verified on the iOS simulator on 22/12: resume at 6 of 1860, no crash when leaving, "Torna all'inizio" goes back to 1. Ships with the next build (2.8.17), not published.
