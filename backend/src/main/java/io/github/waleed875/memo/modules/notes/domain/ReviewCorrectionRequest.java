package io.github.waleed875.memo.modules.notes.domain;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Reviewer guidance for a single return event. This is separate from the
 * data-entry indicator value and its inactiveReason. No write is performed here.
 */
public record ReviewCorrectionRequest(String reason, List<FieldCorrection> fields) {
    public record FieldCorrection(UUID fieldId, String remark) {
        public FieldCorrection {
            if (fieldId == null || new UUID(0L, 0L).equals(fieldId)) {
                throw new NoteSaveValidationException("معرّف بند التصحيح غير صالح.");
            }
            if (remark == null || remark.isBlank()) {
                throw new NoteSaveValidationException("ملاحظة التصحيح مطلوبة لكل بند محدد.");
            }
            remark = remark.strip();
        }
    }

    public ReviewCorrectionRequest {
        if (reason == null || reason.isBlank()) {
            throw new NoteSaveValidationException("سبب الإعادة للتصحيح مطلوب.");
        }
        reason = reason.strip();
        var unique = new HashSet<UUID>();
        var validated = new ArrayList<FieldCorrection>();
        // Old clients may return a memo with only a general reason.
        if (fields != null) {
            for (var item : fields) {
                if (item == null || !unique.add(item.fieldId())) {
                    throw new NoteSaveValidationException("بنود التصحيح تحتوي على بند فارغ أو مكرر.");
                }
                validated.add(item);
            }
        }
        fields = List.copyOf(validated);
    }

    /**
     * Supply server-derived eligible field IDs from this memo's actual
     * definition/value snapshot while its review transaction is locked.
     */
    public void requireEligibleFields(Set<UUID> eligibleFieldIds) {
        if (eligibleFieldIds == null) {
            throw new NoteSaveValidationException("تعذر التحقق من بنود المذكرة.");
        }
        for (var field : fields) {
            if (!eligibleFieldIds.contains(field.fieldId())) {
                throw new NoteSaveValidationException("بند التصحيح لا ينتمي إلى بنود المذكرة المتاحة.");
            }
        }
    }
}
