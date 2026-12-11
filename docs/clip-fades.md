# Fade in and fade out

Select a video, image or audio clip and open its clip properties. The **Fade in / out** section accepts seconds with the existing Apply/Enter/blur commit behavior. Zero disables an edge, and Reset fades clears both edges in one undoable update. Applied durations are shown when the requested windows need to fit a short clip.

Video fades multiply picture opacity and its embedded audio gain. Audio-track fades multiply the clip gain before track mixing/pan. Images fade visually. Durations use played timeline time after speed; when trimming or retiming makes their combined windows longer than the clip, both scale proportionally to fit. Original source ranges, media files and timeline positions are unchanged. Existing transitions are retained. Program Monitor also multiplies fades with evaluated keyframes; general keyframe export remains an existing limitation and is not added here.

The optional `fadeInMs` / `fadeOutMs` clip-effect fields are accepted by shared atomic `clip.effects` batches and advertised by editing capabilities. The agent can request them through approved edits; values are bounded to 0..30000 milliseconds. Missing fields stay missing in old saved projects, so opening an older project does not add default effects or migrate its schema.

The HyperFrames chapter dialog and agent tool expose the same independent fade durations. They fade title copy over the background, separately from entrance movement. Its static preview continues to show the complete pose. A rendered clip can additionally use ordinary timeline fades when the full frame needs to fade to black/underlying video.

Preview evaluates one shared envelope; FFmpeg emits visual fades after colour/opacity at absolute timeline offsets and audio `afade` after retiming on a clip-local sample clock, before `adelay`. Native synthetic-media tests measure dark/light/dark video frames and low/high/low audio RMS for both embedded audio and separate audio tracks after a speed change and nonzero timeline offset. Native verification was run on macOS; Windows/Linux CI and packaged playback/render behavior require their own evidence.
