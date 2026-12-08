package io.github.waleed875.memo.modules.reports.infrastructure;

import com.openhtmltopdf.bidi.support.ICUBidiReorderer;
import com.openhtmltopdf.bidi.support.ICUBidiSplitter;
import com.openhtmltopdf.outputdevice.helper.BaseRendererBuilder.FontStyle;
import com.openhtmltopdf.outputdevice.helper.BaseRendererBuilder.TextDirection;
import com.openhtmltopdf.pdfboxout.PdfRendererBuilder;
import io.github.waleed875.memo.modules.reports.application.*;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataOperationException;
import java.io.ByteArrayOutputStream;
import java.io.StringReader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.Semaphore;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.xml.sax.InputSource;

@Component
public final class OpenHtmlReportPdfRenderer implements ReportPdfRenderer {
    private static final int MAX_MARKUP=1_000_000, MAX_PDF_BYTES=16*1024*1024;
    private final Path regular,bold;
    private final Semaphore slots=new Semaphore(2,true);
    public OpenHtmlReportPdfRenderer(@Value("${memo.reports.pdf-font-directory:/usr/share/fonts/truetype/dejavu}") String directory){
        regular=Path.of(directory,"DejaVuSans.ttf");
        bold=Path.of(directory,"DejaVuSans-Bold.ttf");
    }

    @Override public byte[] render(String document){
        if(document.length()>MAX_MARKUP)
            throw new MasterDataOperationException("حجم تقرير PDF كبير جداً. ضيّق نطاق التقرير.");
        if(!slots.tryAcquire())throw new ReportPdfUnavailable();
        try{
            if(!Files.isReadable(regular)||!Files.isReadable(bold))throw new ReportPdfUnavailable();
            // No external entities, remote stylesheet, file URLs or caller-supplied HTML.
            String xhtml=document.replaceFirst("(?i)^<!doctype html>","")
                .replace("Arial,Tahoma,sans-serif","MemoArabic,sans-serif")
                .replace("</style>","@page { @bottom-center { content: counter(page) ' / ' counter(pages); font-family: MemoArabic; font-size:9pt; } }\n"+
                    "header.official{display:block}header.official .identity{display:inline-block;width:39%;vertical-align:top}header.official .brand{display:inline-block;width:20%;vertical-align:middle;text-align:center}"+
                    "table{table-layout:fixed;-fs-table-paginate:paginate}th,td{word-wrap:break-word}.hint{display:none}</style>");
            var factory=DocumentBuilderFactory.newInstance();
            factory.setNamespaceAware(true);
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl",true);
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD,"");
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA,"");
            var dom=factory.newDocumentBuilder().parse(new InputSource(new StringReader(xhtml)));
            var output=new ByteArrayOutputStream();
            var builder=new PdfRendererBuilder();
            builder.withW3cDocument(dom,null);
            builder.useUriResolver((base,uri)->ReportBrand.logoDataUri().equals(uri)?uri:null);
            builder.useUnicodeBidiSplitter(new ICUBidiSplitter.ICUBidiSplitterFactory());
            builder.useUnicodeBidiReorderer(new ICUBidiReorderer());
            builder.defaultTextDirection(TextDirection.RTL);
            builder.useFont(regular.toFile(),"MemoArabic",400,FontStyle.NORMAL,true);
            builder.useFont(bold.toFile(),"MemoArabic",700,FontStyle.NORMAL,true);
            builder.toStream(output);
            builder.run();
            if(output.size()==0||output.size()>MAX_PDF_BYTES)
                throw new MasterDataOperationException("حجم تقرير PDF يتجاوز الحد المسموح. ضيّق الفترة.");
            return output.toByteArray();
        }catch(MasterDataOperationException|ReportPdfUnavailable e){throw e;}
        catch(Exception e){
            // The document may contain confidential data: do not include markup or exception detail in the response.
            throw new ReportPdfUnavailable();
        }finally{slots.release();}
    }
}
