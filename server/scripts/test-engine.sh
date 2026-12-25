#!/usr/bin/env bash
set -e
shopt -s globstar nullglob

# Anchor all relative paths to the server package.
script_path=$(realpath -e -- "${BASH_SOURCE[0]}")
cd -- "$(dirname -- "$script_path")/.."

if [[ -L build ]]; then
  printf '%s\n' 'Refusing to use a symbolic-link build directory.' >&2
  exit 1
fi

mkdir -p -- build
test_build=$(mktemp -d -- build/.engine-test.XXXXXX)

cleanup() {
  local status=$?
  if ! find -P "$test_build" -depth -delete; then
    printf 'Could not remove temporary test output: %s\n' "$test_build" >&2
    if (( status == 0 )); then
      status=1
    fi
  fi
  exit "$status"
}
trap cleanup EXIT

npm run build:engine -- --outDir "$test_build"

tests=("$test_build"/tests/engine/**/*.test.js)
if (( ${#tests[@]} == 0 )); then
  printf '%s\n' 'No compiled engine tests found.' >&2
  exit 1
fi

node --enable-source-maps --test "${tests[@]}"
