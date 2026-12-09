# Builder-only image. The Maven cache is outside the Maven image's default volume.
FROM maven:3.9-eclipse-temurin-21 AS base
WORKDIR /build
# The base image may already include these packages; avoid unnecessary Ubuntu downloads.
RUN set -eu; \
    if ! dpkg-query -W -f='${Status}\n' fonts-dejavu-core fontconfig 2>/dev/null | grep -cx 'install ok installed' | grep -qx 2; then \
      apt-get -o Acquire::Retries=3 update && \
      apt-get -o Acquire::Retries=3 install -y --no-install-recommends fonts-dejavu-core fontconfig && \
      rm -rf /var/lib/apt/lists/*; \
    fi; \
    fc-list | grep -q DejaVu
FROM base AS warm
COPY pom.xml .
COPY src ./src
# Resolve the actual package lifecycle, including test providers and plugins.
# Keep partially fetched artifacts across attempts in the same build layer.
# Retry only transient network failures, never hide compilation/test failures.
RUN set -eu; \
    for attempt in 1 2 3 4; do \
      if mvn -B -ntp -Dmaven.repo.local=/opt/memo-m2 package > /tmp/memo-maven.log 2>&1; then \
        cat /tmp/memo-maven.log; rm -f /tmp/memo-maven.log; break; \
      fi; \
      cat /tmp/memo-maven.log; \
      if [ "$attempt" -eq 4 ] || ! grep -Ei 'status code: (429|502|503|504)|Connection timed out|Read timed out|Connection reset|Temporary failure in name resolution' /tmp/memo-maven.log >/dev/null; then exit 1; fi; \
      echo "Transient Maven repository failure, retry $attempt/3"; \
      sleep "$((attempt * 20))"; \
    done
FROM base
COPY --from=warm /opt/memo-m2 /opt/memo-m2
