# Freeze only the persistent Maven repository, not source, build products or logs.
ARG MEMO_API_BASE
FROM ${MEMO_API_BASE}
ADD m2.tar /opt/memo-m2/
