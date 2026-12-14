---
name: google-flow
description: Generate videos (Veo 3.1 Lite, Ultra 0-credit Lower Priority, Omni 1.2 Flash) and 0-credit Nano Banana reference images using the user's Google Flow credits via gflow-cli.
allowed-tools: getProjectTimeline, getGoogleFlowStatus, generateGoogleFlowVideo, generateGoogleFlowImage
---

# Google Flow

Use this skill when the user asks to generate videos or reference images with Google Flow credits (including Google AI Ultra credits) or Nano Banana models.

1. Call `getGoogleFlowStatus` first (read-only, spends 0 credits) to verify whether `gflow-cli` is installed, whether Chrome sign-in is active, and the current Flow credit balance.
2. If `installed` is false or `authenticated` is false, do not call a generation tool. Direct the user to **Settings → AI → Video generation APIs → Google Flow** to install the pinned `gflow-cli==0.118.0` + `playwright==1.65.3` runtime (immutable Chromium revision `1255` from `https://cdn.playwright.dev`, verified via `--dry-run` before download) and complete the one-time Chrome sign-in.
3. Choose only active Google Flow models — never use retired models (`veo-fast`, `veo-quality`, `omni-flash`):
   - **Video (`generateGoogleFlowVideo`)**:
     - `veo-lite`: Veo 3.1 Lite (4, 6, or 8 seconds; 5 credits on Ultra, 10 standard). Good default for quality + speed.
     - `veo-lite-lp`: Veo 3.1 Lite Lower Priority (4, 6, or 8 seconds; **0 credits on Ultra**). Suggest this when the user wants 0-credit Ultra video generation.
     - `omni-1.2`: Omni 1.2 Flash (3–15 seconds, `360p` or `720p`, up to 7 reference images; up to 10 seconds when supplying an end frame).
   - **Image (`generateGoogleFlowImage`) — 0 Flow credits (uses daily image quota)**:
     - `nano2` (Nano Banana 2.1, default), `nano2-lite`, `nano-pro`, `nano3`.
     - Aspect ratios: `16:9`, `9:16`, `1:1`, `4:3`, `3:4`. Optionally pass imported `referenceAssetIds` for image-to-image.
4. For video generation, confirm the active project (`getProjectTimeline`) and clarify unresolved choices (prompt, model, aspect ratio `16:9`/`9:16`, duration, optional `maxCredits` cap, and whether to animate from an imported `imageAssetId`/`endImageAssetId`, use `referenceAssetIds`, or set `continueTimeline=true` to continue from the last video clip frame into a child edit). Every generation call pauses for explicit per-call user approval.
5. Report only verified results returned by the tool (`assetId`, `childProjectId`, `durationMs`, `model`). On failure, read `charged` (`yes`/`no`/`maybe`) and `nextAction`: never automatically retry a call whose `charged` is `yes` or `maybe` — tell the user to check their Google Flow project first so credits are not spent twice.
