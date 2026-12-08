package io.github.waleed875.memo.modules.reports.application;

import io.github.waleed875.memo.modules.masterdata.application.MasterDataOperationException;
import java.time.LocalDate;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

public record ReportFilter(LocalDate from,LocalDate to,String dateBasis,UUID companyId,UUID factoryId,
    UUID productionLineId,UUID noteTypeId,String status,LocalDate entryCutoffDate,UUID createdBy,UUID noteId,Boolean hasWritingDate) {
    public ReportFilter normalized(LocalDate today) {
        var start=from==null?LocalDate.of(1,1,1):from;
        var end=to==null||to.equals(LocalDate.of(9999,12,31))?today:to;
        if(start.isAfter(end)||start.getYear()<1||end.getYear()>9999)
            throw new MasterDataOperationException("الفترة الزمنية غير صالحة.");
        String state=status==null||status.isBlank()?null:status.strip().toUpperCase(Locale.ROOT);
        if(state!=null&&!Set.of("DRAFT","COMPLETE","HAS_ERRORS","NEEDS_REVIEW","UNDER_REVIEW","RETURNED_FOR_CORRECTION","APPROVED").contains(state))
            throw new MasterDataOperationException("حالة المذكرة غير صالحة.");
        return new ReportFilter(start,end,"ArrivalDate".equalsIgnoreCase(dateBasis)?"ArrivalDate":"WritingDate",
            companyId,factoryId,productionLineId,noteTypeId,state,entryCutoffDate,createdBy,noteId,hasWritingDate);
    }
}
