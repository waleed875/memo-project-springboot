package io.github.waleed875.memo.modules.reports.application;

import static org.junit.jupiter.api.Assertions.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.Test;

class MemoLogExportServiceTest {
    @Test void allFourTypesAndDuplicateCaptionsRemainSeparateAndMissingMeansFollowUp(){
        var date=LocalDate.of(2026,11,24);
        UUID company=UUID.randomUUID(),zero=UUID.randomUUID(),fieldA=UUID.randomUUID(),fieldB=UUID.randomUUID();
        var filter=new ReportFilter(date,date,"ArrivalDate",null,null,null,null,null,null,null,null,null);
        var fields=new ArrayList<MemoLogDataset.Field>();
        var notes=new ArrayList<MemoLogDataset.Note>();
        for(String type:MemoLogExportService.TYPES){
            fields.add(new MemoLogDataset.Field(type,fieldA,"بند مشترك"));
            fields.add(new MemoLogDataset.Field(type,fieldB,"بند مشترك"));
            notes.add(new MemoLogDataset.Note(UUID.randomUUID(),type,type,company,"شركة","معمل","خط","0012","",
                date,date,"مكتملة","مدخل","=1+1",Map.of(fieldA,1),type.equals("ENTRY")?"مياه تاريخية":null));
        }
        var sheets=MemoLogExportService.sheets(new MemoLogDataset(filter,
            List.of(new MemoLogDataset.Company(company,"شركة",true,4),new MemoLogDataset.Company(zero,"شركة بلا بيانات",true,0)),fields,notes));
        assertEquals(10,sheets.size());
        assertEquals(5,sheets.get(2).rows().size());
        assertEquals(9,sheets.get(3).rows().size());
        assertEquals(9,sheets.get(4).rows().size());
        for(int i=6;i<10;i++){
            assertEquals(2,sheets.get(i).rows().size());
            assertEquals(List.of(0,1),sheets.get(i).rows().get(1).cells().subList(18,20));
            assertEquals("المقابل البديل المسجل",sheets.get(i).rows().getFirst().cells().getLast());
            assertEquals(i==6?"مياه تاريخية":null,sheets.get(i).rows().get(1).cells().getLast());
            assertEquals(sheets.get(i).width(),sheets.get(i).rows().get(1).cells().size());
        }
        assertEquals("المقابل البديل المسجل",sheets.get(2).rows().getFirst().cells().getLast());
        assertEquals("مياه تاريخية",sheets.get(2).rows().get(1).cells().getLast());
        var summary=sheets.getFirst().rows();
        assertEquals(new BigDecimal("50.00"),summary.stream().filter(r->r.cells().getFirst().equals("نسبة الصحة")).findFirst().orElseThrow().cells().get(1));
        assertEquals(0L,sheets.get(1).rows().getLast().cells().get(3));
        assertTrue(sheets.get(3).rows().stream().skip(1).allMatch(r->r.cells().get(3).equals("0012")));
    }
}
