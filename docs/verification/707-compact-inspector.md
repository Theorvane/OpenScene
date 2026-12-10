# Compact Properties panel

Issue #707 follows the fade controls in #705/#706. The desktop editor uses
`--unified --left-hidden` because `AppShell` owns the right resource sidebar
(`#desktop-resource-sidebar`). At compact workspace widths (`<= 1100px` or
window `<= 1120px`), keeping an inline docked inspector inside the center
workbench squeezed or pushed Properties below the monitor and timeline.

The fix detects compact desktop precision-editor widths in `AppShell` and moves
the docked Properties inspector into the right resource sidebar as a
`Properties` tab in `EditorToolRail` / `TimelineEditorLeftDock`:

- In compact desktop windows, `TimelineEditor` hides its inline inspector slot
  and keeps the center workbench as a bounded monitor + timeline grid with no
  vertical page overflow.
- `Properties` appears as a tab in the right resource sidebar (with keyboard
  navigation and narrow-sidebar overflow menu support), rendering
  `ConnectedInspectorPanel` with internal scrolling.
- Toggling the inspector via shortcut or native menu opens/closes the right
  sidebar on the `Properties` tab while compact.
- Floating inspectors, Canvas/Shorts views, and wide layouts retain their
  existing behavior; widening the window or leaving precision mode restores the
  resource tab to `media` if `properties` was active.
- Fade fields keep visible labels as well as accessible names; timing/save
  semantics, media, project data, runtime, permissions, and packages are
  unchanged.

## Verification

- `tests/compactInspectorSidebar.test.ts` verifies width classification,
  `Properties` tab mounting/unmounting across compact <-> wide transitions and
  mode changes, rendering `InspectorPanel` inside `#desktop-resource-sidebar`,
  and `toggleCompactInspector` behavior.
- `tests/clipFadeControls.test.ts` verifies both visible fade labels and
  commit/reset behavior.
- `tests/desktopNavigation.test.ts`, `tests/editorDockTabs.test.ts`,
  `tests/inspectorPanelLayout.test.ts`, `tests/timelineEditorLayoutSource.test.ts`,
  and `tests/rendererTheme.test.ts` verify existing desktop shell, dock tab,
  inspector, layout source, and design-token contracts.
- Full root `npm run typecheck`, `npm test`, and `npm run build` passed.

Native Electron behavior on Windows/Linux, OS text scaling, and packaged
application flows were not exercised locally; CI covers Windows/macOS/Linux and
no OS-specific code was added.
