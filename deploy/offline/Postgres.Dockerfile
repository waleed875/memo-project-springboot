FROM postgres:16-bookworm
COPY init-preview-database.sh /docker-entrypoint-initdb.d/00-memo-preview.sh
COPY migrations/ /opt/memo-migrations/
COPY 001_review_field_corrections.sql /docker-entrypoint-initdb.d/10-spring-review-corrections.sql
COPY 002_entry_transfer_link_guard.sql /docker-entrypoint-initdb.d/20-spring-entry-transfer.sql
COPY 003_counterpart_types.sql /docker-entrypoint-initdb.d/30-spring-counterpart-catalog.sql
RUN sed -i 's/\r$//' /docker-entrypoint-initdb.d/00-memo-preview.sh && chmod 0755 /docker-entrypoint-initdb.d/00-memo-preview.sh \
    && chmod -R a+rX /opt/memo-migrations \
    && chmod 0644 /docker-entrypoint-initdb.d/10-spring-review-corrections.sql /docker-entrypoint-initdb.d/20-spring-entry-transfer.sql /docker-entrypoint-initdb.d/30-spring-counterpart-catalog.sql
# The private build staging umask must not prevent the non-root postgres user
# from reading the bundled SQL files. Verify all expected inputs at build time.
USER postgres
RUN test -r /docker-entrypoint-initdb.d/10-spring-review-corrections.sql \
    && test -r /docker-entrypoint-initdb.d/20-spring-entry-transfer.sql \
    && test -r /docker-entrypoint-initdb.d/30-spring-counterpart-catalog.sql \
    && test "$(find /opt/memo-migrations -maxdepth 1 -type f -name '*.sql' -readable | wc -l)" -ge 70
USER root
