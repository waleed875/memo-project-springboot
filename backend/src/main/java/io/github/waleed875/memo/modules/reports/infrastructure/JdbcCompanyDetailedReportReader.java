package io.github.waleed875.memo.modules.reports.infrastructure;

import io.github.waleed875.memo.modules.reports.application.*;
import io.github.waleed875.memo.modules.dashboard.application.*;
import io.github.waleed875.memo.modules.masterdata.application.*;
import java.sql.Types;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import org.springframework.jdbc.core.namedparam.*;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.*;

@Repository
public class JdbcCompanyDetailedReportReader implements CompanyDetailedReportReader {
    private final NamedParameterJdbcTemplate jdbc;
    private final DashboardCompanyMetricsReader metrics;
    private final ReportIdentityStore identities;
    public JdbcCompanyDetailedReportReader(NamedParameterJdbcTemplate jdbc,DashboardCompanyMetricsReader metrics,ReportIdentityStore identities){
        this.jdbc=jdbc;this.metrics=metrics;this.identities=identities;
    }
    @Override @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ,timeout=30)
    public CompanyDetailedReport read(UUID actor,ReportFilter scope,CompanyDetailedReport.Issue requested){
        var criteria=new DashboardSummaryCriteria(scope.from(),scope.to(),scope.dateBasis(),scope.companyId(),null,null,null,null,scope.entryCutoffDate());
        // The existing reader performs the live ADMIN check and calls canonical v4.
        var metric=metrics.read(actor,criteria,null).companyMetrics();
        var args=new MapSqlParameterSource().addValue("company",scope.companyId(),Types.OTHER)
            .addValue("from",scope.from(),Types.DATE).addValue("to",scope.to(),Types.DATE)
            .addValue("cutoff",scope.entryCutoffDate(),Types.DATE).addValue("basis",scope.dateBasis(),Types.VARCHAR);
        var names=jdbc.query("select name from core.companies where id=:company and not is_deleted",args,(rs,row)->rs.getString(1));
        if(names.size()!=1) throw new MasterDataOperationException("تعذر تحميل الشركة المحددة.");
        String date="ArrivalDate".equals(scope.dateBasis())?"n.arrival_at::date":"n.writing_date";
        String scoped="""
            with scoped as (
                select n.id,n.factory_id,n.arrival_at from core.notes n
                where not n.is_deleted and n.company_id=:company and %s between :from and :to
                and (cast(:cutoff as date) is null or n.created_at<(cast(:cutoff as date)+1)::timestamp)
            )
            """.formatted(date);
        record Summary(int count,LocalDateTime last){}
        var summary=jdbc.queryForObject(scoped+"select count(distinct factory_id)::int as count,max(arrival_at)::timestamp as last from scoped",args,
            (rs,row)->new Summary(rs.getInt("count"),rs.getObject("last",LocalDateTime.class)));
        var fields=jdbc.query(scoped+"""
            select f.field_id,f.field_name,count(*) filter(where f.is_correct)::int as correct,
              count(*) filter(where f.is_error)::int as errors,count(*) filter(where f.is_unreviewed)::int as unreviewed,
              count(*) filter(where f.is_not_applicable)::int as na,count(*) filter(where f.is_applicable_reviewed)::int as checked,
              round(count(*) filter(where f.is_error)::numeric*100/nullif(count(*) filter(where f.is_applicable_reviewed),0),2) as rate
            from scoped s join reporting.vw_note_indicator_facts_v3 f on f.note_id=s.id
            group by f.field_id,f.field_name having count(*) filter(where f.is_error)>0
            order by errors desc,f.field_name,f.field_id limit 8
            """,args,(rs,row)->new CompanyDetailedReport.Field(rs.getObject("field_id",UUID.class),rs.getString("field_name"),
                rs.getInt("correct"),rs.getInt("errors"),rs.getInt("unreviewed"),rs.getInt("na"),rs.getInt("checked"),rs.getBigDecimal("rate")));
        var factories=jdbc.query(scoped+"""
            , quality as (
              select s.id,s.factory_id,count(f.field_id) as expected,
                count(f.field_id) filter(where f.is_unreviewed) as unreviewed,
                count(f.field_id) filter(where f.is_error) as errors,
                count(f.field_id) filter(where f.is_applicable_reviewed) as applicable
              from scoped s left join reporting.vw_note_indicator_facts_v3 f on f.note_id=s.id group by s.id,s.factory_id
            )
            select q.factory_id,coalesce(f.name,'غير محدد') as name,count(*)::int as total,
              count(*) filter(where expected>0 and unreviewed=0 and errors=0 and applicable>0)::int as clean,
              round(count(*) filter(where expected>0 and unreviewed=0 and errors=0 and applicable>0)::numeric*100/nullif(count(*),0),2) as rate
            from quality q left join core.factories f on f.id=q.factory_id
            group by q.factory_id,f.name order by total desc,name,q.factory_id limit 12
            """,args,(rs,row)->new CompanyDetailedReport.Factory(rs.getObject("factory_id",UUID.class),rs.getString("name"),rs.getInt("total"),rs.getInt("clean"),rs.getBigDecimal("rate")));
        // Original document's six-month series, with last month clipped at the report end.
        args.addValue("seriesFrom",scope.to().withDayOfMonth(1).minusMonths(5),Types.DATE);
        var months=jdbc.query("""
            select b.month_start::date as month_start,to_char(b.month_start,'YYYY/MM') as label,
                   m.total_notes,m.item_quality_percentage,m.clean_reviewed_note_percent,m.clean_reviewed_notes
            from generate_series(cast(:seriesFrom as timestamp),date_trunc('month',cast(:to as timestamp)),interval '1 month') b(month_start)
            cross join lateral reporting.fn_company_metrics_snapshot_v4_filtered(
              :company,b.month_start::date,least((b.month_start+interval '1 month - 1 day')::date,cast(:to as date)),
              null::uuid,null::uuid,null::uuid,null::text,cast(:cutoff as date),:basis) m
            order by b.month_start
            """,args,(rs,row)->new CompanyDetailedReport.Month(rs.getObject("month_start",LocalDate.class),rs.getString("label"),
                rs.getInt("total_notes"),rs.getBigDecimal("item_quality_percentage"),rs.getBigDecimal("clean_reviewed_note_percent"),rs.getInt("clean_reviewed_notes")));
        // Historical label, not a join to the current definition. Old schemas
        // lack the optional reference; to_jsonb returns null in that case.
        var alternatives=jdbc.query(scoped+"""
            select src.other_description as historical_name,count(*) as note_count
            from scoped s join core.note_sources src on src.note_id=s.id
            join core.notes n on n.id=s.id
            join core.note_types t on t.id=n.note_type_id and t.code='ENTRY'
            where src.source_type='OTHER' and to_jsonb(src)->>'counterpart_type_id' is not null
            group by src.other_description order by note_count desc,historical_name
            """,args,(rs,row)->new CompanyDetailedReport.CounterpartCount(rs.getString("historical_name"),rs.getLong("note_count")));
        var identity=identities.read(actor);
        var issue=new CompanyDetailedReport.Issue(requested.title(),requested.letterNumber(),
            requested.city().isBlank()?identity.defaultCity():requested.city(),requested.hijriDate(),requested.gregorianDate(),
            requested.recipient(),requested.issuerName().isBlank()?identity.issuingEntityName():requested.issuerName(),requested.issuedAt(),requested.formEfficiencyIndex());
        var fmt=DateTimeFormatter.ofPattern("yyyy/MM/dd");
        String filter="الفترة: "+fmt.format(scope.from())+" - "+fmt.format(scope.to())+
            " | أساس التاريخ: "+("ArrivalDate".equals(scope.dateBasis())?"حسب تاريخ الوصول":"حسب تاريخ الكتابة")+
            (scope.entryCutoffDate()==null?"":" | تاريخ قطع الإدخال: "+fmt.format(scope.entryCutoffDate()));
        return new CompanyDetailedReport(scope.companyId(),names.getFirst(),"نظام متابعة المذكرات",filter,summary.last(),summary.count(),
            scope.from(),scope.to(),scope.dateBasis(),scope.entryCutoffDate(),metric,issue,identity,months,fields,factories,alternatives);
    }
}
