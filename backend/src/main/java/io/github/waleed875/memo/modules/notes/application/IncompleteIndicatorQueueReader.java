package io.github.waleed875.memo.modules.notes.application;

import io.github.waleed875.memo.modules.notes.domain.NoteStatus;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

public interface IncompleteIndicatorQueueReader {
    Page search(UUID actorId, Filter filter);

    record Filter(UUID companyId, UUID noteTypeId, UUID fieldId, UUID createdBy,
                  LocalDate from, LocalDate to, int pageNumber, int pageSize, String search) {
        public Filter(UUID companyId, UUID noteTypeId, UUID fieldId, UUID createdBy,
                      LocalDate from, LocalDate to, int pageNumber, int pageSize) {
            this(companyId, noteTypeId, fieldId, createdBy, from, to, pageNumber, pageSize, null);
        }
        public Filter {
            search = search == null ? "" : search.strip();
            if (search.length() > 200) throw new IllegalArgumentException("نص البحث طويل جداً.");
            pageNumber = Math.max(1, pageNumber);
            pageSize = Math.clamp(pageSize, 1, 200);
            if (from != null && to != null && from.isAfter(to)) {
                throw new IllegalArgumentException("تاريخ البداية يجب ألا يتجاوز تاريخ النهاية.");
            }
        }
    }

    record Item(UUID noteId, UUID fieldId, String fieldName, String noteNumber,
                String companyName, String noteTypeName, String factoryName,
                String productionLineName, LocalDate arrivalAt, LocalDate writingDate,
                NoteStatus status, LocalDateTime updatedAt, UUID createdBy,
                String createdByName, LocalDateTime createdAt, int sortOrder,
                String currentValue, int incompleteFieldCount, int queueTotalCount) {}

    record Page(List<Item> items, long totalCount, int pageNumber, int pageSize, int totalPages) {
        public Page { items = List.copyOf(items); }
    }
}
