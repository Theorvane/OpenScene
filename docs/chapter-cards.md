# Chapter card designs

HyperFrames motion titles now offer **Editorial** (left-aligned default), **Minimal centered**, and **Classic** compatibility layouts. New designs use a flat near-black background, white headline, compact independent chapter number and a single accent. Title/subtitle, chapter number (1–999), preset/accent, subtle/no motion, aspect ratio and duration are real schema options available both in the HyperFrames dialog and `renderHyperframesTitle`.

The dialog's scriptless, network-blocked sandbox preview uses the same visual composition as rendering. Its complete-pose preview is static. New subtle motion moves 12 pixels and settles in 0.18 seconds, with text already visible at the opening boundary and no fade-out blanking the end. No-animation mode stays fully opaque. Classic remains selectable; website-cover compositions retain the previous layout.

The media canvas uses fixed dimensions per aspect ratio, including an explicit timed clip content box: a percentage height is interpreted differently by the video renderer when it isolates timed elements. Headline and subtitle sizes are conservatively fitted to their bounded copy; wrapping preserves Korean word boundaries. System font availability can produce platform-dependent typography.

For a chapter redesign, the editing agent must supply `design`, a separate `chapterNumber`, optional validated `accentColor`, and the existing card duration. Changing only a theme is not a new layout. Rendering creates a child media edit; it does not replace already rendered timeline clips. Replacing existing cards requires a separate approved project edit using the returned assets. Original media and timeline timings are preserved by this feature.

Verification includes HTML/seek/schema/UI tests, actual Chrome composition inspection across all aspect ratios, and a local HyperFrames 0.10.10 render of a synthetic 2-second 1920×1080, 30fps, 60-frame H.264 sample with frame inspection. No user project or original media was modified. Real Windows/Linux rendering and packaged font/browser behavior remain unverified locally; three-platform CI is required before merge.
