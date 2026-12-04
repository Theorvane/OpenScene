#!/bin/bash
set -euo pipefail
# Invoked only after the user explicitly requests runtime installation.
brew="$1"
parent="$2"
root="$parent/.local-runtimes/whisper.cpp/b4938"
"$brew" install whisper.cpp
prefix="$("$brew" --prefix whisper.cpp)"
mkdir -p "$root/bin/Release" "$root/models"
# A regular executable wrapper preserves Homebrew dylib resolution; the runtime
# deliberately refuses symlinks at its managed executable boundary.
wrapper="$root/bin/Release/whisper-cli"
rm -f "$wrapper"
printf '#!/bin/bash\nexec %q "$@"\n' "$prefix/bin/whisper-cli" > "$wrapper"
chmod 755 "$wrapper"
model="$root/models/ggml-small.bin"
checksum=1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b
verify() { [ -f "$1" ] && [ "$(/usr/bin/shasum -a 256 "$1" | /usr/bin/awk '{print $1}')" = "$checksum" ]; }
if ! verify "$model"; then
  partial="$model.download"
  trap 'rm -f "$partial"' EXIT
  /usr/bin/curl --fail --location --retry 3 --output "$partial" 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small.bin'
  verify "$partial" || { echo 'Whisper model checksum verification failed.' >&2; exit 1; }
  mv "$partial" "$model"
fi
"$root/bin/Release/whisper-cli" --version
