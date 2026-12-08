package io.github.waleed875.memo.modules.audit.application;

import io.github.waleed875.memo.modules.masterdata.application.MasterDataOperationException;
import io.github.waleed875.memo.modules.notes.application.NoteDuplicateClassification;
import io.github.waleed875.memo.modules.notes.domain.NoteNumberNormalizer;
import java.time.LocalDate;
import java.util.UUID;

public record AuditLogFilter(UUID userId,String actionType,String duplicateClassification,UUID companyId,
    String noteNumber,String descriptionSearch,boolean duplicateAttemptsOnly,String tableName,
    LocalDate from,LocalDate to,int pageNumber,int pageSize) {
    public AuditLogFilter {
        if(from!=null && to!=null && from.isAfter(to))
            throw new MasterDataOperationException("تاريخ البداية يجب ألا يكون بعد تاريخ النهاية.");
        if((from!=null&&(from.getYear()<1||from.getYear()>9999))||(to!=null&&(to.getYear()<1||to.getYear()>9999)))
            throw new MasterDataOperationException("الفترة الزمنية غير صالحة.");
        actionType=clean(actionType,100);
        duplicateClassification=clean(duplicateClassification,100);
        if(duplicateClassification!=null){
            try{NoteDuplicateClassification.valueOf(duplicateClassification);}
            catch(IllegalArgumentException ex){throw new MasterDataOperationException("تصنيف التكرار غير صالح.");}
        }
        noteNumber=NoteNumberNormalizer.normalize(clean(noteNumber,200));
        descriptionSearch=clean(descriptionSearch,500);
        tableName=clean(tableName,201);
        pageNumber=Math.max(1,pageNumber);pageSize=Math.min(200,Math.max(1,pageSize));
    }
    private static String clean(String raw,int max){
        if(raw==null||raw.isBlank())return null;
        var s=raw.strip();
        if(s.length()>max||s.codePoints().anyMatch(Character::isISOControl))
            throw new MasterDataOperationException("قيمة تصفية سجل التدقيق غير صالحة.");
        return s;
    }
}
