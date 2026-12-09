#!/usr/bin/env bash
# Runs only during connected preparation. The Maven repository is a named volume.
set -Eeuo pipefail
cd /build
for attempt in 1 2 3 4; do
  echo "Maven dependency preparation (attempt $attempt/4). Download activity follows."
  # Show Maven output immediately, including transfer reports; tee is only for retry classification.
  if mvn -B -U -Dmaven.repo.local=/opt/memo-m2 package 2>&1 | tee /tmp/memo-maven.log; then
    exit 0
  fi
  if [[ "$attempt" == 4 ]] || ! grep -Ei 'status code: (429|502|503|504)|Connection timed out|Read timed out|Connection reset|Temporary failure in name resolution' /tmp/memo-maven.log >/dev/null; then
    exit 1
  fi
  echo "Transient Maven repository failure, retry $attempt/3; downloaded artifacts are retained."
  sleep "$((attempt * 20))"
done
