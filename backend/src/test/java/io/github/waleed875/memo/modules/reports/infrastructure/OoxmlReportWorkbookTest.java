package io.github.waleed875.memo.modules.reports.infrastructure;

import static org.junit.jupiter.api.Assertions.*;
import io.github.waleed875.memo.modules.reports.application.ReportWorkbook.*;
import java.io.*;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.*;
import javax.xml.parsers.DocumentBuilderFactory;
import org.junit.jupiter.api.Test;

class OoxmlReportWorkbookTest {
    @Test void writesValidRtlPackageWithSafeStringsAndMissingValues() throws Exception {
        byte[] bytes=new OoxmlReportWorkbook().write(List.of(
            new Sheet("DUPLICATES",List.of(new Row(List.of("رقم المذكرة","النسبة","ملاحظة"),true),
                new Row(Arrays.asList("001234567890123456789",new BigDecimal("70.00"),"=HYPERLINK(\"https://example.invalid\")"),false),
                new Row(Arrays.asList("أ & <ب>",null,"_x0041_"),false)),3),
            new Sheet("التقرير التفصيلي",List.of(new Row(List.of("مؤشر كفاءة الآليات",70),false)),2)));
        Map<String,String> parts=new HashMap<>();
        try(var zip=new ZipInputStream(new ByteArrayInputStream(bytes),StandardCharsets.UTF_8)){
            for(ZipEntry e;(e=zip.getNextEntry())!=null;) {
                byte[] xml=zip.readAllBytes();
                var parser=DocumentBuilderFactory.newInstance();
                parser.setNamespaceAware(true);
                parser.newDocumentBuilder().parse(new ByteArrayInputStream(xml));
                parts.put(e.getName(),new String(xml,StandardCharsets.UTF_8));
            }
        }
        assertEquals(7,parts.size());
        assertTrue(parts.get("xl/workbook.xml").contains("DUPLICATES"));
        assertTrue(parts.get("xl/workbook.xml").contains("التقرير التفصيلي"));
        var sheet=parts.get("xl/worksheets/sheet1.xml");
        assertTrue(sheet.contains("rightToLeft=\"1\""));
        assertTrue(sheet.contains("001234567890123456789"));
        assertTrue(sheet.contains("<v>70.00</v>"));
        assertTrue(sheet.contains("t=\"inlineStr\""));
        assertTrue(sheet.contains("=HYPERLINK"));
        assertFalse(sheet.contains("<f>"));
        assertFalse(sheet.contains("r=\"B3\""));
        assertTrue(sheet.contains("أ &amp; &lt;ب&gt;"));
        assertTrue(sheet.contains("_x005F_x0041_"));
    }
    @Test void officialSheetEmbedsEmblemAndBarsOnlyForNumericRates() throws Exception {
        byte[] bytes=new OoxmlReportWorkbook().write(List.of(new Sheet("Official",List.of(
            new Row(List.of("Title"),true),
            new Row(List.of("linked",7,new BigDecimal("70.00")),false,2),
            new Row(Arrays.asList("empty",0,null),false,2)),5,true)));
        Map<String,String> parts=new HashMap<>();
        try(var zip=new ZipInputStream(new ByteArrayInputStream(bytes))){
            for(ZipEntry e;(e=zip.getNextEntry())!=null;){
                byte[] data=zip.readAllBytes();
                if(e.getName().endsWith(".png")){
                    assertArrayEquals(io.github.waleed875.memo.modules.reports.application.ReportBrand.logoPng(),data);
                    continue;
                }
                DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(new ByteArrayInputStream(data));
                parts.put(e.getName(),new String(data,StandardCharsets.UTF_8));
            }
        }
        String sheet=parts.get("xl/worksheets/sheet1.xml");
        assertTrue(sheet.contains("sqref=\"C2\""));
        assertTrue(sheet.contains("<dataBar"));
        assertTrue(sheet.contains("<v>70.00</v>"));
        assertFalse(sheet.contains("r=\"C3\""));
        assertTrue(sheet.contains("<drawing r:id=\"rId1\""));
        assertTrue(parts.get("xl/drawings/drawing1.xml").contains("r:embed=\"rId1\""));
        assertTrue(parts.get("xl/drawings/_rels/drawing1.xml.rels").contains("../media/report-logo.png"));
    }
}
