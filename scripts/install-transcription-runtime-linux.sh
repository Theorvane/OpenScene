#!/bin/bash
set -euo pipefail
# Runs unprivileged after an explicit install request; no system files are changed.
arch="$1"
parent="$2"
case "$arch" in
  x64) checksum=f4cfc1f969a13805908fb72043ce7cc896eb42e0b8afbe841dc8e7298923b061 ;;
  arm64) checksum=94a33318650c57cc3d9a91439e0e3f0b94ba96bacd34203a06db395cf9204e40 ;;
  *) echo 'Unsupported Linux architecture.' >&2; exit 1 ;;
esac
for tool in curl tar sha256sum; do
  command -v "$tool" >/dev/null || { echo "Install $tool with your system package manager and try again." >&2; exit 1; }
done
root="$parent/.local-runtimes/whisper.cpp/b4938"
mkdir -p "$root/bin" "$root/models"
staging="$(mktemp -d "$root/install-XXXXXX")"
trap 'rm -rf "$staging"' EXIT
verify() { [ -f "$1" ] && [ "$(sha256sum "$1" | cut -d ' ' -f 1)" = "$2" ]; }
archive="whisper-bin-ubuntu-$arch"
curl --fail --location --retry 3 --output "$staging/runtime.tar.gz" "https://github.com/ggml-org/whisper.cpp/releases/download/b4938/$archive.tar.gz"
verify "$staging/runtime.tar.gz" "$checksum" || { echo 'Whisper runtime checksum verification failed.' >&2; exit 1; }
tar -xzf "$staging/runtime.tar.gz" -C "$staging"
# Preserve the upstream binary and its sibling shared libraries together.
chmod +x "$staging/$archive/whisper-cli"
LD_LIBRARY_PATH="$staging/$archive${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" "$staging/$archive/whisper-cli" --version
model="$root/models/ggml-small.bin"
model_checksum=1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b
if ! verify "$model" "$model_checksum"; then
  curl --fail --location --retry 3 --output "$staging/model.bin" 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small.bin'
  verify "$staging/model.bin" "$model_checksum" || { echo 'Whisper model checksum verification failed.' >&2; exit 1; }
  mv "$staging/model.bin" "$model"
fi
# The regular wrapper satisfies the runtime resolver's symlink protection.
mkdir -p "$root/bin/Release"
# Keep each verified payload so replacing a runtime never deletes an active one.
payload="$root/$(basename "$staging")-runtime"
mv "$staging/$archive" "$payload"
printf '#!/bin/bash\nexport LD_LIBRARY_PATH=%q${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}\nexec %q "$@"\n' "$payload" "$payload/whisper-cli" > "$staging/whisper-cli"
chmod 755 "$staging/whisper-cli"
mv -f "$staging/whisper-cli" "$root/bin/Release/whisper-cli"
"$root/bin/Release/whisper-cli" --version
