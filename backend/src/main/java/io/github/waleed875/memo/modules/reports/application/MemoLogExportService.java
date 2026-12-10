package io.github.waleed875.memo.modules.reports.application;

import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataOperationException;
import io.github.waleed875.memo.modules.reports.application.ReportWorkbook.*;
import java.math.*;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;

public final class MemoLogExportService {
    static final List<String> TYPES=List.of("ENTRY","EXIT","TRANSFER","DELIVERY");
    static final List<String> TYPE_NAMES=List.of("الإدخال","الإخراج","المناقلة","التسليم");
    private static final List<String> BASIC=List.of("المعرف الثابت","رمز نوع المذكرة","نوع المذكرة","معرف الشركة","الشركة",
        "المصنع","خط الإنتاج","رقم المذكرة","رقم المذكرة المرتبطة","تاريخ التحرير","تاريخ الوصول","الحالة","المدخل","ملاحظات");
    private static final String ALTERNATIVE="المقابل البديل المسجل";
    private final ReportCenterService center;
    private final MemoLogDatasetReader reader;
    private final ReportWorkbook workbook;
    private final Clock clock;
    public MemoLogExportService(ReportCenterService center,MemoLogDatasetReader reader,ReportWorkbook workbook,Clock clock){
        this.center=center;this.reader=reader;this.workbook=workbook;this.clock=clock;
    }
    public byte[] export(UserProfile actor,ReportFilter filter){
        center.catalog(actor);
        if(filter==null)throw new MasterDataOperationException("معايير التقرير مطلوبة.");
        return workbook.write(sheets(reader.read(actor.id(),filter.normalized(LocalDate.now(clock)))));
    }
    private static final class Count {
        long notes,correct,follow;
        void item(int flag){if(flag==0)correct++;else follow++;}
        BigDecimal rate(){return ratio(correct,correct+follow);}
    }
    private record Key(String dimension,String label,String identity){}
    private static BigDecimal ratio(long correct,long total){
        return total==0?null:BigDecimal.valueOf(correct).multiply(BigDecimal.valueOf(100)).divide(BigDecimal.valueOf(total),2,RoundingMode.HALF_EVEN);
    }
    private static Row row(Object... values){return new Row(Arrays.asList(values),false);}
    private static List<Row> table(String... headers){var rows=new ArrayList<Row>();rows.add(new Row(List.of(headers),true));return rows;}
    private static Sheet sheet(String name,List<Row> rows){return new Sheet(name,rows,rows.getFirst().cells().size());}
    private static void summary(List<Row> rows,String label,Number value,String unit,String definition){
        rows.add(row(label,value,unit,value==null?"لا توجد بيانات":"متاح",definition));
    }
    public static List<Sheet> sheets(MemoLogDataset d){
        var summary=table("المؤشر","القيمة","الوحدة","حالة البيانات","التعريف");
        var companies=table("معرف الشركة","الشركة","فعالة","عدد المذكرات");
        var noteCaptions=new ArrayList<>(BASIC);noteCaptions.add(ALTERNATIVE);
        var notes=new ArrayList<Row>();notes.add(new Row(noteCaptions,true));
        var items=table("المعرف الثابت","نوع المذكرة","الشركة","رقم المذكرة","البند","علامة المتابعة","نتيجة البند");
        var audit=table("البند","الإجمالي","الصحيح","يحتاج متابعة","نسبة الصحة");
        var statistics=table("نوع التجميع","الاسم","إجمالي المذكرات","البنود الصحيحة","بنود تحتاج متابعة","نسبة الصحة");
        Map<String,List<MemoLogDataset.Field>> fields=new LinkedHashMap<>();
        Map<String,List<Row>> typeRows=new LinkedHashMap<>();
        for(String type:TYPES){
            var defs=d.fields().stream().filter(f->type.equals(f.typeCode())).toList();
            fields.put(type,defs);
            var captions=new ArrayList<>(BASIC);
            captions.addAll(List.of("أساس التاريخ","بداية الفترة","نهاية الفترة","قطع تاريخ الوصول"));
            defs.forEach(f->captions.add(f.caption()));
            captions.add(ALTERNATIVE);
            var rows=new ArrayList<Row>();rows.add(new Row(captions,true));typeRows.put(type,rows);
        }
        Comparator<Key> order=Comparator.comparing(Key::dimension).thenComparing(Key::label).thenComparing(Key::identity);
        Map<Key,Count> audits=new TreeMap<>(order),stats=new TreeMap<>(order);
        long correct=0,follow=0;
        for(String type:TYPES){
            for(var n:d.notes()){
                if(!type.equals(n.typeCode()))continue;
                var base=Arrays.asList(n.id(),n.typeCode(),n.typeName(),n.companyId(),n.company(),n.factory(),n.line(),n.number(),
                    n.linkedNumber(),n.writing(),n.arrival(),n.status(),n.creator(),n.notes());
                var noteRow=new ArrayList<Object>(base);noteRow.add(n.alternativeCounterpart());
                notes.add(new Row(noteRow,false));
                var raw=new ArrayList<Object>(base);
                raw.add("ArrivalDate".equals(d.scope().dateBasis())?"تاريخ الوصول":"تاريخ الكتابة");
                raw.add(d.scope().from().equals(LocalDate.of(1,1,1))?null:d.scope().from());raw.add(d.scope().to());raw.add(d.scope().entryCutoffDate());
                String month=n.arrival()==null?"غير محدد":n.arrival().format(DateTimeFormatter.ofPattern("yyyy/MM"));
                var keys=List.of(new Key("الشركة",n.company().isBlank()?"غير محددة":n.company(),String.valueOf(n.companyId())),
                    new Key("الحالة",n.status(),n.status()),new Key("الشهر",month,month));
                for(var key:keys)stats.computeIfAbsent(key,k->new Count()).notes++;
                for(var field:fields.get(type)){
                    int flag=Objects.equals(n.values().get(field.id()),1)?0:1;
                    raw.add(flag);
                    items.add(row(n.id(),n.typeName(),n.company(),n.number(),field.caption(),flag,flag==0?"صحيح":"يحتاج متابعة"));
                    audits.computeIfAbsent(new Key(type,field.caption(),field.id().toString()),k->new Count()).item(flag);
                    for(var key:keys)stats.get(key).item(flag);
                    if(flag==0)correct++;else follow++;
                }
                // Append after existing indicators to preserve legacy column positions.
                raw.add(n.alternativeCounterpart());
                typeRows.get(type).add(new Row(raw,false));
            }
        }
        for(var c:d.companies()){
            companies.add(row(c.id(),c.name(),c.active(),c.noteCount()));
            summary.add(row("مذكرات الشركة",c.noteCount(),"مذكرة",c.noteCount()==0?"لا توجد بيانات":"متاح",c.name()));
        }
        summary(summary,"إجمالي الشركات",d.companies().size(),"شركة","الشركات غير المحذوفة ضمن النطاق، بما فيها ذات الصفر.");
        summary(summary,"إجمالي المذكرات",notes.size()-1,"مذكرة","المذكرات الفعلية ضمن نطاق التصدير.");
        summary(summary,"إجمالي البنود",correct+follow,"بند","كل بند نشط ظهر في المذكرات.");
        summary(summary,"البنود الصحيحة",correct,"بند","قيمة الحقل الصحيحة.");
        summary(summary,"بنود تحتاج متابعة",follow,"بند","كل قيمة غير صحيحة أو مفقودة.");
        summary(summary,"نسبة الصحة",ratio(correct,correct+follow),"%","الصحيح ÷ إجمالي البنود × 100.");
        audits.forEach((k,v)->audit.add(row(k.dimension()+" — "+k.label(),v.correct+v.follow,v.correct,v.follow,v.rate())));
        stats.forEach((k,v)->statistics.add(row(k.dimension(),k.label(),v.notes,v.correct,v.follow,v.rate())));
        var result=new ArrayList<Sheet>(List.of(sheet("ملخص عام",summary),sheet("الشركات",companies),sheet("المذكرات",notes),
            sheet("بنود المذكرات",items),sheet("نتائج التدقيق",audit),sheet("الإحصاءات",statistics)));
        for(int i=0;i<TYPES.size();i++)result.add(sheet(TYPE_NAMES.get(i),typeRows.get(TYPES.get(i))));
        return result;
    }
}
