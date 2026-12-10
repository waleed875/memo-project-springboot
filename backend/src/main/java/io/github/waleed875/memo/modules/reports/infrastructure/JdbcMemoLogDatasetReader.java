package io.github.waleed875.memo.modules.reports.infrastructure;

import io.github.waleed875.memo.modules.reports.application.*;
import io.github.waleed875.memo.modules.masterdata.application.*;
import java.sql.Types;
import java.time.LocalDate;
import java.util.*;
import org.springframework.jdbc.core.namedparam.*;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.*;

@Repository
public class JdbcMemoLogDatasetReader implements MemoLogDatasetReader {
    private static final int MAX_NOTES=10000,MAX_ITEMS=200000;
    private final NamedParameterJdbcTemplate jdbc;
    public JdbcMemoLogDatasetReader(NamedParameterJdbcTemplate jdbc){this.jdbc=jdbc;}
    @Override @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ,timeout=60)
    public MemoLogDataset read(UUID actor,ReportFilter f){
        var roles=jdbc.query("""
            select r.code from auth.users u join auth.roles r on r.id=u.role_id
            where u.id=:actor and u.is_active and not u.is_deleted and r.is_active
            """,new MapSqlParameterSource("actor",actor),(rs,row)->rs.getString(1));
        if(roles.size()!=1||!Set.of("ADMIN","DATA_ENTRY","REVIEWER","VIEWER").contains(roles.getFirst()))throw new MasterDataForbiddenException();
        boolean owner=roles.getFirst().equals("DATA_ENTRY");
        var p=new MapSqlParameterSource().addValue("actor",actor).addValue("ownerOnly",owner)
            .addValue("owner",owner?actor:f.createdBy(),Types.OTHER)
            .addValue("company",f.companyId(),Types.OTHER).addValue("factory",f.factoryId(),Types.OTHER)
            .addValue("line",f.productionLineId(),Types.OTHER).addValue("type",f.noteTypeId(),Types.OTHER)
            .addValue("status",f.status(),Types.VARCHAR).addValue("from",f.from(),Types.DATE).addValue("to",f.to(),Types.DATE)
            .addValue("cutoff",f.entryCutoffDate(),Types.DATE).addValue("note",f.noteId(),Types.OTHER).addValue("hasWriting",f.hasWritingDate(),Types.BOOLEAN)
            .addValue("maxNotes",MAX_NOTES+1);
        String date="ArrivalDate".equals(f.dateBasis())?"n.arrival_at::date":"n.writing_date";
        String scoped="""
            with scoped as (
                select n.* from core.notes n join core.note_types nt on nt.id=n.note_type_id
                where not n.is_deleted and nt.code in ('ENTRY','EXIT','TRANSFER','DELIVERY')
                  and ((cast(:note as uuid) is not null and n.id=:note)
                    or (cast(:note as uuid) is null and %s between :from and :to))
                  and (cast(:owner as uuid) is null or n.created_by=:owner)
                  and (cast(:company as uuid) is null or n.company_id=:company)
                  and (cast(:factory as uuid) is null or n.factory_id=:factory)
                  and (cast(:line as uuid) is null or n.production_line_id=:line)
                  and (cast(:type as uuid) is null or n.note_type_id=:type)
                  and (cast(:status as text) is null or n.status=:status)
                  and (cast(:cutoff as date) is null or n.arrival_at::date<=:cutoff)
                  and (cast(:note as uuid) is not null or cast(:hasWriting as boolean) is null or (n.writing_date is not null)=:hasWriting)
            )
            """.formatted(date);
        var notes=jdbc.query(scoped+"""
            select n.id,nt.code,nt.name_ar,n.company_id,coalesce(c.name,'') as company_name,
              coalesce(f.name,'') as factory_name,coalesce(pl.name,'') as line_name,n.note_number,
              case when coalesce(n.is_loot,false) or exists(select 1 from core.note_sources s where s.note_id=n.id and s.source_type='LOOT')
                then 'غنائم ومستوردات' else coalesce(linked.numbers,'') end as linked_number,
              n.writing_date::date as writing_date,n.arrival_at::date as arrival_at,n.status,
              coalesce(u.full_name,'') as creator,coalesce(n.notes,'') as notes,
              (select s.other_description from core.note_sources s where s.note_id=n.id
                 and s.source_type='OTHER' and to_jsonb(s)->>'counterpart_type_id' is not null) as alternative_counterpart
            from scoped n join core.note_types nt on nt.id=n.note_type_id
            left join core.companies c on c.id=n.company_id left join core.factories f on f.id=n.factory_id
            left join core.production_lines pl on pl.id=n.production_line_id left join auth.users u on u.id=n.created_by
            left join lateral (
                select string_agg(o.note_number,', ' order by l.created_at,o.note_number,o.id) as numbers
                from core.v_note_links_compat l join core.notes o on o.id in (l.source_note_id,l.related_note_id)
                where n.id in (l.source_note_id,l.related_note_id) and o.id<>n.id and not o.is_deleted
                  and (not :ownerOnly or o.created_by=:actor)
            ) linked on true
            order by n.arrival_at,n.note_number,n.id limit :maxNotes
            """,p,(rs,row)->new MemoLogDataset.Note(rs.getObject("id",UUID.class),rs.getString("code"),rs.getString("name_ar"),
                rs.getObject("company_id",UUID.class),rs.getString("company_name"),rs.getString("factory_name"),rs.getString("line_name"),
                rs.getString("note_number"),rs.getString("linked_number"),rs.getObject("writing_date",LocalDate.class),
                rs.getObject("arrival_at",LocalDate.class),label(rs.getString("status")),rs.getString("creator"),rs.getString("notes"),new HashMap<>(),rs.getString("alternative_counterpart")));
        if(notes.size()>MAX_NOTES)throw new MasterDataOperationException("عدد مذكرات التصدير يتجاوز 10000. ضيّق الفترة أو اختر شركة.");
        var fields=jdbc.query("""
            select nt.code,ntf.field_id,nf.name_ar from core.note_types nt
            join core.note_type_fields ntf on ntf.note_type_id=nt.id and ntf.is_active and not ntf.is_deleted
            join core.note_fields nf on nf.id=ntf.field_id and nf.is_active and not nf.is_deleted
            where nt.code in ('ENTRY','EXIT','TRANSFER','DELIVERY')
            order by nt.code,ntf.sort_order,ntf.field_id
            """,new MapSqlParameterSource(),(rs,row)->new MemoLogDataset.Field(rs.getString(1),rs.getObject(2,UUID.class),rs.getString(3)));
        Map<String,Long> fieldCounts=new HashMap<>();
        fields.forEach(field->fieldCounts.merge(field.typeCode(),1L,Long::sum));
        long itemCount=notes.stream().mapToLong(n->fieldCounts.getOrDefault(n.typeCode(),0L)).sum();
        if(itemCount>MAX_ITEMS)throw new MasterDataOperationException("عدد بنود التصدير يتجاوز 200000. ضيّق نطاق التقرير.");
        var byId=new HashMap<UUID,MemoLogDataset.Note>();
        notes.forEach(n->byId.put(n.id(),n));
        jdbc.query(scoped+"""
            select s.id,v.field_id,v.field_value from scoped s
            join core.note_type_fields ntf on ntf.note_type_id=s.note_type_id and ntf.is_active and not ntf.is_deleted
            join core.note_fields nf on nf.id=ntf.field_id and nf.is_active and not nf.is_deleted
            join core.note_field_values v on v.note_id=s.id and v.field_id=ntf.field_id
            """,p,rs->{
                var note=byId.get(rs.getObject(1,UUID.class));
                if(note!=null)note.values().put(rs.getObject(2,UUID.class),rs.getInt(3));
            });
        var companies=jdbc.query(scoped+"""
            select c.id,c.name,c.is_active,count(s.id) as note_count from core.companies c
            left join scoped s on s.company_id=c.id
            where not c.is_deleted and (cast(:company as uuid) is null or c.id=:company)
            group by c.id,c.name,c.is_active order by c.name,c.id
            """,p,(rs,row)->new MemoLogDataset.Company(rs.getObject(1,UUID.class),rs.getString(2),rs.getBoolean(3),rs.getLong(4)));
        return new MemoLogDataset(f,companies,fields,notes);
    }
    private static String label(String status){
        return switch(status){
            case "DRAFT"->"مسودة";case "COMPLETE"->"مكتملة";case "HAS_ERRORS"->"تحتوي أخطاء";
            case "NEEDS_REVIEW"->"تحتاج مراجعة";case "UNDER_REVIEW"->"قيد التدقيق";
            case "RETURNED_FOR_CORRECTION"->"معادة للتصحيح";case "APPROVED"->"معتمدة";default->status;
        };
    }
}
