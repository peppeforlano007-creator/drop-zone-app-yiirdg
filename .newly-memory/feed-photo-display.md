---
name: feed-photo-display
description: "Feed photos shown whole on white + \"Ingrandisci\" pill + pinch/double-tap zoom gallery (22/12)"
metadata:
  node_type: memory
  type: project
  originSessionId: ecf8f11c-2f9c-47aa-8486-887a7b85b8f5
  modified: 2026-12-22T17:21:09.776Z
---

On 22/12 the drop feed card (EnhancedProductCard) switched to contentFit "contain", full width, white background (the user chose option 1 over a blurred background). The shared IMAGE_LOADING_CONFIG stays "cover" for the other screens. There is a bottom-right "Ingrandisci · N foto" pill; the old top-left count badge collided with the "N di 1860" counter. ImageGallery uses components/ZoomableImage.tsx (pinch, double-tap, pan while zoomed). There is no in-card horizontal swipe (it would conflict with vertical feed paging).
**Why:** cropped photos (shoe tips, Braun box) and users not realising a tap enlarges the photo.
**How to apply:** not verified on device: check-app was stopped at login (no test account). It ships with the next store build, together with 2.8.17.
