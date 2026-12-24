# Voice generation

OpenScene supports approved AI narration with OpenAI and ElevenLabs on the desktop app (macOS, Windows and Linux). This is a separately configured paid API feature; a ChatGPT login subscription does not provide an API key or API credit.

1. Open **Settings → Voice generation APIs** and save an API key for either or both providers. Keys stay in the main-process credential store and are not returned to the UI or agent.
2. Choose **Generate voice** in the editing canvas media library or the generation canvas narration node.
3. Select the connected provider and voice, enter up to 4,000 characters, choose delivery and speaking speed, and explicitly consent to this one paid request. Changing those inputs clears consent.
4. Listen to the **AI-generated** preview. Inspect the recorded source script/voice separately from the provider's optional generated transcript; accurate reading is not guaranteed.
5. **Save voice to project** stores a measured WAV audio asset without changing the timeline. **Add voice to timeline** uses the ordinary editor placement/undo flow after saving. The narration node can select the saved asset too.

The editing agent discovers connections and voices with `getSpeechGenerationOptions`. `generateProjectSpeech` requires approval for every paid request, saves the audio to a verified related project edit, and returns an asset ID. Timeline placement remains a separate approved edit batch. `saveGeneratedProjectSpeech` retries an existing job's save without another generation request.

OpenAI uses the fixed `gpt-realtime-2.1-mini` Realtime WebSocket model and built-in voices. ElevenLabs uses `eleven_multilingual_v2` and the first 100 account-accessible voices. Both produce 24 kHz mono PCM wrapped as WAV locally; synthesis does not require FFmpeg. There is no voice cloning, arbitrary API endpoint or local speech-model installer.

Scripts are sent only to the selected provider after approval. Voice-list metadata requests can occur when opening the dialog or agent discovery. There are no automatic paid retries. Cancel/close stops local waiting and removes temporary previews; the provider may already have charged for the request. Preview jobs last only for the current app session. Saved project assets survive closing/cancellation. Once saving has begun it finishes rather than deleting a committed asset; retrying a failed metadata update reuses that asset.

Offline tests cover provider protocols, consent, cancellation, connection replacement, preview/save and project scope. Live API voice quality, account entitlement, packaged playback and native Windows/Linux execution require separate platform/account verification; passing mocked tests does not establish those behaviors.

API contracts: [OpenAI Realtime](https://developers.openai.com/api/docs/guides/realtime-conversations), [ElevenLabs conversion](https://elevenlabs.io/docs/api-reference/text-to-speech/convert), [ElevenLabs voices](https://elevenlabs.io/docs/api-reference/voices/search).
