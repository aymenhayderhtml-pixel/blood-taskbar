#!/bin/sh
# Runs the project's pinned Blood 0.0.23 with a Clang it can use. Usage: ./b build bar.main --release -o out/taskbar
root=$(dirname "$(readlink -f "$0")")
if [ -z "$BLOOD_CC" ] && ! command -v clang >/dev/null 2>&1; then
    BLOOD_CC=$(ls -d /nix/store/*-clang-wrapper-*/bin/clang 2>/dev/null | tail -n 1)
    [ -n "$BLOOD_CC" ] || { echo "clang not found: sudo apt install clang lld" >&2; exit 1; }
    export BLOOD_CC
fi
# In the home folder, not /tmp, so downloads survive a restart. Blood wants it private and outside the project.
export BLOOD_CACHE_DIR="${BLOOD_CACHE_DIR:-$HOME/.cache/blood-taskbar}"
mkdir -p -m 700 "$BLOOD_CACHE_DIR"
exec "$root/.toolchain/blood-0.0.23/blood" "$@"
