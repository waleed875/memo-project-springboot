package io.github.waleed875.memo.modules.notes.api;

import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataOperationException;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataReadOnlyException;
import io.github.waleed875.memo.modules.masterdata.application.UnauthenticatedMasterDataAccess;
import io.github.waleed875.memo.modules.notes.application.AdminNoteTextEditCommand;
import io.github.waleed875.memo.modules.notes.application.AdminNoteTextEditService;
import io.github.waleed875.memo.modules.notes.application.NoteAccessDenied;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditCommand;
import io.github.waleed875.memo.modules.notes.application.NoteDraftMetadata;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditConflict;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditRepository;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditService;
import io.github.waleed875.memo.modules.notes.domain.IndicatorValue;
import io.github.waleed875.memo.modules.notes.domain.NoteAttachment;
import io.github.waleed875.memo.modules.notes.domain.NoteAttachmentPolicy;
import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.ServletException;
import java.io.IOException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.bind.annotation.RestController;

/**
 * Explicit opt-in edit operations, deliberately separate from legacy PUT /api/notes/{id}.
 *
 * Owner draft editing REPLACES the entire active indicator set, so clients must
 * supply all current field values. Omitted links, metadata and attachment are
 * preserved by the existing transaction. Administrator text editing preserves
 * reviewer, approval and review history.
 */
@RestController
@RequestMapping("/api/internal/notes/{id}")
public final class NoteEditCommandController {
    private static final Set<String> DRAFT_FIELDS = Set.of(
        "expectedUpdatedAt", "notes", "saveAsDraft",
        "markAllIndicatorsCorrect", "fieldValues", "metadata", "expectedRelatedNoteIds", "relatedNoteIds");
    private static final Set<String> METADATA_FIELDS = Set.of(
        "noteNumber", "companyId", "noteTypeId", "factoryId",
        "productionLineId", "writingDate", "arrivalAt", "changeFacility", "changeType");
    private static final Set<String> ADMIN_TEXT_FIELDS =
        Set.of("expectedUpdatedAt", "notes");
    private static final Set<String> INDICATOR_FIELDS =
        Set.of("fieldId", "value", "inactiveReason");

    private final NoteDraftEditService ownerEdits;
    private final AdminNoteTextEditService adminEdits;
    private final SessionUserResolver sessions;

    public NoteEditCommandController(NoteDraftEditService ownerEdits,
                                     AdminNoteTextEditService adminEdits,
                                     SessionUserResolver sessions) {
        this.ownerEdits = ownerEdits;
        this.adminEdits = adminEdits;
        this.sessions = sessions;
    }

    @PutMapping(path = "/draft", consumes = MediaType.APPLICATION_JSON_VALUE)
    public Map<String, Object> editOwnerDraft(@PathVariable UUID id,
                                              @RequestBody Map<String, Object> payload,
                                              HttpServletRequest request) {
        var actor = sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        return editDraft(id, payload, List.of(), actor);
    }

    @PutMapping(path = "/draft", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Map<String, Object> editOwnerDraftWithAttachment(@PathVariable UUID id,
        @RequestPart("command") Map<String, Object> payload, @RequestPart("file") List<MultipartFile> files,
        HttpServletRequest request) throws IOException, ServletException {
        var actor = sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        if (!"DATA_ENTRY".equals(actor.role())) throw new MasterDataForbiddenException();
        var parts = request.getParts();
        if (files.isEmpty() || files.size() > 10 || parts.size() != files.size() + 1
            || parts.stream().filter(p -> "command".equals(p.getName())).count() != 1
            || parts.stream().filter(p -> "file".equals(p.getName())).count() != files.size())
            throw invalid("يجب إرسال بيانات التعديل ومن مرفق واحد إلى عشرة مرفقات.");
        if (files.stream().anyMatch(MultipartFile::isEmpty)
            || files.stream().mapToLong(MultipartFile::getSize).sum() > NoteAttachmentPolicy.MAX_BYTES)
            throw invalid("المرفقات فارغة أو يتجاوز إجمالي حجمها 10 ميغابايت.");
        List<NoteAttachment> attachments = new ArrayList<>(files.size());
        for (MultipartFile file : files) {
            var attachment = new NoteAttachment(file.getOriginalFilename(), file.getBytes());
            NoteAttachmentPolicy.validate(attachment);
            attachments.add(attachment);
        }
        return editDraft(id, payload, attachments, actor);
    }

    private Map<String, Object> editDraft(UUID id, Map<String, Object> payload,
        List<NoteAttachment> attachments, UserProfile actor) {
        Map<String, Object> body = strictObject(payload, DRAFT_FIELDS);
        require(body, "notes");
        boolean editLinks = body.containsKey("expectedRelatedNoteIds") || body.containsKey("relatedNoteIds");
        if (editLinks && (!body.containsKey("expectedRelatedNoteIds") || !body.containsKey("relatedNoteIds")))
            throw invalid("يجب إرسال قائمة الروابط الأصلية والجديدة معاً.");
        NoteDraftEditCommand command = new NoteDraftEditCommand(
            id, revision(body.get("expectedUpdatedAt")),
            optionalText(body.get("notes")),
            requiredBoolean(body.get("saveAsDraft")),
            requiredBoolean(body.get("markAllIndicatorsCorrect")),
            indicators(body.get("fieldValues")),
            attachments.isEmpty() ? null : attachments.getLast(),
            editLinks ? linkIds(body.get("expectedRelatedNoteIds")) : null,
            editLinks ? linkIds(body.get("relatedNoteIds")) : null,
            body.containsKey("metadata") ? metadata(body.get("metadata")) : null,
            attachments.isEmpty() ? List.of() : attachments.subList(0, attachments.size() - 1));
        NoteDraftEditRepository.EditResult updated = ownerEdits.edit(actor, command);
        return Map.of(
            "id", updated.noteId(),
            "status", updated.status().name(),
            "updatedAt", updated.updatedAt(),
            "message", "تم تحديث المذكرة بنجاح.");
    }

    @PutMapping(path = "/admin/text", consumes = MediaType.APPLICATION_JSON_VALUE)
    public Map<String, Object> editAdminText(@PathVariable UUID id,
                                             @RequestBody Map<String, Object> payload,
                                             HttpServletRequest request) {
        var actor = sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        Map<String, Object> body = strictObject(payload, ADMIN_TEXT_FIELDS);
        require(body, "notes");
        LocalDateTime updatedAt = adminEdits.updateText(actor,
            new AdminNoteTextEditCommand(
                id, revision(body.get("expectedUpdatedAt")),
                optionalText(body.get("notes"))));
        return Map.of("id", id, "updatedAt", updatedAt,
            "message", "تم تحديث نص المذكرة بنجاح.");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> strictObject(Object raw, Set<String> allowed) {
        if (!(raw instanceof Map<?, ?> map))
            throw invalid("بنية بيانات التعديل غير صالحة.");
        for (Object key : map.keySet()) {
            if (!(key instanceof String text) || !allowed.contains(text))
                throw invalid("يتضمن طلب التعديل حقلاً غير مدعوم: " + key);
        }
        return (Map<String, Object>) map;
    }

    private static void require(Map<String, Object> input, String key) {
        if (!input.containsKey(key))
            throw invalid("الحقل مطلوب: " + key);
    }

    private static NoteDraftMetadata metadata(Object raw) {
        var data = strictObject(raw, METADATA_FIELDS);
        for (String key : METADATA_FIELDS) {
            if (!key.equals("changeFacility") && !key.equals("changeType")) require(data, key);
        }
        boolean changeFacility = data.containsKey("changeFacility")
            && requiredBoolean(data.get("changeFacility"));
        boolean changeType = data.containsKey("changeType") && requiredBoolean(data.get("changeType"));
        if (changeType && changeFacility) throw invalid("غيّر نوع المذكرة والمنشأة في عمليتين منفصلتين.");
        String number = optionalText(data.get("noteNumber"));
        if (number == null || number.isBlank()) throw invalid("رقم المذكرة مطلوب.");
        // Type correction is explicit, compatible-history-only and separate
        // from facility changes. The repository verifies all locked data.
        return new NoteDraftMetadata(number,
            metadataId(data.get("companyId"), false),
            metadataId(data.get("noteTypeId"), false),
            metadataId(data.get("factoryId"), true),
            metadataId(data.get("productionLineId"), true),
            metadataDate(data.get("writingDate"), true),
            metadataDate(data.get("arrivalAt"), false), !changeFacility && !changeType, !changeType, changeType);
    }

    private static UUID metadataId(Object raw, boolean nullable) {
        if (raw == null && nullable) return null;
        if (!(raw instanceof String value)) throw invalid("معرّف البيانات الأساسية غير صالح.");
        try {
            UUID id = UUID.fromString(value);
            if (id.equals(new UUID(0, 0))) throw invalid("معرّف البيانات الأساسية فارغ.");
            return id;
        } catch (IllegalArgumentException ex) {
            throw invalid("معرّف البيانات الأساسية غير صالح.");
        }
    }

    private static LocalDate metadataDate(Object raw, boolean nullable) {
        if (raw == null && nullable) return null;
        if (!(raw instanceof String value)) throw invalid("التاريخ غير صالح.");
        try {
            return LocalDate.parse(value);
        } catch (DateTimeParseException ex) {
            throw invalid("التاريخ يجب أن يكون بصيغة YYYY-MM-DD.");
        }
    }

    private static LocalDateTime revision(Object raw) {
        if (!(raw instanceof String value))
            throw invalid("نسخة التعديل expectedUpdatedAt مطلوبة.");
        try {
            // Legacy PostgreSQL timestamp without a timezone. Do not silently
            // convert a timezone-bearing instant to an unrelated revision.
            return LocalDateTime.parse(value);
        } catch (DateTimeParseException ex) {
            throw invalid("نسخة التعديل يجب أن تكون بصيغة تاريخ ووقت محلي ISO-8601.");
        }
    }

    private static String optionalText(Object raw) {
        if (raw == null) return null; // Explicit null clears optional note text.
        if (!(raw instanceof String text))
            throw invalid("نص المذكرة غير صالح.");
        return text;
    }

    private static boolean requiredBoolean(Object raw) {
        if (!(raw instanceof Boolean flag))
            throw invalid("الخيار المنطقي مطلوب ويجب أن يكون true أو false.");
        return flag;
    }

    private static List<UUID> linkIds(Object raw) {
        if (!(raw instanceof List<?> values) || values.size() > 100)
            throw invalid("قائمة الروابط غير صالحة أو تتجاوز 100 مذكرة.");
        var ids = new ArrayList<UUID>();
        var seen = new HashSet<UUID>();
        for (Object value : values) {
            UUID id = metadataId(value, false);
            if (!seen.add(id)) throw invalid("معرّف المذكرة المرتبطة مكرر.");
            ids.add(id);
        }
        return List.copyOf(ids);
    }

    private static UUID fieldId(Object raw) {
        if (!(raw instanceof String value)) throw invalid("معرّف المؤشر غير صالح.");
        try {
            UUID id = UUID.fromString(value);
            if (id.equals(new UUID(0, 0))) throw invalid("معرّف المؤشر فارغ.");
            return id;
        } catch (IllegalArgumentException ex) {
            throw invalid("معرّف المؤشر غير صالح.");
        }
    }

    private static List<NoteDraftEditCommand.IndicatorInput> indicators(Object raw) {
        if (!(raw instanceof List<?> values) || values.size() > 250)
            throw invalid("قائمة المؤشرات مطلوبة ولا تتجاوز 250 بندًا.");
        List<NoteDraftEditCommand.IndicatorInput> parsed = new ArrayList<>();
        Set<UUID> seen = new HashSet<>();
        for (Object value : values) {
            Map<String, Object> item = strictObject(value, INDICATOR_FIELDS);
            UUID id = fieldId(item.get("fieldId"));
            if (!seen.add(id)) throw invalid("معرّف المؤشر مكرر.");
            if (!(item.get("value") instanceof String spelling))
                throw invalid("قيمة المؤشر مطلوبة.");
            IndicatorValue indicator;
            try {
                indicator = IndicatorValue.valueOf(spelling);
            } catch (IllegalArgumentException ex) {
                throw invalid("قيمة المؤشر غير معروفة.");
            }
            String reason = optionalText(item.get("inactiveReason"));
            parsed.add(new NoteDraftEditCommand.IndicatorInput(id, indicator, reason));
        }
        return List.copyOf(parsed);
    }

    private static NoteSaveValidationException invalid(String message) {
        return new NoteSaveValidationException(message);
    }

    @ExceptionHandler(UnauthenticatedMasterDataAccess.class)
    ResponseEntity<Void> unauthenticated() { return ResponseEntity.status(401).build(); }

    @ExceptionHandler({MasterDataForbiddenException.class, NoteAccessDenied.class})
    ResponseEntity<Void> forbidden() { return ResponseEntity.status(403).build(); }

    @ExceptionHandler({NoteDraftEditConflict.class, MasterDataReadOnlyException.class})
    ResponseEntity<Map<String, String>> conflict(RuntimeException ex) {
        return ResponseEntity.status(409).body(Map.of("message", ex.getMessage()));
    }

    @ExceptionHandler({NoteSaveValidationException.class, MasterDataOperationException.class})
    ResponseEntity<Map<String, String>> invalidRequest(RuntimeException ex) {
        return ResponseEntity.badRequest().body(Map.of("message", ex.getMessage()));
    }
}
