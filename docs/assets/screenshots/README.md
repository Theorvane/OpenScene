# README screenshots

Captured from the built OpenScene Electron app at a 1600×1000 window size on macOS,
using an isolated temporary userData profile and a demo project named
**Field Notes — a short story**. These are app screenshots, not UI mockups.

- `editor.jpg`: Edit view with four source clips and a styled caption.
- `canvas.jpg`: Nodes view of the same edit.
- `chat.jpg`: actual Chat view with the Program Monitor and media library; 1600×1000 JPEG, 134917 bytes. The displayed conversation is an illustrative offline fixture, not a live model response or an applied edit.
- `appearance-dark.jpg` and `appearance-light.jpg`: historical Appearance settings before the seven-family switcher; retained for existing links. Current README images are in [`themes/`](themes/README.md).

The imported demo files are `ai_talk_en.mp4` and `ai_talk.mp4` from the pinned
[FFmpeg skill demo footage](https://github.com/kajisho5/ffmpeg-skill/blob/3145261a1c19f399b9520fad7fdac741871e1426/demos/footage/README.md).
Upstream describes both as AI-generated people, supplied for its demos. Credit:
[kajisho5/ffmpeg-skill](https://github.com/kajisho5/ffmpeg-skill), MIT; see the
retained [license](https://github.com/kajisho5/ffmpeg-skill/blob/3145261a1c19f399b9520fad7fdac741871e1426/LICENSE).

No model requests were submitted, and no generated edit result or successful
AutoClip run is staged in these images. The isolated capture process returns an
empty account-usage snapshot instead of reading the host user's CLI quotas.
Product layout, media, timeline and settings render through the real app.

Screenshots document a development build; published release builds can differ.

The chat screenshot was captured from the built app at source c1d4a4b, using the same isolated demo profile. Its saved conversation contains only an example editing request and a proposed review plan, explicitly labeled illustrative in the image and README caption. No approvals, tool results, completed exports or AutoClip successes were fabricated. Chat mode shows the actual supported Program Monitor/chat/media layout; the Timeline is available in Edit mode, not invented beside Chat. Capture-only handlers returned empty usage/model discovery and not-installed CLI status, and blocked send/approve/model actions, so no host accounts, quotas or CLI/auth/model requests were read or used. The UI shows that a model still needs to be selected. No screenshot HTML mockup or composite was used.
