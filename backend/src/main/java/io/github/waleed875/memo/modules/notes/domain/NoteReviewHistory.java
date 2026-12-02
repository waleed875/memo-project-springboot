package io.github.waleed875.memo.modules.notes.domain;

import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

public record NoteReviewHistory(
    String action, String reason, String userName,
    String userRoleName, LocalDateTime createdAt,
    List<FieldCorrection> fieldCorrections
) {
    public record FieldCorrection(UUID fieldId, String fieldName, String remark) {}

    public NoteReviewHistory {
        fieldCorrections = fieldCorrections == null ? List.of() : List.copyOf(fieldCorrections);
    }

    public NoteReviewHistory(String action, String reason, String userName,
        String userRoleName, LocalDateTime createdAt) {
        this(action, reason, userName, userRoleName, createdAt, List.of());
    }
}
