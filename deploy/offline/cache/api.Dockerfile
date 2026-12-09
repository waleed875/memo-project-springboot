ARG MEMO_API_DEPS
ARG MEMO_API_RUNTIME
FROM ${MEMO_API_DEPS} AS build
WORKDIR /build
COPY pom.xml .
COPY src ./src
COPY docker/HealthProbe.java /tmp/HealthProbe.java
# No dependency downloads; unit tests remain enabled.
RUN mvn -o -B -ntp -Dmaven.repo.local=/opt/memo-m2 package && mkdir -p /tmp/probe && javac -d /tmp/probe /tmp/HealthProbe.java
FROM ${MEMO_API_RUNTIME}
COPY --from=build --chown=10001:10001 /build/target/memo-api-0.1.0-SNAPSHOT.jar /app/app.jar
COPY --from=build --chown=10001:10001 /tmp/probe/ /opt/probe/
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD ["java", "-cp", "/opt/probe", "HealthProbe"]
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
