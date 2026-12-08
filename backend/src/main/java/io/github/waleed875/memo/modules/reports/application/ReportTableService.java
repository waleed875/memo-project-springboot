package io.github.waleed875.memo.modules.reports.application;

import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataOperationException;
import java.time.Clock;
import java.time.LocalDate;

public final class ReportTableService {
    private final ReportCenterService center;
    private final ReportTableReader reader;
    private final Clock clock;
    public ReportTableService(ReportCenterService center,ReportTableReader reader,Clock clock) {
        this.center=center;this.reader=reader;this.clock=clock;
    }
    public ReportTable read(UserProfile actor,String key,ReportFilter filter) {
        var report=center.catalog(actor).stream().filter(r->r.key().equalsIgnoreCase(key)).findFirst()
            .orElseThrow(ReportNotFound::new);
        if(report.isCompanyDetailed()) throw new MasterDataOperationException("التقرير التفصيلي يحتاج مسار بيانات الشركة المخصص.");
        if(filter==null) throw new MasterDataOperationException("معايير التقرير مطلوبة.");
        return reader.read(actor.id(),report,filter.normalized(LocalDate.now(clock)));
    }
}
