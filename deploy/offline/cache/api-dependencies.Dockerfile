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
COPY MemoWarmMaven.sh /usr/local/bin/memo-warm-maven
