---
name: build-2818-sim-crash
description: 2.8.18 fresh iOS build crashes at launch on simulator; 2.8.17 binary with same JS works
metadata:
  node_type: memory
  type: project
  originSessionId: ecf8f11c-2f9c-47aa-8486-887a7b85b8f5
  modified: 2026-12-28T19:16:52.490Z
---

On 23/12 the fresh 2.8.18 (build 68, Android versionCode 47) iOS simulator binary crashed about 10s after launch: white/black screen, no JS runtime attached, and no crash reason in the logs. The 2.8.17 cached binary with the same JS opened normally (Benvenuto + ATT). Suspected cause, unproven: native pod drift, e.g. react-native-fbsdk-next using FBSDK "~> 18.0". The user chose to upload 2.8.18 to TestFlight and test it on their own iPhone. Android 2.8.18 built but was never tested.

28/12: version bumped to 2.8.19 (iOS buildNumber 69, Android versionCode 48). TestFlight showed 2.8.18 (62) as the last upload. The fresh 2.8.19 iOS simulator build OPENS normally (login + ATT). Both platform builds succeeded.

**Why:** we must not ship a build that crashes at startup to live users.
**How to apply:** before 2.8.18 goes to review or production, ask whether it opens on a real iPhone or Android device. If it crashes, look at the native pods (FBSDK) first. Do not set min_app_version to 2.8.18 until both stores have it live and it works.
