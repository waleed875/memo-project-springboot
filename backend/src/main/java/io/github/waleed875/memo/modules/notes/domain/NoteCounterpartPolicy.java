package io.github.waleed875.memo.modules.notes.domain;

import java.util.List;

/** Transfer is an explicitly enabled extension, not a legacy EXIT source. */
public final class NoteCounterpartPolicy {
    private NoteCounterpartPolicy() {}
    public static List<String> counterpartTypes(String source, boolean transferEnabled) {
        if ("ENTRY".equals(source)) return transferEnabled ? List.of("EXIT", "TRANSFER") : List.of("EXIT");
        if ("EXIT".equals(source) || (transferEnabled && "TRANSFER".equals(source))) return List.of("ENTRY");
        return List.of();
    }
    public static boolean permits(String source, String target, boolean transferEnabled) {
        return counterpartTypes(source, transferEnabled).stream().anyMatch(type -> type.equals(target));
    }
}
