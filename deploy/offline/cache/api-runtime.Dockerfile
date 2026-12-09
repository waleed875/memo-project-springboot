FROM eclipse-temurin:21-jre-noble
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core fontconfig && rm -rf /var/lib/apt/lists/*
RUN groupadd --system --gid 10001 memo && useradd --system --uid 10001 --gid memo --no-create-home --shell /usr/sbin/nologin memo
WORKDIR /app
