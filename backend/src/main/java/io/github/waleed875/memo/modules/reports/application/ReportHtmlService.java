package io.github.waleed875.memo.modules.reports.application;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import io.github.waleed875.memo.modules.reports.application.ReportWorkbook.*;

/** Self-contained, script-free print documents; uses the same presentation rows
 * as XLSX so all numeric values and null states stay consistent. */
public final class ReportHtmlService {
    public String company(CompanyDetailedReport data) {
        var sheet=ReportExcelService.companySheet(data);
        String title=String.valueOf(sheet.rows().getFirst().cells().getFirst());
        var b=start(title,false);
        b.append("<header class=\"official\"><div class=\"identity\" lang=\"ar\">");
        var i=data.identity();
        for(String line:new String[]{i.republicNameArabic(),i.ministryName(),i.companyName(),i.administrativeLevelOne(),i.administrativeLevelTwo(),i.administrativeLevelThree()})
            if(line!=null&&!line.isBlank())b.append("<div>").append(escape(line)).append("</div>");
        b.append("</div><div class=\"brand\"><img alt=\"شعار الجمهورية العربية السورية\" src=\"").append(ReportBrand.logoDataUri()).append("\" width=\"84\" height=\"64\" /></div><div class=\"identity\" lang=\"en\" dir=\"ltr\">");
        for(String line:new String[]{i.republicNameEnglish(),i.ministryNameEnglish(),i.companyNameEnglish(),i.administrativeLevelOneEnglish(),i.administrativeLevelTwoEnglish(),i.administrativeLevelThreeEnglish()})
            if(line!=null&&!line.isBlank())b.append("<div>").append(escape(line)).append("</div>");
        b.append("</div></header><h1>").append(escape(title)).append("</h1><p class=\"scope\">").append(escape(data.companyName())).append(" | ").append(escape(data.filterSummary())).append("</p>");
        // Skip title and six identity rows, already rendered in the official header.
        // Company and filter appear above the table, but remain in XLSX rows.
        var rows=sheet.rows().subList(9,sheet.rows().size());
        boolean open=false;
        String section="";
        for(Row row:rows){
            if(row.heading() && row.cells().size()==1){
                if(open)b.append("</tbody></table>");
                section=value(row.cells().getFirst());
                b.append("<h2>").append(escape(section)).append("</h2><table><tbody>");
                open=true;
                continue;
            }
            if(!open){b.append("<table><tbody>");open=true;}
            if(!row.heading() && section.equals("الملخص التنفيذي لتقييم الأداء") && row.cells().size()==1){
                b.append("<tr><td colspan=\"5\" class=\"summary\">").append(escape(value(row.cells().getFirst()))).append("</td></tr>");
            }else if(!row.heading() && (section.equals("توزيع التأخير والالتزام الزمني") || section.equals("كفاءة ربط الآليات ومطابقة الإدخالات")) && row.cells().size()==3){
                renderDistribution(b,row);
            }else if(!row.heading() && section.equals("التطور الشهري") && row.cells().size()==5){
                var cells=row.cells();
                b.append("<tr><th scope=\"row\">").append(escape(value(cells.get(0)))).append("</th><td>")
                    .append(escape(value(cells.get(1)))).append("</td><td>");
                renderRate(b,cells.get(2));
                b.append("</td><td>").append(escape(value(cells.get(3)))).append("</td><td>")
                    .append(escape(value(cells.get(4)))).append("</td></tr>");
            }else renderRow(b,row,sheet.width(),true);
        }
        if(open)b.append("</tbody></table>");
        return end(b);
    }

    public String table(ReportTable table){
        var sheet=ReportExcelService.tableSheet(table,table.reportKey());
        var b=start(table.title(),true);
        b.append("<h1>").append(escape(table.title())).append("</h1><p class=\"scope\">عدد السجلات: ").append(table.rowCount()).append("</p>");
        b.append("<table><thead>");
        renderRow(b,sheet.rows().getFirst(),sheet.width(),false);
        b.append("</thead><tbody>");
        for(Row row:sheet.rows().subList(1,sheet.rows().size()))renderRow(b,row,sheet.width(),false);
        if(table.rowCount()==0)b.append("<tr><td colspan=\"").append(Math.max(1,sheet.width())).append("\">لا توجد سجلات ضمن النطاق المحدد.</td></tr>");
        b.append("</tbody></table>");
        return end(b);
    }
    /** Wide reconciliation tables are printed as labelled records, so none of
     * the 24 incident columns are lost outside an A4 sheet. */
    public String tableForPdf(ReportTable table){
        if(table.rowCount()>250)
            throw new io.github.waleed875.memo.modules.masterdata.application.MasterDataOperationException("تصدير PDF يدعم حتى 250 سجلاً. استخدم Excel أو ضيّق الفترة.");
        var b=start(table.title(),false);
        b.append("<h1>").append(escape(table.title())).append("</h1><p class=\"scope\">عدد السجلات: ").append(table.rowCount()).append("</p>");
        int index=0;
        for(var record:table.rows()){
            b.append("<h2>السجل ").append(++index).append("</h2><table><thead><tr><th>الحقل</th><th>القيمة</th></tr></thead><tbody>");
            for(var column:table.columns()){
                b.append("<tr><th scope=\"row\">").append(escape(column.caption())).append("</th><td>")
                    .append(escape(value(record.get(column.key())))).append("</td></tr>");
            }
            b.append("</tbody></table>");
        }
        if(index==0)b.append("<p>لا توجد سجلات ضمن النطاق المحدد.</p>");
        return end(b);
    }
    private static void renderDistribution(StringBuilder b,Row row){
        var cells=row.cells();
        Object rate=cells.get(2);
        b.append("<tr><th scope=\"row\">").append(escape(value(cells.get(0))))
            .append("</th><td>").append(escape(value(cells.get(1)))).append("</td><td colspan=\"3\">");
        renderRate(b,rate);
        b.append("</td></tr>");
    }
    private static void renderRate(StringBuilder b,Object rate){
        if(rate instanceof BigDecimal n){
            String width=n.max(BigDecimal.ZERO).min(BigDecimal.valueOf(100)).stripTrailingZeros().toPlainString();
            b.append("<div class=\"rate-track\"><div class=\"rate-bar\" style=\"width:").append(width)
                .append("%\">&#160;</div></div>");
            b.append(escape(value(n))).append("%");
        }else b.append("غير منطبق");
    }
    private static void renderRow(StringBuilder b,Row row,int width,boolean labelled){
        b.append("<tr>");
        List<?> cells=row.cells();
        for(int j=0;j<cells.size();j++){
            boolean header=row.heading()||labelled&&j==0;
            String tag=header?"th":"td";
            b.append("<").append(tag);
            if(header)b.append(row.heading()?" scope=\"col\"":" scope=\"row\"");
            if(j==cells.size()-1&&width>cells.size())b.append(" colspan=\"").append(width-cells.size()+1).append("\"");
            b.append(">").append(escape(value(cells.get(j)))).append("</").append(tag).append(">");
        }
        b.append("</tr>");
    }
    private static String value(Object v){
        if(v==null)return "—";
        if(v instanceof BigDecimal d)return d.toPlainString();
        if(v instanceof LocalDateTime d)return d.format(DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm"));
        return v.toString();
    }
    private static String escape(String s){
        if(s==null)return "";
        var valid=new StringBuilder();
        s.codePoints().forEach(cp->{if(cp==9||cp==10||cp==13||cp>=32&&cp<=0xd7ff||cp>=0xe000&&cp<=0xfffd||cp>=0x10000&&cp<=0x10ffff)valid.appendCodePoint(cp);else valid.append("\uFFFD");});
        return valid.toString().replace("&","&amp;").replace("<","&lt;").replace(">","&gt;").replace("\"","&quot;").replace("'","&#39;");
    }
    private static StringBuilder start(String title,boolean landscape){
        return new StringBuilder("<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"UTF-8\" /><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" /><title>")
            .append(escape(title)).append("</title><style>@page{size:A4 ").append(landscape?"landscape":"portrait").append(";margin:12mm}").append("""
            *{box-sizing:border-box}
            body{margin:0;background:#f4f5f2;color:#19352f;font:14px/1.6 Arial,Tahoma,sans-serif}
            main{margin:24px auto;max-width:1200px;background:white;padding:28px;border-top:5px solid #b9a77a}
            header.official{display:grid;grid-template-columns:1fr 84px 1fr;gap:16px;border-bottom:2px solid #b9a77a;padding-bottom:12px}
            .brand{text-align:center;align-self:center}
            .identity{text-align:center;font-weight:bold}
            h1{font-size:24px;text-align:center;color:#054239}
            h2{font-size:16px;background:#f8f5eb;padding:8px;border-right:4px solid #b9a77a;break-after:avoid}
            .scope{text-align:center;color:#4b5d56;overflow-wrap:anywhere}
            table{width:100%;border-collapse:collapse;margin:12px 0 22px;font-size:12px;table-layout:auto}
            th,td{border:1px solid #d9ddd7;text-align:right;padding:6px;vertical-align:top;overflow-wrap:anywhere;white-space:pre-wrap}
            th{background:#f8f5eb;color:#054239}
            thead{display:table-header-group}
            tr{break-inside:avoid}
            .summary{background:#edebe0;font-weight:bold;padding:10px}
            .rate-track{background:#edebe0;width:100%;height:8px;margin-bottom:4px}
            .rate-bar{background:#428177;height:8px}
            .hint{background:#f8f5eb;padding:10px;text-align:center}
            @media print{body{background:white}main{margin:0;padding:0;max-width:none;border:0}.hint{display:none}th{print-color-adjust:exact;-webkit-print-color-adjust:exact}table{font-size:10px}}
            </style></head><body><main><p class="hint">لطباعة التقرير أو حفظه PDF استخدم أمر الطباعة في المتصفح.</p>
            """);
    }
    private static String end(StringBuilder b){return b.append("</main></body></html>").toString();}
}
