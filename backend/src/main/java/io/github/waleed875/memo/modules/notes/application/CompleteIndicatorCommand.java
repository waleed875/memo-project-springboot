package io.github.waleed875.memo.modules.notes.application;

import io.github.waleed875.memo.modules.notes.domain.IndicatorValue;
import io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException;
import java.time.LocalDateTime;
import java.util.UUID;

public record CompleteIndicatorCommand(UUID noteId, UUID fieldId, Integer value,
                                       LocalDateTime expectedUpdatedAt, String reason) {
    public CompleteIndicatorCommand {
        if (noteId == null || fieldId == null || new UUID(0,0).equals(noteId)
            || new UUID(0,0).equals(fieldId) || expectedUpdatedAt == null
            || value == null || value < 1 || value > 6)
            throw new NoteSaveValidationException("المذكرة والبند ونسخة التعديل وقيمة من 1 إلى 6 مطلوبة.");
        reason = reason == null || reason.isBlank() ? null : reason.strip();
        if ((value == IndicatorValue.Incorrect.ordinal() || value == IndicatorValue.Missing.ordinal()) && reason == null)
            throw new NoteSaveValidationException("سبب القيمة غير الصحيحة أو المفقودة مطلوب.");
    }
}
