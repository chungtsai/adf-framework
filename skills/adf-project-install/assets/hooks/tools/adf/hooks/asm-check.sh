#!/usr/bin/env bash
# ADF hook sample HK-ASM-01 (Linux / macOS). See standards/hooks/asm-check.md.
# Exit code: 0 = pass, 1 = violations, 2 = tool error.
set -u
if [ ! -f tools/adf/asm-rules.jar ]; then
  echo "[HK-ASM-01] tools/adf/asm-rules.jar not found" >&2
  exit 2
fi
mvn -q -DskipTests compile || exit 2
java -jar tools/adf/asm-rules.jar --classes target/classes --changed "${ADF_CHANGED_FILES:-}" --out "${ADF_RESULT:-}"
