#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
suite=$1
shift

if [[ $suite == integration ]]; then
  if [[ ${DIZZYLAND_INTEGRATION_TEST:-} != 1 ]]; then
    echo 'Set DIZZYLAND_INTEGRATION_TEST=1 to run PostgreSQL integration tests.' >&2
    exit 1
  fi
  if [[ -z ${DIZZYLAND_TEST_ENV_FILE:-} ]]; then
    echo 'Set DIZZYLAND_TEST_ENV_FILE to a temporary PostgreSQL test configuration.' >&2
    exit 1
  fi
  test_env=$(realpath -e -- "$DIZZYLAND_TEST_ENV_FILE")
  if [[ $test_env == "$(realpath -m -- .env)" || ( -e .env && $test_env -ef .env ) ]]; then
    echo 'The integration suite requires a separate temporary configuration.' >&2
    exit 1
  fi
fi

if [[ -L build ]]; then
  echo 'Refusing to use a symbolic-link build directory.' >&2
  exit 1
fi

mkdir -p -- build
test_build=$(mktemp -d -- "build/.${suite}-test.XXXXXX")
trap 'find -P "$test_build" -depth -delete' EXIT
npm run build -- --outDir "$test_build"

if [[ $suite == integration ]]; then
  env -i DIZZYLAND_INTEGRATION_TEST=1 "$(command -v node)" --env-file="$test_env" \
    --enable-source-maps --test --test-isolation=none --test-reporter=tap "$@" \
    "$test_build"/tests/integration/*.test.js
else
  node --enable-source-maps --test "$@" "$test_build"/tests/http/*.test.js
fi
