package io.github.waleed875.memo.modules.reports.infrastructure;

import io.github.waleed875.memo.modules.reports.application.ReportWorkbook;
import io.github.waleed875.memo.modules.reports.application.ReportBrand;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataOperationException;
import java.io.*;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.zip.*;
import org.springframework.stereotype.Component;

/** Minimal dependency-free OOXML, like the legacy exporter. All untrusted
 * strings are inline strings, never formulas or external links. */
@Component
public final class OoxmlReportWorkbook implements ReportWorkbook {
    private static final String S="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    private static final String R="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    private static final String P="http://schemas.openxmlformats.org/package/2006/relationships";
    private static final String C="http://schemas.openxmlformats.org/package/2006/content-types";
    private static final String XML="<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>";
    @Override public byte[] write(List<Sheet> sheets) {
        if(sheets.isEmpty()) throw new IllegalArgumentException("Workbook requires a sheet");
        try(var buffer=new ByteArrayOutputStream();var zip=new ZipOutputStream(buffer,StandardCharsets.UTF_8)){
            StringBuilder types=new StringBuilder("<Types xmlns=\""+C+"\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>");
            StringBuilder book=new StringBuilder("<workbook xmlns=\""+S+"\" xmlns:r=\""+R+"\"><bookViews><workbookView/></bookViews><sheets>");
            StringBuilder rels=new StringBuilder("<Relationships xmlns=\""+P+"\">");
            for(int i=1;i<=sheets.size();i++){
                Sheet sheet=sheets.get(i-1);
                types.append("<Override PartName=\"/xl/worksheets/sheet").append(i).append(".xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>");
                book.append("<sheet name=\"").append(escape(sheet.name())).append("\" sheetId=\"").append(i).append("\" r:id=\"rId").append(i).append("\"/>");
                rels.append("<Relationship Id=\"rId").append(i).append("\" Type=\"").append(R).append("/worksheet\" Target=\"worksheets/sheet").append(i).append(".xml\"/>");
                worksheet(zip,i,sheet);
                if(sheet.official()){
                    types.append("<Override PartName=\"/xl/drawings/drawing").append(i).append(".xml\" ContentType=\"application/vnd.openxmlformats-officedocument.drawing+xml\"/>");
                    drawing(zip,i);
                }
            }
            if(sheets.stream().anyMatch(Sheet::official)){
                types.append("<Default Extension=\"png\" ContentType=\"image/png\"/>");
                zip.putNextEntry(new ZipEntry("xl/media/report-logo.png"));
                zip.write(ReportBrand.logoPng());zip.closeEntry();
            }
            types.append("</Types>");
            book.append("</sheets></workbook>");
            rels.append("<Relationship Id=\"rId").append(sheets.size()+1).append("\" Type=\"").append(R).append("/styles\" Target=\"styles.xml\"/></Relationships>");
            entry(zip,"[Content_Types].xml",types.toString());
            entry(zip,"_rels/.rels","<Relationships xmlns=\""+P+"\"><Relationship Id=\"rId1\" Type=\""+R+"/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>");
            entry(zip,"xl/workbook.xml",book.toString());
            entry(zip,"xl/_rels/workbook.xml.rels",rels.toString());
            entry(zip,"xl/styles.xml",styles());
            zip.finish();
            return buffer.toByteArray();
        }catch(IOException e){throw new IllegalStateException("Workbook serialization failed",e);}
    }
    private static void worksheet(ZipOutputStream zip,int index,Sheet sheet)throws IOException{
        if(sheet.rows().size()>1048576||sheet.width()>16384) throw new MasterDataOperationException("حجم التقرير يتجاوز حدود Excel.");
        zip.putNextEntry(new ZipEntry("xl/worksheets/sheet"+index+".xml"));
        var w=new BufferedWriter(new OutputStreamWriter(zip,StandardCharsets.UTF_8));
        w.write(XML+"<worksheet xmlns=\""+S+"\" xmlns:r=\""+R+"\">"+(sheet.official()?"<sheetPr><pageSetUpPr fitToPage=\"1\"/></sheetPr>":"")+"<sheetViews><sheetView workbookViewId=\"0\" rightToLeft=\"1\"/></sheetViews><cols><col min=\"1\" max=\""+Math.max(1,sheet.width())+"\" width=\"25\" customWidth=\"1\"/></cols><sheetData>");
        int r=0;
        var rateCells=new java.util.ArrayList<String>();
        var mergedCells=new java.util.ArrayList<String>();
        for(Row row:sheet.rows()){
            ++r;
            boolean wide=sheet.official()&&sheet.width()>1&&row.cells().size()==1;
            if(wide)mergedCells.add("A"+r+":"+column(sheet.width())+r);
            String height=wide&&!row.heading()?" ht=\"48\" customHeight=\"1\"":"";
            w.write("<row r=\""+r+"\""+height+">");
            for(int col=0;col<row.cells().size();col++){
                Object value=row.cells().get(col);
                if(value==null) continue;
                String ref=column(col+1)+r,style=row.heading()?"1":wide?"2":"0";
                if(col==row.rateColumn() && value instanceof BigDecimal)rateCells.add(ref);
                if(value instanceof Number n){
                    String number=n instanceof BigDecimal d?d.toPlainString():n.toString();
                    w.write("<c r=\""+ref+"\" s=\""+style+"\"><v>"+number+"</v></c>");
                }else if(value instanceof Boolean b){
                    w.write("<c r=\""+ref+"\" s=\""+style+"\" t=\"b\"><v>"+(b?"1":"0")+"</v></c>");
                }else{
                    String s=value.toString();
                    if(s.length()>32767) throw new MasterDataOperationException("إحدى خلايا التقرير تتجاوز الحد المسموح في Excel.");
                    w.write("<c r=\""+ref+"\" s=\""+style+"\" t=\"inlineStr\"><is><t xml:space=\"preserve\">"+escape(s)+"</t></is></c>");
                }
            }
            w.write("</row>");
        }
        w.write("</sheetData>");
        if(!mergedCells.isEmpty()){
            w.write("<mergeCells count=\""+mergedCells.size()+"\">");
            for(String ref:mergedCells)w.write("<mergeCell ref=\""+ref+"\"/>");
            w.write("</mergeCells>");
        }
        if(!rateCells.isEmpty())w.write("<conditionalFormatting sqref=\""+String.join(" ",rateCells)+"\"><cfRule type=\"dataBar\" priority=\"1\"><dataBar minLength=\"0\" maxLength=\"100\" showValue=\"1\"><cfvo type=\"num\" val=\"0\"/><cfvo type=\"num\" val=\"100\"/><color rgb=\"FF428177\"/></dataBar></cfRule></conditionalFormatting>");
        if(sheet.official())w.write("<pageMargins left=\"0.3\" right=\"0.3\" top=\"0.5\" bottom=\"0.5\" header=\"0.2\" footer=\"0.2\"/><pageSetup paperSize=\"9\" orientation=\"landscape\" fitToWidth=\"1\" fitToHeight=\"0\"/><drawing r:id=\"rId1\"/>");
        w.write("</worksheet>");w.flush();zip.closeEntry();
    }
    private static void drawing(ZipOutputStream zip,int index)throws IOException{
        entry(zip,"xl/worksheets/_rels/sheet"+index+".xml.rels","<Relationships xmlns=\""+P+"\"><Relationship Id=\"rId1\" Type=\""+R+"/drawing\" Target=\"../drawings/drawing"+index+".xml\"/></Relationships>");
        entry(zip,"xl/drawings/_rels/drawing"+index+".xml.rels","<Relationships xmlns=\""+P+"\"><Relationship Id=\"rId1\" Type=\""+R+"/image\" Target=\"../media/report-logo.png\"/></Relationships>");
        entry(zip,"xl/drawings/drawing"+index+".xml","""
            <xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
            <xdr:oneCellAnchor><xdr:from><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="800100" cy="609600"/>
            <xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="Report emblem"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="800100" cy="609600"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>
            """);
    }
    private static String column(int n){StringBuilder s=new StringBuilder();while(n>0){n--;s.append((char)('A'+n%26));n/=26;}return s.reverse().toString();}
    private static String escape(String value){
        // Escape literal OOXML escape tokens before XML escaping.
        String text=value.replaceAll("(?i)_x([0-9a-f]{4})_","_x005F_x$1_");
        StringBuilder b=new StringBuilder();
        text.codePoints().forEach(cp->{
            if(cp==9||cp==10||cp==13||cp>=32&&cp<=0xd7ff||cp>=0xe000&&cp<=0xfffd||cp>=0x10000&&cp<=0x10ffff)b.appendCodePoint(cp);
            else b.append(String.format("_x%04X_",cp));
        });
        return b.toString().replace("&","&amp;").replace("<","&lt;").replace(">","&gt;").replace("\"","&quot;").replace("'","&apos;");
    }
    private static void entry(ZipOutputStream zip,String name,String xml)throws IOException{zip.putNextEntry(new ZipEntry(name));zip.write((XML+xml).getBytes(StandardCharsets.UTF_8));zip.closeEntry();}
    private static String styles(){return """
        <styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FF054239"/><name val="Arial"/></font></fonts>
        <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF8F5EB"/><bgColor indexed="64"/></patternFill></fill></fills>
        <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
        <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
        <cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf></cellXfs>
        <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>
        """;}
}
