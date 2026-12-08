package io.github.waleed875.memo.modules.notes.api;

import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataReadOnlyException;
import io.github.waleed875.memo.modules.masterdata.application.UnauthenticatedMasterDataAccess;
import io.github.waleed875.memo.modules.notes.application.AdminNoteAttachmentDeleteCommand;
import io.github.waleed875.memo.modules.notes.application.AdminNoteAttachmentDeleteService;
import io.github.waleed875.memo.modules.notes.application.AdminNoteAttachmentUploadCommand;
import io.github.waleed875.memo.modules.notes.application.AdminNoteAttachmentUploadService;
import io.github.waleed875.memo.modules.notes.application.NoteAccessDenied;
import io.github.waleed875.memo.modules.notes.application.NoteAttachmentDownloadService;
import io.github.waleed875.memo.modules.notes.application.NoteAttachmentNotFound;
import io.github.waleed875.memo.modules.notes.application.NoteDraftEditConflict;
import io.github.waleed875.memo.modules.notes.domain.NoteAttachment;
import io.github.waleed875.memo.modules.notes.domain.NoteAttachmentPolicy;
import io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.format.DateTimeParseException;
import java.util.Map;
import java.util.List;
import java.util.Optional;
import io.github.waleed875.memo.modules.notes.application.DownloadedNoteAttachment;
import io.github.waleed875.memo.modules.notes.application.NoteAttachmentMetadata;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/** Restricted write operations and owner-scoped downloads, never the legacy attachment routes. */
@RestController
@RequestMapping("/api/internal/notes/{id}")
public final class InternalNoteAttachmentController {
    private final AdminNoteAttachmentUploadService uploads;
    private final AdminNoteAttachmentDeleteService deletes;
    private final NoteAttachmentDownloadService downloads;
    private final SessionUserResolver sessions;

    public InternalNoteAttachmentController(
        AdminNoteAttachmentUploadService uploads,
        AdminNoteAttachmentDeleteService deletes,
        NoteAttachmentDownloadService downloads,
        SessionUserResolver sessions
    ) {
        this.uploads = uploads;
        this.deletes = deletes;
        this.downloads = downloads;
        this.sessions = sessions;
    }

    @PostMapping(path = "/admin/attachments", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Map<String, Object> upload(
        @PathVariable UUID id,
        @RequestParam("expectedUpdatedAt") String expectedUpdatedAt,
        @RequestPart("file") MultipartFile file,
        HttpServletRequest request
    ) throws IOException {
        var actor = sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        if (file.isEmpty() || file.getSize() > NoteAttachmentPolicy.MAX_BYTES)
            throw invalid("الملف فارغ أو يتجاوز 10 ميغابايت.");
        NoteAttachment attachment = new NoteAttachment(file.getOriginalFilename(), file.getBytes());
        var result = uploads.upload(actor, new AdminNoteAttachmentUploadCommand(
            id, revision(expectedUpdatedAt), attachment));
        return Map.of(
            "id", result.attachmentId(), "updatedAt", result.updatedAt(),
            "contentType", result.contentType(), "fileSize", result.fileSize(),
            "message", "تم رفع المرفق بنجاح.");
    }

    @PostMapping(path = "/admin/attachments/batch", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Map<String,Object> uploadBatch(@PathVariable UUID id,
        @RequestParam("expectedUpdatedAt") String expectedUpdatedAt,
        @RequestPart("files") List<MultipartFile> files,
        HttpServletRequest request) throws IOException {
        var actor = sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        if (!"ADMIN".equals(actor.role())) throw new MasterDataForbiddenException();
        if (files.isEmpty() || files.size() > 10) throw invalid("اختر من ملف واحد إلى عشرة ملفات.");
        long total = 0;
        for (MultipartFile file : files) {
            if (file.isEmpty() || file.getSize() > NoteAttachmentPolicy.MAX_BYTES)
                throw invalid("الملف فارغ أو يتجاوز 10 ميغابايت.");
            total += file.getSize();
            if (total > NoteAttachmentPolicy.MAX_BYTES)
                throw invalid("إجمالي حجم الدفعة لا يتجاوز 10 ميغابايت.");
        }
        var attachments = new java.util.ArrayList<NoteAttachment>();
        for (MultipartFile file : files)
            attachments.add(new NoteAttachment(file.getOriginalFilename(), file.getBytes()));
        var results = uploads.uploadBatch(actor, id, revision(expectedUpdatedAt), attachments);
        return Map.of("ids", results.stream().map(r -> r.attachmentId()).toList(),
            "updatedAt", results.getLast().updatedAt(), "message", "تم رفع جميع المرفقات بنجاح.");
    }

    @PostMapping(path = "/admin/attachments/{attachmentId}/replace", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Map<String,Object> replace(@PathVariable UUID id, @PathVariable UUID attachmentId,
        @RequestParam("expectedUpdatedAt") String expectedUpdatedAt,
        @RequestPart("file") MultipartFile file, HttpServletRequest request) throws IOException {
        var actor=sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        if (!"ADMIN".equals(actor.role())) throw new MasterDataForbiddenException();
        if (file.isEmpty() || file.getSize()>NoteAttachmentPolicy.MAX_BYTES)
            throw invalid("الملف فارغ أو يتجاوز 10 ميغابايت.");
        var result=uploads.replace(actor,id,attachmentId,revision(expectedUpdatedAt),
            new NoteAttachment(file.getOriginalFilename(),file.getBytes()));
        return Map.of("id",result.attachmentId(),"updatedAt",result.updatedAt(),
            "contentType",result.contentType(),"fileSize",result.fileSize(),"message","تم استبدال المرفق بنجاح.");
    }

    @DeleteMapping("/admin/attachments/{attachmentId}")
    public Map<String, Object> delete(
        @PathVariable UUID id, @PathVariable UUID attachmentId,
        @RequestParam("expectedUpdatedAt") String expectedUpdatedAt,
        HttpServletRequest request
    ) {
        var actor = sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        var result = deletes.delete(actor, new AdminNoteAttachmentDeleteCommand(
            id, attachmentId, revision(expectedUpdatedAt)));
        // Nullable primary name is intentionally not inserted in Map.of.
        return Map.of(
            "id", result.attachmentId(), "updatedAt", result.updatedAt(),
            "message", "تم حذف المرفق بنجاح.");
    }

    @PostMapping(path = "/owner/attachments/{attachmentId}/replace", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Map<String,Object> replaceOwned(@PathVariable UUID id, @PathVariable UUID attachmentId,
        @RequestParam("expectedUpdatedAt") String expectedUpdatedAt,
        @RequestPart("file") MultipartFile file, HttpServletRequest request) throws IOException {
        var actor = sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        if (!"DATA_ENTRY".equals(actor.role())) throw new MasterDataForbiddenException();
        if (file.isEmpty() || file.getSize() > NoteAttachmentPolicy.MAX_BYTES)
            throw invalid("الملف فارغ أو يتجاوز 10 ميغابايت.");
        var result = uploads.replaceOwned(actor, id, attachmentId, revision(expectedUpdatedAt),
            new NoteAttachment(file.getOriginalFilename(), file.getBytes()));
        return Map.of("id", result.attachmentId(), "updatedAt", result.updatedAt(),
            "contentType", result.contentType(), "fileSize", result.fileSize(), "message", "تم استبدال المرفق بنجاح.");
    }

    @DeleteMapping("/owner/attachments/{attachmentId}")
    public Map<String,Object> deleteOwned(@PathVariable UUID id, @PathVariable UUID attachmentId,
        @RequestParam("expectedUpdatedAt") String expectedUpdatedAt, HttpServletRequest request) {
        var actor = sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        var result = deletes.deleteOwned(actor, new AdminNoteAttachmentDeleteCommand(
            id, attachmentId, revision(expectedUpdatedAt)));
        return Map.of("id", result.attachmentId(), "updatedAt", result.updatedAt(),
            "message", "تم حذف المرفق بنجاح.");
    }

    @GetMapping("/attachments")
    public ResponseEntity<List<NoteAttachmentMetadata>> list(
        @PathVariable UUID id, HttpServletRequest request
    ) {
        var actor = sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        return downloads.list(actor, id)
            .map(items -> ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(items))
            .orElseGet(() -> ResponseEntity.notFound().build());
    }

    @GetMapping("/attachments/primary")
    public ResponseEntity<byte[]> primary(
        @PathVariable UUID id,
        @RequestParam(name = "preview", defaultValue = "false") boolean preview,
        HttpServletRequest request
    ) {
        var actor = sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        return response(downloads.findPrimary(actor, id), preview);
    }

    @GetMapping("/attachments/{attachmentId}")
    public ResponseEntity<byte[]> download(
        @PathVariable UUID id, @PathVariable UUID attachmentId,
        @RequestParam(name = "preview", defaultValue = "false") boolean preview,
        HttpServletRequest request
    ) {
        var actor = sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        return response(downloads.find(actor, id, attachmentId), preview);
    }

    @GetMapping("/source/invoices/{invoiceId}/attachment")
    public ResponseEntity<byte[]> invoiceAttachment(@PathVariable UUID id, @PathVariable UUID invoiceId,
        @RequestParam(name = "preview", defaultValue = "false") boolean preview, HttpServletRequest request) {
        var actor = sessions.resolve(request).orElseThrow(UnauthenticatedMasterDataAccess::new);
        return response(downloads.findInvoice(actor, id, invoiceId), preview);
    }

    private ResponseEntity<byte[]> response(Optional<DownloadedNoteAttachment> file, boolean preview) {
        if (file.isEmpty()) return ResponseEntity.notFound().build();
        var value = file.get();
        byte[] bytes = value.bytes();
        MediaType type = MediaType.APPLICATION_OCTET_STREAM;
        if (preview) {
            // Validate the actual stored bytes, not a client-supplied MIME type.
            // Only PDF and browser-supported raster images are previewable.
            // Keep attachment disposition: React fetches the validated bytes.
            String detected;
            try {
                detected = NoteAttachmentPolicy.validate(new NoteAttachment(value.fileName(), bytes));
            } catch (NoteSaveValidationException invalidFile) {
                return ResponseEntity.status(415).cacheControl(CacheControl.noStore()).build();
            }
            if (!List.of(MediaType.APPLICATION_PDF_VALUE, "image/png", "image/jpeg", "image/gif", "image/bmp").contains(detected)) {
                return ResponseEntity.status(415).cacheControl(CacheControl.noStore()).build();
            }
            type = MediaType.parseMediaType(detected);
        }
        return ResponseEntity.ok()
            .contentType(type)
            .contentLength(bytes.length)
            .cacheControl(CacheControl.noStore())
            .header("X-Content-Type-Options", "nosniff")
            .header(HttpHeaders.CONTENT_DISPOSITION,
                ContentDisposition.attachment()
                    .filename(safeName(value.fileName()), StandardCharsets.UTF_8)
                    .build().toString())
            .body(bytes);
    }

    static String safeName(String input) {
        StringBuilder safe = new StringBuilder();
        for (char c : input.toCharArray()) {
            if (safe.length() >= 150) break;
            if (Character.isISOControl(c) || c == '/' || c == 92 || c == '"' || c == ';')
                safe.append('_');
            else safe.append(c);
        }
        if (safe.isEmpty() || safe.toString().isBlank()) return "attachment";
        return safe.toString();
    }

    private static LocalDateTime revision(String input) {
        try {
            return LocalDateTime.parse(input);
        } catch (DateTimeParseException ex) {
            throw invalid("نسخة التعديل يجب أن تكون تاريخًا محليًا ISO-8601 دون منطقة زمنية.");
        }
    }
    private static NoteSaveValidationException invalid(String message) {
        return new NoteSaveValidationException(message);
    }

    @ExceptionHandler(UnauthenticatedMasterDataAccess.class)
    ResponseEntity<Void> unauthorized() { return ResponseEntity.status(401).build(); }
    @ExceptionHandler({MasterDataForbiddenException.class, NoteAccessDenied.class})
    ResponseEntity<Void> forbidden() { return ResponseEntity.status(403).build(); }
    @ExceptionHandler(NoteAttachmentNotFound.class)
    ResponseEntity<Void> missing() { return ResponseEntity.notFound().build(); }
    @ExceptionHandler({NoteDraftEditConflict.class, MasterDataReadOnlyException.class})
    ResponseEntity<Map<String, String>> conflict(RuntimeException error) {
        return ResponseEntity.status(409).body(Map.of("message", error.getMessage()));
    }
    @ExceptionHandler(NoteSaveValidationException.class)
    ResponseEntity<Map<String, String>> badRequest(NoteSaveValidationException error) {
        return ResponseEntity.badRequest().body(Map.of("message", error.getMessage()));
    }
}
