# Clip fades implementation plan

1. Add failing shared envelope/persistence/preview/export tests, then implement optional validated effects and one fade-window rule.
2. Wire Program Monitor and FFmpeg video, embedded sound and audio-track filters. Preserve neutral graphs and existing mix/transition behavior.
3. Add inspector controls and shared atomic/agent capabilities; extend chapter render schema/dialog/seek logic and tests with independent fades.
4. Inspect a synthetic FFmpeg export's frames and audio levels, run root verification and independent spec/standards review.
5. Commit/push as sjungwon03, stacked draft PR on #704, restart owned dev app. Preserve user media and protected branches.
