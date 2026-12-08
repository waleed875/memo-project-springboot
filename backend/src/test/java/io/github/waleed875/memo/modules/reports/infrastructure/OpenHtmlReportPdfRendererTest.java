package io.github.waleed875.memo.modules.reports.infrastructure;

import static org.junit.jupiter.api.Assertions.*;
import io.github.waleed875.memo.modules.reports.application.*;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataOperationException;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledOnOs;
import org.junit.jupiter.api.condition.OS;

class OpenHtmlReportPdfRendererTest {
    @Test @EnabledOnOs(OS.LINUX)
    void rendersRealPagedPdfWithEmbeddedFontsAndSearchableMemoNumber() throws Exception {
        var columns=List.of(new ReportTable.Column("number","number","رقم المذكرة","String"),
            new ReportTable.Column("company","company","الشركة","String"));
        var rows=new ArrayList<Map<String,Object>>();
        for(int n=0;n<30;n++)rows.add(Map.of("number","008812"+n,"company","شركة دمشق — Damascus"));
        var table=new ReportTable("MemoLogExport","سجل المذكرات",columns,rows,rows.size());
        var bytes=new OpenHtmlReportPdfRenderer("/usr/share/fonts/truetype/dejavu")
            .render(new ReportHtmlService().tableForPdf(table));
        assertEquals("%PDF-",new String(bytes,0,5,StandardCharsets.US_ASCII));
        try(var pdf=Loader.loadPDF(bytes)){
            assertTrue(pdf.getNumberOfPages()>1);
            var text=new PDFTextStripper().getText(pdf);
            assertTrue(text.contains("0088120"));
            assertTrue(text.contains("00881229"));
            assertTrue(text.contains("Damascus"));
            assertTrue(text.codePoints().anyMatch(cp->Character.UnicodeScript.of(cp)==Character.UnicodeScript.ARABIC));
            assertTrue(text.replaceAll("\\s+","").contains("1/"+pdf.getNumberOfPages()));
            boolean embedded=false;
            for(var page:pdf.getPages()){
                var resources=page.getResources();
                for(var name:resources.getFontNames())
                    if(resources.getFont(name).isEmbedded())embedded=true;
            }
            assertTrue(embedded);
        }
    }
    @Test @EnabledOnOs(OS.LINUX)
    void embedsBundledReportLogoWithoutExternalResourceAccess() throws Exception {
        String html="<!doctype html><html><head><style>body{font-family:Arial,Tahoma,sans-serif}</style></head><body><img width=\"84\" height=\"64\" src=\""+ReportBrand.logoDataUri()+"\" /></body></html>";
        byte[] bytes=new OpenHtmlReportPdfRenderer("/usr/share/fonts/truetype/dejavu").render(html);
        try(var doc=Loader.loadPDF(bytes)){
            boolean found=false;
            for(var page:doc.getPages())for(var name:page.getResources().getXObjectNames()){
                if(page.getResources().getXObject(name) instanceof org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject image)
                    if(image.getWidth()==168&&image.getHeight()==128)found=true;
            }
            assertTrue(found,"Bundled emblem must actually be embedded in PDF");
        }
    }
    @Test void missingFontsAndOversizeFailClosed(){
        var renderer=new OpenHtmlReportPdfRenderer("/nonexistent-memo-fonts");
        assertThrows(ReportPdfUnavailable.class,()->renderer.render("<html/>"));
        assertThrows(MasterDataOperationException.class,()->renderer.render("x".repeat(1_000_001)));
    }
    @Test void tablePdfDoesNotSilentlyTruncateOrDropWideColumns(){
        var html=new ReportHtmlService();
        var columns=new ArrayList<ReportTable.Column>();
        var row=new HashMap<String,Object>();
        for(int n=0;n<24;n++){
            columns.add(new ReportTable.Column("c"+n,"c"+n,"Column"+n,"String"));
            row.put("c"+n,"Value"+n);
        }
        String doc=html.tableForPdf(new ReportTable("Duplicates","Duplicates",columns,List.of(row),1));
        assertTrue(doc.contains("Column23"));
        assertTrue(doc.contains("Value23"));
        assertThrows(MasterDataOperationException.class,()->html.tableForPdf(
            new ReportTable("Duplicates","Duplicates",columns,Collections.nCopies(251,row),251)));
    }
}
