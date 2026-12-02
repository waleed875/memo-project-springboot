package io.github.waleed875.memo.modules.notes.domain;

import static org.junit.jupiter.api.Assertions.*;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class ReviewCorrectionRequestTest {
    private final UUID weight = UUID.randomUUID();
    private final UUID quantity = UUID.randomUUID();

    @Test void generalReasonRemainsCompatibleWithOlderClients() {
        var request = new ReviewCorrectionRequest("  يرجى التصحيح  ", null);
        assertEquals("يرجى التصحيح", request.reason());
        assertTrue(request.fields().isEmpty());
        request.requireEligibleFields(Set.of());
        assertThrows(NoteSaveValidationException.class,
            () -> new ReviewCorrectionRequest(" ", List.of()));
    }

    @Test void multipleFieldsRetainTheirOwnRemarksInAnImmutableSnapshot() {
        var items = new ArrayList<>(List.of(
            new ReviewCorrectionRequest.FieldCorrection(weight, "  الوزن غير مطابق  "),
            new ReviewCorrectionRequest.FieldCorrection(quantity, "العدد مفقود")));
        var request = new ReviewCorrectionRequest("تصحيح البنود", items);
        items.clear();
        assertEquals(2, request.fields().size());
        assertEquals(weight, request.fields().get(0).fieldId());
        assertEquals("الوزن غير مطابق", request.fields().get(0).remark());
        assertEquals("العدد مفقود", request.fields().get(1).remark());
        assertThrows(UnsupportedOperationException.class, () -> request.fields().clear());
        request.requireEligibleFields(Set.of(weight, quantity));
    }

    @Test void rejectsBlankRemarksAndInvalidFieldIds() {
        assertThrows(NoteSaveValidationException.class,
            () -> new ReviewCorrectionRequest.FieldCorrection(weight, "  "));
        assertThrows(NoteSaveValidationException.class,
            () -> new ReviewCorrectionRequest.FieldCorrection(null, "ملاحظة"));
        assertThrows(NoteSaveValidationException.class,
            () -> new ReviewCorrectionRequest.FieldCorrection(new UUID(0, 0), "ملاحظة"));
    }

    @Test void rejectsDuplicatesAndNullItemsInsteadOfDiscardingGuidance() {
        var first = new ReviewCorrectionRequest.FieldCorrection(weight, "أول");
        var second = new ReviewCorrectionRequest.FieldCorrection(weight, "ثان");
        assertThrows(NoteSaveValidationException.class,
            () -> new ReviewCorrectionRequest("سبب", List.of(first, second)));
        assertThrows(NoteSaveValidationException.class,
            () -> new ReviewCorrectionRequest("سبب", Arrays.asList(first, null)));
    }

    @Test void rejectsFieldsOutsideTheServerDerivedEligibleSet() {
        var request = new ReviewCorrectionRequest("سبب",
            List.of(new ReviewCorrectionRequest.FieldCorrection(quantity, "تصحيح العدد")));
        assertThrows(NoteSaveValidationException.class,
            () -> request.requireEligibleFields(Set.of(weight)));
        assertThrows(NoteSaveValidationException.class,
            () -> request.requireEligibleFields(null));
        assertDoesNotThrow(() -> request.requireEligibleFields(Set.of(weight, quantity)));
    }
}
