# Shot node clipping fix

Goal: keep every shot node control visible at any zoom, including the reported 68% layout.

Root cause: ShotStudio uses fixed 340/254px node-height estimates to size a clipped scaled extent. The generated-shot form can exceed those estimates.

Plan: first reproduce with the actual app component and mocked rendered node boxes. Measure offsetWidth/offsetHeight in the existing ResizeObserver layout pass; use actual unscaled bounds plus 24px padding in both the plane/extent and Fit. Re-measure wrapping, translation and newly added nodes; compare dimensions before state updates. Keep the outer scroll host and scaled extent clipping, node positions and media behavior unchanged. Verify focused regression, renderer theme contract, root typecheck/tests/build and independent specification/standards review; publish a stacked draft PR on #688. macOS local DOM verification does not establish Windows/Linux hardware or packaged app behavior. No generation/provider calls or user-media edits.
