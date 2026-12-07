package io.github.waleed875.memo.modules.notes.infrastructure;

import org.springframework.jdbc.core.JdbcOperations;

/** Do not reference a missing function directly on an original 070 database. */
final class TransferLinkCapability {
    private TransferLinkCapability() {}
    static boolean enabled(JdbcOperations jdbc) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "select to_regprocedure('core.entry_transfer_links_enabled()') is not null", Boolean.class));
    }
}
