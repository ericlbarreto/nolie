#!/bin/sh
# Builds and runs the host tests (no hardware): ./test/run.sh
set -e
cd "$(dirname "$0")"
OUT="${TMPDIR:-/tmp}/nolie-fw-tests"
mkdir -p "$OUT"
CXX="${CXX:-c++}"
FLAGS="-std=c++17 -Wall -Wextra -Werror -I.."

for t in $(ls *_test.cpp); do
  name="${t%.cpp}"
  src="../$(echo "$name" | sed 's/_test$//').cpp"
  extra=""
  [ -f "$src" ] && extra="$src"
  "$CXX" $FLAGS "$t" $extra -o "$OUT/$name"
  "$OUT/$name"
done
echo "all host tests passed"
