package io.github.waleed875.memo.modules.reports.application;

import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.masterdata.application.*;
import java.math.BigDecimal;
import java.time.*;
import java.util.UUID;

public final class CompanyDetailedReportService {
    private final CompanyDetailedReportReader reader;
    private final Clock clock;
    public CompanyDetailedReportService(CompanyDetailedReportReader reader,Clock clock){this.reader=reader;this.clock=clock;}
    public CompanyDetailedReport read(UserProfile actor,ReportFilter raw,String title,String letterNumber,String city,
        String hijriDate,String gregorianDate,String recipient,String issuerName,String formEfficiency) {
        if(actor==null||actor.id()==null) throw new UnauthenticatedMasterDataAccess();
        if(!"ADMIN".equals(actor.role())) throw new MasterDataForbiddenException();
        if(raw.companyId()==null||raw.companyId().equals(new UUID(0,0)))
            throw new MasterDataOperationException("اختر شركة أولاً لعرض التقرير التفصيلي.");
        if(raw.factoryId()!=null||raw.productionLineId()!=null||raw.noteTypeId()!=null||(raw.status()!=null&&!raw.status().isBlank()))
            throw new MasterDataOperationException("التقرير التفصيلي يستخدم نطاق الشركة والفترة فقط.");
        LocalDate today=LocalDate.now(clock);
        LocalDate to=raw.to()==null||raw.to().equals(LocalDate.of(9999,12,31))?today:raw.to();
        LocalDate from=raw.from()==null?to.withDayOfYear(1):raw.from();
        if(to.getYear()<2) throw new MasterDataOperationException("الفترة غير صالحة.");
        var scope=new ReportFilter(from,to,raw.dateBasis(),raw.companyId(),null,null,null,null,raw.entryCutoffDate(),null,null,null).normalized(today);
        BigDecimal efficiency=null;
        if(formEfficiency!=null&&!formEfficiency.isBlank()){
            try {efficiency=new BigDecimal(formEfficiency.strip().replace(',','.'));}
            catch(NumberFormatException ex){throw new MasterDataOperationException("كفاءة النموذج غير صالحة.");}
            if(efficiency.signum()<0||efficiency.compareTo(BigDecimal.valueOf(100))>0)
                throw new MasterDataOperationException("كفاءة النموذج يجب أن تكون بين 0 و100.");
        }
        var issue=new CompanyDetailedReport.Issue(clean(title),clean(letterNumber),clean(city),clean(hijriDate),
            clean(gregorianDate),clean(recipient),clean(issuerName),LocalDateTime.now(clock),efficiency);
        return reader.read(actor.id(),scope,issue);
    }
    private static String clean(String raw){
        String value=raw==null?"":raw.strip();
        if(value.length()>500||value.codePoints().anyMatch(Character::isISOControl)) throw new MasterDataOperationException("حقل بيانات الإصدار غير صالح.");
        return value;
    }
}
