package io.github.waleed875.memo.modules.reports.infrastructure;

import io.github.waleed875.memo.modules.reports.application.*;
import io.github.waleed875.memo.modules.reports.application.ReportWorkbook.Row;
import java.io.*;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.zip.*;
import org.springframework.stereotype.Component;

/** Native, editable Word tables and paragraphs. No macros, remote relationships,
 * external templates or embedded HTML. Values share the XLSX presentation. */
@Component
public final class OoxmlReportWordRenderer implements ReportWordRenderer {
    private static final String W="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    private static final String R="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    private static final String P="http://schemas.openxmlformats.org/package/2006/relationships";
    private static final String C="http://schemas.openxmlformats.org/package/2006/content-types";
    private static final String XML="<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>";
    private static final int WIDTH=15138;
    @Override public byte[] render(CompanyDetailedReport report){
        var sheet=ReportExcelService.companySheet(report);
        var rows=sheet.rows();
        var body=new StringBuilder();
        var identity=report.identity();
        body.append("<w:tbl>").append(tableProperties(false))
            .append(grid(2)).append("<w:tr>");
        identityCell(body,List.of(text(identity.republicNameArabic()),text(identity.ministryName()),text(identity.companyName()),
            text(identity.administrativeLevelOne()),text(identity.administrativeLevelTwo()),text(identity.administrativeLevelThree())),true);
        identityCell(body,List.of(text(identity.republicNameEnglish()),text(identity.ministryNameEnglish()),text(identity.companyNameEnglish()),
            text(identity.administrativeLevelOneEnglish()),text(identity.administrativeLevelTwoEnglish()),text(identity.administrativeLevelThreeEnglish())),false);
        body.append("</w:tr></w:tbl>");
        body.append(paragraph(text(rows.getFirst().cells().getFirst()),true,true,"center",32,true));
        body.append(paragraph("الشركة: "+report.companyName(),true,true,"center",26,true));
        body.append(paragraph(report.filterSummary(),true,false,"center",20,true));
        if(report.metrics().totalNotes()==0)
            body.append(paragraph("لا توجد بيانات للشركة المحددة ضمن الفترة المحددة.",true,false,"center",20,true));
        // Header values and company scope already appear above. The remainder
        // uses native editable Word tables and the exact shared presentation rows.
        var section=new ArrayList<Row>();
        for(Row row:rows.subList(9,rows.size())){
            if(row.heading()&&row.cells().size()==1){
                flush(body,section);
                body.append(paragraph(text(row.cells().getFirst()),true,true,"right",24,true));
            }else if(row.heading()){
                flush(body,section);
                section.add(row);
            }else section.add(row);
        }
        flush(body,section);
        body.append("<w:sectPr><w:footerReference w:type=\"default\" r:id=\"rId2\"/>")
            .append("<w:pgSz w:w=\"16838\" w:h=\"11906\" w:orient=\"landscape\"/>")
            .append("<w:pgMar w:top=\"850\" w:right=\"850\" w:bottom=\"850\" w:left=\"850\" w:header=\"450\" w:footer=\"450\" w:gutter=\"0\"/><w:bidi/></w:sectPr>");
        try(var bytes=new ByteArrayOutputStream();var zip=new ZipOutputStream(bytes,StandardCharsets.UTF_8)){
            part(zip,"[Content_Types].xml","<Types xmlns=\""+C+"\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/>"+
                "<Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/>"+
                "<Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/>"+
                "<Override PartName=\"/word/footer1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml\"/></Types>");
            part(zip,"_rels/.rels","<Relationships xmlns=\""+P+"\"><Relationship Id=\"rId1\" Type=\""+R+"/officeDocument\" Target=\"word/document.xml\"/></Relationships>");
            part(zip,"word/_rels/document.xml.rels","<Relationships xmlns=\""+P+"\"><Relationship Id=\"rId1\" Type=\""+R+"/styles\" Target=\"styles.xml\"/><Relationship Id=\"rId2\" Type=\""+R+"/footer\" Target=\"footer1.xml\"/></Relationships>");
            part(zip,"word/document.xml","<w:document xmlns:w=\""+W+"\" xmlns:r=\""+R+"\"><w:body>"+body+"</w:body></w:document>");
            part(zip,"word/styles.xml",styles());
            part(zip,"word/footer1.xml","<w:ftr xmlns:w=\""+W+"\"><w:p><w:pPr><w:jc w:val=\"center\"/></w:pPr><w:r><w:t xml:space=\"preserve\">Page </w:t></w:r>"+
                "<w:fldSimple w:instr=\"PAGE\"><w:r><w:t>1</w:t></w:r></w:fldSimple><w:r><w:t xml:space=\"preserve\"> / </w:t></w:r>"+
                "<w:fldSimple w:instr=\"NUMPAGES\"><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>");
            zip.finish();return bytes.toByteArray();
        }catch(IOException ex){throw new IllegalStateException("Word serialization failed",ex);}
    }
    private static void flush(StringBuilder body,List<Row> rows){
        if(rows.isEmpty())return;
        int width=Math.max(2,rows.stream().mapToInt(r->r.cells().size()).max().orElse(2));
        body.append("<w:tbl>").append(tableProperties(true)).append(grid(width));
        for(Row row:rows){
            body.append("<w:tr><w:trPr><w:cantSplit/>");
            if(row.heading())body.append("<w:tblHeader/>");
            body.append("</w:trPr>");
            for(int j=0;j<row.cells().size();j++){
                int span=j==row.cells().size()-1?width-j:1;
                body.append("<w:tc><w:tcPr><w:tcW w:w=\"").append(cellWidth(j,span,width)).append("\" w:type=\"dxa\"/>");
                if(span>1)body.append("<w:gridSpan w:val=\"").append(span).append("\"/>");
                if(row.heading())body.append("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"EDEBE0\"/>");
                body.append("</w:tcPr>").append(paragraph(text(row.cells().get(j)),true,row.heading()||j==0,"right",20,false)).append("</w:tc>");
            }
            body.append("</w:tr>");
        }
        body.append("</w:tbl>").append(paragraph("",true,false,"right",10,false));
        rows.clear();
    }
    private static int cellWidth(int start,int span,int columns){
        return WIDTH*(start+span)/columns-WIDTH*start/columns;
    }
    private static String grid(int columns){
        var b=new StringBuilder("<w:tblGrid>");
        for(int j=0;j<columns;j++)b.append("<w:gridCol w:w=\"").append(cellWidth(j,1,columns)).append("\"/>");
        return b.append("</w:tblGrid>").toString();
    }
    private static String tableProperties(boolean border){
        return "<w:tblPr><w:bidiVisual/><w:tblW w:w=\""+WIDTH+"\" w:type=\"dxa\"/><w:jc w:val=\"center\"/>"+
            (border?"<w:tblBorders><w:top w:val=\"single\" w:sz=\"4\" w:color=\"B9A779\"/><w:left w:val=\"single\" w:sz=\"4\" w:color=\"B9A779\"/><w:bottom w:val=\"single\" w:sz=\"4\" w:color=\"B9A779\"/><w:right w:val=\"single\" w:sz=\"4\" w:color=\"B9A779\"/><w:insideH w:val=\"single\" w:sz=\"4\" w:color=\"D9DDD7\"/><w:insideV w:val=\"single\" w:sz=\"4\" w:color=\"D9DDD7\"/></w:tblBorders>":"")+
            "<w:tblLayout w:type=\"fixed\"/></w:tblPr>";
    }
    private static void identityCell(StringBuilder body,List<String> lines,boolean rtl){
        body.append("<w:tc><w:tcPr><w:tcW w:w=\"7569\" w:type=\"dxa\"/><w:vAlign w:val=\"center\"/></w:tcPr>");
        boolean nonempty=false;
        for(String line:lines)if(!line.isBlank()){body.append(paragraph(line,rtl,true,"center",22,false));nonempty=true;}
        if(!nonempty)body.append(paragraph("",rtl,false,"center",20,false));
        body.append("</w:tc>");
    }
    private static String paragraph(String value,boolean rtl,boolean bold,String align,int size,boolean keep){
        var b=new StringBuilder("<w:p><w:pPr>");
        if(keep)b.append("<w:keepNext/>");
        b.append("<w:bidi w:val=\"").append(rtl?"1":"0").append("\"/><w:spacing w:after=\"80\"/><w:jc w:val=\"").append(align).append("\"/></w:pPr><w:r><w:rPr>");
        b.append("<w:rFonts w:ascii=\"Arial\" w:hAnsi=\"Arial\" w:cs=\"Arial\"/>");
        if(bold)b.append("<w:b/><w:bCs/>");
        b.append("<w:color w:val=\"054239\"/><w:sz w:val=\"").append(size).append("\"/><w:szCs w:val=\"").append(size).append("\"/>");
        // The paragraph is RTL, but numbers and pure Latin cells keep LTR runs.
        boolean arabic=value.codePoints().anyMatch(cp->Character.UnicodeScript.of(cp)==Character.UnicodeScript.ARABIC);
        if(rtl&&arabic)b.append("<w:rtl/>");
        b.append("</w:rPr><w:t xml:space=\"preserve\">").append(escape(value)).append("</w:t></w:r></w:p>");
        return b.toString();
    }
    private static String text(Object value){
        if(value==null)return "";
        if(value instanceof BigDecimal d)return d.toPlainString();
        if(value instanceof LocalDateTime date)return date.format(DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm"));
        return value.toString();
    }
    private static String escape(String value){
        var b=new StringBuilder();
        value.codePoints().forEach(cp->{if(cp==9||cp==10||cp==13||cp>=32&&cp<=0xd7ff||cp>=0xe000&&cp<=0xfffd||cp>=0x10000&&cp<=0x10ffff)b.appendCodePoint(cp);else b.append('\uFFFD');});
        return b.toString().replace("&","&amp;").replace("<","&lt;").replace(">","&gt;").replace("\"","&quot;").replace("'","&apos;");
    }
    private static void part(ZipOutputStream zip,String name,String value)throws IOException{
        zip.putNextEntry(new ZipEntry(name));zip.write((XML+value).getBytes(StandardCharsets.UTF_8));zip.closeEntry();
    }
    private static String styles(){
        return "<w:styles xmlns:w=\""+W+"\"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii=\"Arial\" w:hAnsi=\"Arial\" w:cs=\"Arial\"/><w:sz w:val=\"20\"/><w:szCs w:val=\"20\"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after=\"80\"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/><w:qFormat/></w:style></w:styles>";
    }
}
