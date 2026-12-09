package io.github.waleed875.memo.modules.reports.application;

import java.time.LocalDate;
import java.util.*;

public record MemoLogDataset(ReportFilter scope,List<Company> companies,List<Field> fields,List<Note> notes) {
    public record Company(UUID id,String name,boolean active,long noteCount) {}
    public record Field(String typeCode,UUID id,String caption) {}
    public record Note(UUID id,String typeCode,String typeName,UUID companyId,String company,String factory,
        String line,String number,String linkedNumber,LocalDate writing,LocalDate arrival,String status,String creator,
        String notes,Map<UUID,Integer> values,String alternativeCounterpart) {
        public Note(UUID id,String typeCode,String typeName,UUID companyId,String company,String factory,
            String line,String number,String linkedNumber,LocalDate writing,LocalDate arrival,String status,String creator,
            String notes,Map<UUID,Integer> values) {
            this(id,typeCode,typeName,companyId,company,factory,line,number,linkedNumber,writing,arrival,status,creator,notes,values,null);
        }
    }
}
