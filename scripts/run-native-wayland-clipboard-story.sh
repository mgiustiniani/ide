#!/usr/bin/env bash
set -eu

root=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
compiler=${CXX:-c++}
command -v "$compiler" >/dev/null
command -v pkg-config >/dev/null
pkg-config --exists KWaylandClient Qt6Core wayland-client
read -r -a cflags <<< "$(pkg-config --cflags KWaylandClient Qt6Core wayland-client)"
read -r -a libraries <<< "$(pkg-config --libs KWaylandClient Qt6Core wayland-client)"
temporary=$(mktemp -d "${TMPDIR:-/tmp}/ide-wayland-input.XXXXXX")
trap 'rm -rf -- "$temporary"' EXIT
"$compiler" -std=c++17 -fPIC "${cflags[@]}" \
  "$root/tests/story/support/native-wayland-compositor-input.cpp" \
  -o "$temporary/compositor-input" "${libraries[@]}"
IDE_STORY_REQUIRE_WAYLAND_COMPOSITOR_COPY=1 \
  IDE_STORY_NATIVE_WAYLAND_KEYBOARD_PATH="$temporary/compositor-input" \
  node "$root/scripts/run-native-appimage-java-story.mjs" --wayland \
  --profile editorDiskComparisonFormatRaceAppImageNativeGui "$@"
