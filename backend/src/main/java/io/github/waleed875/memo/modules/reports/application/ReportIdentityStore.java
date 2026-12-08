package io.github.waleed875.memo.modules.reports.application;

import java.util.UUID;

public interface ReportIdentityStore {
    ReportIdentity read(UUID actor);
    ReportIdentity save(UUID actor,ReportIdentity identity);
}
