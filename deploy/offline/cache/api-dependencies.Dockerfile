# Builder-only image. The Maven cache is outside the Maven image's default volume.
FROM maven:3.9-eclipse-temurin-21 AS base
WORKDIR /build
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core fontconfig && rm -rf /var/lib/apt/lists/*
FROM base AS warm
COPY pom.xml .
COPY src ./src
# Resolve the actual package lifecycle, including test providers and plugins.
RUN mvn -B -ntp -Dmaven.repo.local=/opt/memo-m2 package
FROM base
COPY --from=warm /opt/memo-m2 /opt/memo-m2
