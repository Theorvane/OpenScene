# Applied desktop themes

Captured on 2026-12-28 from native Electron on macOS at source
`23d38ba0aa42ec9d6d10fb6073ef91ce0a7dbe2f`, the merged [PR #721](https://github.com/Theorvane/OpenScene/pull/721)
app with Theorvane Design System 2.4.0 and the approved Open Slate Magenta assets.
The source was exported into a local temporary build directory to avoid slow
network-mounted dependency access. Application source and pinned submodule
snapshots matched that revision; no product code changed for this documentation.

## Capture method

The built app ran unpackaged, with a fresh temporary Electron `userData` profile,
English language, no projects, no media and no saved provider credentials.
A temporary copy of `scripts/verify-theme-families.cjs` used the normal app
window, preload, renderer and Settings controls. Capture-only main-process IPC
handlers returned an empty provider-usage snapshot and empty model discovery,
and blocked CLI runtime, model send, approval and MCP execution requests. Host
CLI quotas were not read. No model or paid generation request was submitted.
These capture handlers were not committed to application code.

The script opened Appearance, selected Light/Dark and each of the seven family
cards, waited for rendering to settle, and asserted the document's family,
mode and exactly one selected card for all fourteen combinations. It moved the
pointer to the title-bar corner before capture to avoid a hovered theme card.
`BrowserWindow.webContents.capturePage()` supplied the full 1220 × 820 content
image, including the real app title bar and empty usage footer. There is no
crop, compositing, recoloring or HTML reconstruction.

The earlier item 1827 evidence was inspected but not published: its dark-mode
footer exposed real account-usage data. Every image here is a fresh capture.

## Published selection

The [gallery](../../../design/signal-magenta.md#applied-theme-gallery) shows
Theorvane light and dark, Catppuccin Mocha dark, Tokyo Night dark, Nord dark,
GitHub light, Gruvbox light and Solarized light. The README embeds only the two
default Theorvane modes. All eight files retain their native resolution and
link to full-size images for reading small settings labels.

Each published image was visually inspected for usernames, real project names,
identifying paths, tokens, account identifiers and usage, notifications and
other private content. Only generic app labels and appearance choices remain.
The footer reads **Connect a provider**. The selected family and mode are
visible, all seven cards fit, and no loading or transitional state is shown.

PNG output was rebuilt from decoded pixels with Pillow 11.3.0, optimized using
lossless DEFLATE compression level 9, and compared byte-for-byte at the decoded
pixel level with the native capture. No quantization or resizing was used.
Only `IHDR`, `IDAT` and `IEND` chunks remain: no EXIF, text, timestamps, profiles
or other ancillary metadata. [manifest.json](manifest.json) records dimensions,
byte sizes, PNG chunks and SHA-256 for each published file.

These screenshots document the named macOS development build. They do not
establish native Windows/Linux rendering or installed distribution behavior,
and they do not replace editor, keyboard or accessibility testing.
