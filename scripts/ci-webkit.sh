#!/usr/bin/env bash
set -euo pipefail
# The hosted Linux runner has no sound card. Let media elements play in real
# time into an isolated PulseAudio sink and inspect natural ended events.
npx playwright install --with-deps webkit
sudo apt-get install -y --no-install-recommends pulseaudio pulseaudio-utils
for plugin in gstreamer1.0-pulseaudio gstreamer1.0-plugins-ugly; do
  if apt-cache show "$plugin" >/dev/null 2>&1; then sudo apt-get install -y --no-install-recommends "$plugin"; fi
done
pulseaudio --start --exit-idle-time=-1
pactl load-module module-null-sink sink_name=alhuda_ci
export PULSE_SINK=alhuda_ci
npm run test:apple
node scripts/webkit-decode.mjs
