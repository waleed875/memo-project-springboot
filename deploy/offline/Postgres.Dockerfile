FROM postgres:16-bookworm
COPY init-preview-database.sh /docker-entrypoint-initdb.d/00-memo-preview.sh
COPY migrations/ /opt/memo-migrations/
COPY 001_review_field_corrections.sql /docker-entrypoint-initdb.d/10-spring-review-corrections.sql
RUN sed -i 's/\r$//' /docker-entrypoint-initdb.d/00-memo-preview.sh && chmod 0755 /docker-entrypoint-initdb.d/00-memo-preview.sh
