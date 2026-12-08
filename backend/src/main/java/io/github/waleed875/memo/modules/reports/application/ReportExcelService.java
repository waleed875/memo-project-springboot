package io.github.waleed875.memo.modules.reports.application;

import io.github.waleed875.memo.modules.reports.application.ReportWorkbook.*;
import java.math.*;
import java.util.*;

public final class ReportExcelService {
    private final ReportWorkbook workbook;
    public ReportExcelService(ReportWorkbook workbook){this.workbook=workbook;}
    public byte[] duplicates(ReportTable table){
        return workbook.write(List.of(tableSheet(table,"المذكرات المكررة")));
    }
    public static Sheet tableSheet(ReportTable table,String name){
        var rows=new ArrayList<Row>();
        rows.add(new Row(table.columns().stream().map(ReportTable.Column::caption).toList(),true));
        for(var row:table.rows())rows.add(new Row(table.columns().stream().map(c->row.get(c.key())).toList(),false));
        return new Sheet(name,rows,table.columns().size());
    }
    public byte[] company(CompanyDetailedReport d){return workbook.write(List.of(companySheet(d)));}
    public static Sheet companySheet(CompanyDetailedReport d){
        var rows=new ArrayList<Row>();
        var m=d.metrics();var i=d.identity();var issue=d.issue();
        heading(rows,issue.title().isBlank()?"التقرير التفصيلي لأداء الشركة":issue.title());
        add(rows,i.republicNameArabic(),i.republicNameEnglish());
        add(rows,i.ministryName(),i.ministryNameEnglish());
        add(rows,i.companyName(),i.companyNameEnglish());
        add(rows,i.administrativeLevelOne(),i.administrativeLevelOneEnglish());
        add(rows,i.administrativeLevelTwo(),i.administrativeLevelTwoEnglish());
        add(rows,i.administrativeLevelThree(),i.administrativeLevelThreeEnglish());
        add(rows,"الشركة",d.companyName());add(rows,d.filterSummary());
        add(rows,"رقم الكتاب",issue.letterNumber());add(rows,"المدينة",issue.city());
        add(rows,"التاريخ الهجري",issue.hijriDate());add(rows,"التاريخ الميلادي",issue.gregorianDate());
        add(rows,"المخاطب",issue.recipient());add(rows,"الجهة المصدرة",issue.issuerName());
        heading(rows,"مؤشرات الأداء","القيمة","الوحدة");
        add(rows,"إجمالي المذكرات",m.totalNotes());
        percent(rows,"صحة البنود",m.itemQualityPercentage());
        percent(rows,"صحة المذكرات",m.cleanReviewedNotePercent());
        add(rows,"سليمة بعد المراجعة",m.cleanReviewedNotes());
        add(rows,"مراجعة غير مكتملة",m.incompleteReviewNotes());
        add(rows,"كلها غير منطبقة",m.allNotApplicableNoteCount());
        add(rows,"مؤهلة للجودة",m.qualityEligibleNoteCount());
        add(rows,"بها أخطاء",m.errorNotes());
        percent(rows,"الالتزام بالمدة",m.timeCompliancePercentage());
        percent(rows,"نسبة المذكرات المتأثرة",m.affectedNoteRatePercentage());
        percent(rows,"نسبة عدم التكرار",m.duplicateFreePercentage());
        add(rows,"حوادث التكرار",m.duplicateIncidents());add(rows,"إعادات إرسال الشركة",m.companyResendIncidents());
        add(rows,"مذكرات الإدخال",m.entryNotes());add(rows,"إدخالات غير مربوطة",m.unlinkedEntryNotes());
        percent(rows,"تغطية المراجعة",m.reviewCoveragePercentage());add(rows,"بنود غير مراجعة",m.unreviewedItems());
        add(rows,"بنود غير منطبقة",m.notApplicableItems());add(rows,"بلا بنود متوقعة",m.noExpectedItemsNoteCount());
        add(rows,"متوسط التأخير",m.averageLateDays(),"يوم");add(rows,"أقصى تأخير",m.maximumLateDays(),"يوم");
        percent(rows,"كفاءة النموذج (يدوي)",issue.formEfficiencyIndex());
        BigDecimal mechanism=mechanism(m.entryNotes(),m.unlinkedEntryNotes());
        percent(rows,"مؤشر كفاءة الآليات",mechanism);
        percent(rows,"مؤشر الالتزام المرجح",m.totalNotes()==0?null:BigDecimal.valueOf(m.onTimeNotes()*90L+m.lateNotes()*10L).divide(BigDecimal.valueOf(m.totalNotes()),2,RoundingMode.HALF_UP));
        percent(rows,"المؤشر المركب",composite(issue.formEfficiencyIndex(),m.itemQualityPercentage(),mechanism));
        heading(rows,"الملخص التنفيذي لتقييم الأداء");
        add(rows,executiveSummary(d,mechanism));
        heading(rows,"توزيع التأخير والالتزام الزمني");
        heading(rows,"الفئة","عدد المذكرات","النسبة من الإجمالي (%)");
        distribution(rows,"ضمن المدة النظامية",m.onTimeNotes(),m.totalNotes());
        distribution(rows,"تأخير 6 - 10 أيام",m.late6To10Notes(),m.totalNotes());
        distribution(rows,"تأخير 11 - 20 يوماً",m.late11To20Notes(),m.totalNotes());
        distribution(rows,"تأخير أكثر من 20 يوماً",m.lateOver20Notes(),m.totalNotes());
        distribution(rows,"تاريخ التحرير مفقود",m.missingWritingDateNotes(),m.totalNotes());
        distribution(rows,"ترتيب التواريخ غير صالح",m.invalidDateOrderNotes(),m.totalNotes());
        heading(rows,"كفاءة ربط الآليات ومطابقة الإدخالات");
        heading(rows,"الفئة","عدد المذكرات","النسبة من الإدخالات (%)");
        distribution(rows,"مذكرات إدخال مربوطة",m.linkedEntryNotes(),m.entryNotes());
        distribution(rows,"مذكرات إدخال غير مربوطة",m.unlinkedEntryNotes(),m.entryNotes());
        heading(rows,"التطور الشهري");heading(rows,"الفترة","المذكرات","صحة البنود (%)","المذكرات السليمة (%)","عدد المذكرات السليمة");
        for(var month:d.monthly())rows.add(new Row(Arrays.asList(month.periodLabel(),month.totalNotes(),month.itemQualityPercentage(),month.cleanReviewedNotePercent(),month.cleanReviewedNotes()),false,2));
        heading(rows,"البنود الأكثر خطأً");heading(rows,"البند","عدد الأخطاء","مرات الفحص","نسبة الخطأ (%)");
        for(var f:d.fieldErrors())add(rows,f.fieldLabel(),f.errorItems(),f.checkedItems(),f.errorRate());
        heading(rows,"أداء المصانع");heading(rows,"المصنع","الإجمالي","سليمة بعد المراجعة","نسبة المذكرات السليمة (%)");
        for(var f:d.factories())add(rows,f.factoryName(),f.totalNotes(),f.cleanReviewedNotes(),f.cleanReviewedNotePercent());
        add(rows,"آخر وصول",d.lastArrivalAt());add(rows,"عدد المصانع",d.factoryCount());add(rows,"صدر بتاريخ",issue.issuedAt(),d.applicationName());
        return new Sheet("التقرير التفصيلي",rows,5,true);
    }
    static BigDecimal share(int count,int total){
        return total<=0?null:BigDecimal.valueOf(count*100L).divide(BigDecimal.valueOf(total),2,RoundingMode.HALF_UP);
    }
    private static void distribution(List<Row> rows,String label,int count,int total){
        rows.add(new Row(Arrays.asList(label,count,share(count,total)),false,2));
    }
    private static String displayedPercent(BigDecimal value){
        return value==null?"غير منطبق":value.stripTrailingZeros().toPlainString()+"%";
    }
    private static String executiveSummary(CompanyDetailedReport d,BigDecimal mechanism){
        var m=d.metrics();
        return "بلغ إجمالي مذكرات الشركة ("+m.totalNotes()+") مذكرة، ونسبة صحة البنود ("+
            displayedPercent(m.itemQualityPercentage())+")، ومذكرات سليمة بعد المراجعة ("+
            m.cleanReviewedNotes()+")، ونسبة الالتزام بالمدة ("+
            displayedPercent(m.timeCompliancePercentage())+")، ومؤشر كفاءة الآليات ("+
            displayedPercent(mechanism)+")، والمؤشر المركب ("+
            displayedPercent(composite(d.issue().formEfficiencyIndex(),m.itemQualityPercentage(),mechanism))+").";
    }
    static BigDecimal mechanism(int entries,int unlinked){
        return entries<=0?null:BigDecimal.valueOf((entries-(long)unlinked)*100L).divide(BigDecimal.valueOf(entries),2,RoundingMode.HALF_UP);
    }
    static BigDecimal composite(BigDecimal manual,BigDecimal quality,BigDecimal mechanism){
        return quality==null||mechanism==null?null:(manual==null?BigDecimal.valueOf(100):manual).add(quality).add(mechanism).divide(BigDecimal.valueOf(3),2,RoundingMode.HALF_UP);
    }
    private static void percent(List<Row> rows,String label,BigDecimal n){add(rows,label,n==null?"غير منطبق":n,"%");}
    private static void heading(List<Row> rows,Object... values){rows.add(new Row(Arrays.asList(values),true));}
    private static void add(List<Row> rows,Object... values){rows.add(new Row(Arrays.asList(values),false));}
}
