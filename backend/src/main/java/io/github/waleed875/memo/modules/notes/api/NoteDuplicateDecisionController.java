package io.github.waleed875.memo.modules.notes.api;

import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataReadOnlyException;
import io.github.waleed875.memo.modules.masterdata.application.UnauthenticatedMasterDataAccess;
import io.github.waleed875.memo.modules.notes.application.NoteCreateConflict;
import io.github.waleed875.memo.modules.notes.application.NoteDuplicateClassification;
import io.github.waleed875.memo.modules.notes.application.NoteDuplicateDecisionCommand;
import io.github.waleed875.memo.modules.notes.application.NoteDuplicateDecisionService;
import io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** No-create decisions only; creating a distinct memo remains the stable-ID create command. */
@RestController
public final class NoteDuplicateDecisionController {
    private final NoteDuplicateDecisionService decisions;
    private final SessionUserResolver sessions;

    public NoteDuplicateDecisionController(NoteDuplicateDecisionService decisions, SessionUserResolver sessions) {
        this.decisions = decisions;
        this.sessions = sessions;
    }

    public record Request(String classification, UUID matchedNoteId, String noteNumber,
        UUID companyId, UUID noteTypeId, UUID factoryId, UUID productionLineId,
        LocalDate writingDate, boolean isInvoice) {}

    @PostMapping("/api/internal/notes/duplicates/decision")
    public Map<String,Object> record(@RequestBody Request input, HttpServletRequest request) {
        var actor = sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        if (input == null || input.classification() == null)
            throw new NoteSaveValidationException("تصنيف التكرار مطلوب.");
        NoteDuplicateClassification classification;
        switch (input.classification()) {
            case "COMPANY_RESEND" -> classification = NoteDuplicateClassification.COMPANY_RESEND;
            case "DATA_ENTRY_DUPLICATE_ATTEMPT" -> classification = NoteDuplicateClassification.DATA_ENTRY_DUPLICATE_ATTEMPT;
            default -> throw new NoteSaveValidationException("هذا القرار لا يدعم إنشاء مذكرة جديدة.");
        }
        decisions.record(actor, new NoteDuplicateDecisionCommand(classification, input.matchedNoteId(),
            input.noteNumber(), input.companyId(), input.noteTypeId(), input.factoryId(),
            input.productionLineId(), input.writingDate(), input.isInvoice()));
        return Map.of("noteSaved", false, "message",
            classification == NoteDuplicateClassification.COMPANY_RESEND
                ? "تم رصد إعادة الإرسال دون حفظ مذكرة مكررة."
                : "تم تسجيل محاولة الإدخال المكرر دون حفظ مذكرة جديدة.");
    }

    @ExceptionHandler(UnauthenticatedMasterDataAccess.class)
    ResponseEntity<Void> unauthorized() { return ResponseEntity.status(401).build(); }

    @ExceptionHandler(MasterDataForbiddenException.class)
    ResponseEntity<Void> forbidden() { return ResponseEntity.status(403).build(); }

    @ExceptionHandler({NoteCreateConflict.class, MasterDataReadOnlyException.class})
    ResponseEntity<Map<String,String>> conflict(RuntimeException ex) {
        return ResponseEntity.status(409).body(Map.of("message", ex.getMessage()));
    }

    @ExceptionHandler(NoteSaveValidationException.class)
    ResponseEntity<Map<String,String>> invalid(NoteSaveValidationException ex) {
        return ResponseEntity.badRequest().body(Map.of("message", ex.getMessage()));
    }
}
