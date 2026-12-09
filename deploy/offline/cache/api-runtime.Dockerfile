FROM eclipse-temurin:21-jre-noble
RUN set -eu; \
    if ! dpkg-query -W -f='${Status}\n' fonts-dejavu-core fontconfig 2>/dev/null | grep -cx 'install ok installed' | grep -qx 2; then \
      apt-get -o Acquire::Retries=3 update && \
      apt-get -o Acquire::Retries=3 install -y --no-install-recommends fonts-dejavu-core fontconfig && \
      rm -rf /var/lib/apt/lists/*; \
    fi; \
    fc-list | grep -q DejaVu
RUN groupadd --system --gid 10001 memo && useradd --system --uid 10001 --gid memo --no-create-home --shell /usr/sbin/nologin memo
WORKDIR /app
