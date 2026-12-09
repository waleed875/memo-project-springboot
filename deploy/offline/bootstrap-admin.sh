#!/usr/bin/env bash
# Run on the Docker host after deploying the memo-offline stack; fresh DB only.
set -Eeuo pipefail
[[ $# == 0 ]] || exit 2
mapfile -t ids < <(docker ps -q --filter label=com.docker.compose.project=memo-offline --filter label=com.docker.compose.service=memo-api)
[[ ${#ids[@]} == 1 ]] || { echo "Expected exactly one running memo-offline API container" >&2; exit 1; }
# The Spring runner validates the initial placeholder, DB identity/version and absence of notes.
docker exec -it -e SPRING_PROFILES_ACTIVE=preview-admin-bootstrap -e SPRING_MAIN_WEB_APPLICATION_TYPE=none "${ids[0]}" java -jar /app/app.jar
