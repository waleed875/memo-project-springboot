package io.github.waleed875.memo.modules.reports.infrastructure;

import io.github.waleed875.memo.modules.reports.application.*;
import io.github.waleed875.memo.modules.masterdata.application.*;
import java.sql.Types;
import java.util.*;
import org.springframework.jdbc.core.namedparam.*;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Isolation;

@Repository
public class JdbcReportTableReader implements ReportTableReader {
    private static final int MAX_ROWS=10000;
    private final NamedParameterJdbcTemplate jdbc;
    public JdbcReportTableReader(NamedParameterJdbcTemplate jdbc){this.jdbc=jdbc;}
    private static ReportTable.Column col(String name,String caption,String type){return new ReportTable.Column(name,name,caption,type);}
    private static final List<ReportTable.Column> LOG=List.of(
        col("note_number","رقم المذكرة","String"),
        col("company_name","الشركة","String"),
        col("note_type_name","نوع المذكرة","String"),
        col("writing_date","تاريخ الكتابة","DateTime"),
        col("arrival_at","تاريخ الوصول","DateTime"),
        col("status","الحالة","String"),
        col("created_by_name","المدخل","String"),
        col("writing_date_status","حالة تاريخ الكتابة","String"),
        col("active_count","البنود الصحيحة","Int32"),
        col("inactive_count","البنود الخاطئة","Int32"),
        col("unknown_count","البنود غير المراجعة","Int32"),
        col("accuracy_percentage","نسبة الدقة","Decimal"));
    private static final List<ReportTable.Column> LOG_WITH_COUNTERPART=java.util.stream.Stream.concat(LOG.stream(),
        java.util.stream.Stream.of(col("alternative_counterpart","المقابل البديل المسجل","String"))).toList();
    private static final List<ReportTable.Column> DUPLICATES=List.of(
        col("incident_id","معرف الحادثة","Guid"),
        col("incident_type","نوع التكرار","String"),
        col("incident_classification","رمز التصنيف","String"),
        col("incident_created_at","تاريخ الحادثة","DateTime"),
        col("affected_note_id","معرف المذكرة المتأثرة","Guid"),
        col("affected_note_number","رقم المذكرة المتأثرة","String"),
        col("affected_note_number_value","الرقم العددي","Int64"),
        col("company_id","معرف الشركة","Guid"),
        col("company_name","الشركة","String"),
        col("note_type_name","نوع المذكرة","String"),
        col("factory_name","المعمل","String"),
        col("production_line_name","خط الإنتاج","String"),
        col("writing_date","تاريخ الكتابة","DateTime"),
        col("arrival_at","تاريخ الوصول","DateTime"),
        col("matched_note_id","معرف المذكرة المطابقة","Guid"),
        col("matched_note_number","رقم المذكرة المطابقة","String"),
        col("created_note_id","معرف المذكرة المنشأة","Guid"),
        col("created_note_number","رقم المذكرة المنشأة","String"),
        col("incident_user","المستخدم","String"),
        col("incident_metadata","بيانات الحادثة","String"),
        col("date_basis","أساس التاريخ","String"),
        col("period_from","من","DateTime"),
        col("period_to","إلى","DateTime"),
        col("arrival_cutoff_date","تاريخ القطع","DateTime"));

    @Override @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ,timeout=30)
    public ReportTable read(UUID actor,ReportMeta report,ReportFilter f) {
        var roles=jdbc.query("""
            select r.code from auth.users u join auth.roles r on r.id=u.role_id
            where u.id=:actor and u.is_active and not u.is_deleted and r.is_active
            """,new MapSqlParameterSource("actor",actor),(rs,row)->rs.getString(1));
        if(roles.size()!=1||!Set.of("ADMIN","DATA_ENTRY","REVIEWER","VIEWER").contains(roles.getFirst()))
            throw new MasterDataForbiddenException();
        boolean ownerOnly=roles.getFirst().equals("DATA_ENTRY");
        var args=new MapSqlParameterSource().addValue("actor",actor)
            .addValue("owner",ownerOnly?actor:f.createdBy(),Types.OTHER)
            .addValue("company",f.companyId(),Types.OTHER).addValue("factory",f.factoryId(),Types.OTHER)
            .addValue("line",f.productionLineId(),Types.OTHER).addValue("type",f.noteTypeId(),Types.OTHER)
            .addValue("status",f.status(),Types.VARCHAR).addValue("from",f.from(),Types.DATE)
            .addValue("to",f.to(),Types.DATE).addValue("cutoff",f.entryCutoffDate(),Types.DATE)
            .addValue("note",f.noteId(),Types.OTHER).addValue("hasWriting",f.hasWritingDate(),Types.BOOLEAN)
            .addValue("basisLabel","ArrivalDate".equals(f.dateBasis())?"تاريخ الوصول":"تاريخ الكتابة")
            .addValue("limit",MAX_ROWS+1);
        boolean duplicate=report.key().equals("Duplicates");
        String sql=duplicate?duplicateSql(f,ownerOnly):logSql(f);
        boolean catalogInstalled=!duplicate && Boolean.TRUE.equals(jdbc.getJdbcOperations().queryForObject(
            "select exists(select 1 from information_schema.columns where table_schema='core' and table_name='note_sources' and column_name='counterpart_type_id')",Boolean.class));
        var columns=duplicate?DUPLICATES:catalogInstalled?LOG_WITH_COUNTERPART:LOG;
        var rows=jdbc.query(sql,args,(rs,row)->{
            Map<String,Object> values=new LinkedHashMap<>();
            for(var column:columns) {
                Object value=switch(column.type()) {
                    case "Guid" -> rs.getObject(column.key(),UUID.class);
                    case "DateTime" -> {
                        var obj=rs.getObject(column.key());
                        yield obj instanceof java.sql.Timestamp ts?ts.toLocalDateTime():
                            obj instanceof java.sql.Date date?date.toLocalDate():obj;
                    }
                    // Numeric note identifiers must not lose precision in JavaScript.
                    case "Int64" -> rs.getString(column.key());
                    default -> rs.getObject(column.key());
                };
                values.put(column.key(),value);
            }
            return values;
        });
        if(rows.size()>MAX_ROWS) throw new MasterDataOperationException("عدد سجلات المعاينة يتجاوز 10000. ضيّق الفترة أو اختر شركة محددة.");
        return new ReportTable(report.key(),report.title(),columns,rows,rows.size());
    }
    private static String scope(String alias) {
        return """
            and (cast(:company as uuid) is null or %1$s.company_id=:company)
            and (cast(:factory as uuid) is null or %1$s.factory_id=:factory)
            and (cast(:line as uuid) is null or %1$s.production_line_id=:line)
            and (cast(:type as uuid) is null or %1$s.note_type_id=:type)
            and (cast(:status as text) is null or %1$s.status=:status)
            and (cast(:cutoff as date) is null or %1$s.arrival_at::date<=:cutoff)
            """.formatted(alias);
    }
    private static String logSql(ReportFilter f) {
        String period="ArrivalDate".equals(f.dateBasis())?"d.arrival_at::date":"d.writing_date";
        return """
            select d.note_number,d.company_name,d.note_type_name,d.writing_date,d.arrival_at,
                case d.status when 'DRAFT' then 'مسودة' when 'COMPLETE' then 'مكتملة'
                when 'HAS_ERRORS' then 'تحتوي أخطاء' when 'NEEDS_REVIEW' then 'تحتاج مراجعة'
                when 'UNDER_REVIEW' then 'قيد التدقيق' when 'RETURNED_FOR_CORRECTION' then 'معادة للتصحيح'
                when 'APPROVED' then 'معتمدة' else d.status end as status,
                d.created_by_name,case when d.writing_date is null then 'تاريخ المذكرة مفقود' else 'موجود' end as writing_date_status,
                d.active_count,d.inactive_count,d.unknown_count,d.accuracy_percentage,
                (select s.other_description from core.note_sources s where s.note_id=d.note_id
                 and s.source_type='OTHER' and to_jsonb(s)->>'counterpart_type_id' is not null) as alternative_counterpart
            from reporting.vw_note_details d join core.notes n on n.id=d.note_id and not n.is_deleted
            where ((cast(:note as uuid) is not null and d.note_id=:note)
                or (cast(:note as uuid) is null and %s between :from and :to))
              and (cast(:owner as uuid) is null or d.created_by=:owner)
              and (cast(:note as uuid) is not null or cast(:hasWriting as boolean) is null
                   or (d.writing_date is not null)=:hasWriting)
            """.formatted(period)+scope("d")+" order by d.arrival_at desc,d.note_id desc limit :limit";
    }
    private static String duplicateSql(ReportFilter f,boolean ownerOnly) {
        String period="ArrivalDate".equals(f.dateBasis())?"affected.arrival_at::date":"affected.writing_date";
        // Original classification determines affected identity. For DATA_ENTRY
        // avoid disclosing a foreign counterpart's identifier or metadata.
        String matched=ownerOnly?"case when matched.created_by=:actor then matched.id end":"matched.id";
        String matchedNumber=ownerOnly?"case when matched.created_by=:actor then matched.note_number end":"matched.note_number";
        String created=ownerOnly?"case when created.created_by=:actor then created.id end":"created.id";
        String createdNumber=ownerOnly?"case when created.created_by=:actor then created.note_number end":"created.note_number";
        return """
            select di.id as incident_id,case di.classification
                when 'COMPANY_DUPLICATE_NUMBER' then 'تكرار رقم صادر عن الشركة'
                when 'COMPANY_RESEND' then 'إعادة إرسال من الشركة' end as incident_type,
                di.classification as incident_classification,di.created_at as incident_created_at,
                affected.id as affected_note_id,affected.note_number as affected_note_number,
                affected.note_number_value as affected_note_number_value,affected.company_id,
                company.name as company_name,nt.name_ar as note_type_name,factory.name as factory_name,
                production_line.name as production_line_name,affected.writing_date,affected.arrival_at,
                %s as matched_note_id,%s as matched_note_number,%s as created_note_id,%s as created_note_number,
                coalesce(decider.full_name,'النظام') as incident_user,%s as incident_metadata,
                cast(:basisLabel as text) as date_basis,cast(:from as date) as period_from,
                cast(:to as date) as period_to,cast(:cutoff as date) as arrival_cutoff_date
            from core.duplicate_incidents di join core.notes affected on affected.id=case
                when di.classification='COMPANY_DUPLICATE_NUMBER' then di.created_note_id
                when di.classification='COMPANY_RESEND' then di.matched_note_id end
            left join core.notes matched on matched.id=di.matched_note_id
            left join core.notes created on created.id=di.created_note_id
            left join core.companies company on company.id=affected.company_id
            left join core.note_types nt on nt.id=affected.note_type_id
            left join core.factories factory on factory.id=affected.factory_id
            left join core.production_lines production_line on production_line.id=affected.production_line_id
            left join auth.users decider on decider.id=di.decided_by
            where di.classification in ('COMPANY_DUPLICATE_NUMBER','COMPANY_RESEND')
              and not affected.is_deleted and %s between :from and :to
            """.formatted(matched,matchedNumber,created,createdNumber,ownerOnly?"null::text":"di.metadata::text",period)
            +scope("affected")+(ownerOnly?" and affected.created_by=:actor":"")
            +" order by company.name,affected.note_number_value asc nulls last,di.created_at,di.id limit :limit";
    }
}
