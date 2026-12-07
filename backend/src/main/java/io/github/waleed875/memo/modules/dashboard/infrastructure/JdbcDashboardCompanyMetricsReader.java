package io.github.waleed875.memo.modules.dashboard.infrastructure;

import io.github.waleed875.memo.modules.dashboard.application.DashboardCompanyComparison;
import io.github.waleed875.memo.modules.dashboard.application.DashboardCompanyMonthlyRow;
import io.github.waleed875.memo.modules.dashboard.application.DashboardCompanyMetricsService;
import io.github.waleed875.memo.modules.dashboard.application.InvalidDashboardSummaryRequest;
import io.github.waleed875.memo.modules.dashboard.application.DashboardCompanyMetrics;
import io.github.waleed875.memo.modules.dashboard.application.DashboardCompanyMetricsReader;
import io.github.waleed875.memo.modules.dashboard.application.DashboardCompanyPeriod;
import io.github.waleed875.memo.modules.dashboard.application.DashboardSummaryCriteria;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.util.UUID;
import org.springframework.dao.DataRetrievalFailureException;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Calls the original migration-069 reporting function unchanged. All 43
 * original C# CompanyMetrics fields are projected in their DB column order.
 * Both periods are read inside the same repeatable-read transaction.
 */
@Repository
public class JdbcDashboardCompanyMetricsReader implements DashboardCompanyMetricsReader {
    private static final String COMPANY_SQL = """
        select * from reporting.fn_company_metrics_snapshot_v4_filtered(
            :companyId, cast(:fromDate as date), cast(:toDate as date),
            :factoryId, :lineId, :noteTypeId, :status,
            cast(:cutoff as date), :dateBasis)
        """;
    private final NamedParameterJdbcTemplate jdbc;
    public JdbcDashboardCompanyMetricsReader(NamedParameterJdbcTemplate jdbc) {
        this.jdbc=jdbc;
    }

    @Override
    @Transactional(readOnly=true, isolation=Isolation.REPEATABLE_READ, timeout=30)
    public DashboardCompanyComparison read(
        UUID actorId, DashboardSummaryCriteria filters, DashboardCompanyPeriod previous
    ) {
        Boolean allowed=jdbc.queryForObject("""
            select exists (
                select 1 from auth.users u
                join auth.roles r on r.id=u.role_id
                where u.id=:actor and u.is_active and not u.is_deleted
                  and r.is_active and r.code='ADMIN'
            )
            """,new MapSqlParameterSource("actor",actorId),Boolean.class);
        if(!Boolean.TRUE.equals(allowed)) throw new MasterDataForbiddenException();

        DashboardCompanyMetrics current=fetch(parameters(filters,
            filters.companyId(),filters.from(),filters.to(),filters.entryCutoffDate()));
        DashboardCompanyMetrics prior=previous==null?null:fetch(parameters(filters,
            filters.companyId(),previous.from(),previous.to(),previous.entryCutoffDate()));
        return new DashboardCompanyComparison(current,prior,previous,filters);
    }

    @Override
    @Transactional(readOnly=true, isolation=Isolation.REPEATABLE_READ, timeout=30)
    public java.util.List<DashboardCompanyMonthlyRow> monthly(UUID actorId, DashboardSummaryCriteria filters) {
        Boolean allowed=jdbc.queryForObject("""
            select exists(select 1 from auth.users u join auth.roles r on r.id=u.role_id
                where u.id=:actor and u.is_active and not u.is_deleted and r.is_active and r.code='ADMIN')
            """,new MapSqlParameterSource("actor",actorId),Boolean.class);
        if(!Boolean.TRUE.equals(allowed)) throw new MasterDataForbiddenException();
        if(filters.companyId()==null || filters.companyId().equals(new UUID(0,0)))
            throw new InvalidDashboardSummaryRequest("اختر شركة محددة.");
        var args=parameters(filters,filters.companyId(),filters.from(),filters.to(),filters.entryCutoffDate());
        // For open bounds infer the observed range within exactly the selected scope.
        // Use the canonical v4 creation cutoff, not the arrival cutoff of other charts.
        String period="ArrivalDate".equals(filters.dateBasis()) ? "n.arrival_at::date" : "n.writing_date";
        record Bounds(java.time.LocalDate from,java.time.LocalDate to) {}
        var bounds=jdbc.queryForObject("""
            select coalesce(cast(:fromDate as date),min(%s)) as period_from,
                   coalesce(cast(:toDate as date),max(%s)) as period_to
            from core.notes n
            where not n.is_deleted and n.company_id=:companyId
              and (cast(:factoryId as uuid) is null or n.factory_id=:factoryId)
              and (cast(:lineId as uuid) is null or n.production_line_id=:lineId)
              and (cast(:noteTypeId as uuid) is null or n.note_type_id=:noteTypeId)
              and (cast(:status as text) is null or n.status=:status)
              and (cast(:fromDate as date) is null or %s>=cast(:fromDate as date))
              and (cast(:toDate as date) is null or %s<=cast(:toDate as date))
              and (cast(:cutoff as date) is null or n.created_at < (cast(:cutoff as date)+1)::timestamp)
            """.formatted(period,period,period,period),args,(rs,row)->new Bounds(
                rs.getObject("period_from",java.time.LocalDate.class),rs.getObject("period_to",java.time.LocalDate.class)));
        if(bounds==null || bounds.from()==null || bounds.to()==null || bounds.from().isAfter(bounds.to())) return java.util.List.of();
        DashboardCompanyMetricsService.requireMonthlyRange(bounds.from(),bounds.to());
        args.addValue("fromDate",bounds.from(),Types.DATE).addValue("toDate",bounds.to(),Types.DATE);
        // Preserve partial first/last months and explicit empty months. All rates
        // come from the same filtered v4 function as the company KPI cards.
        return jdbc.query("""
            with months as (
                select value::date as month_start,
                    greatest(value::date,cast(:fromDate as date)) as period_from,
                    least((value+interval '1 month - 1 day')::date,cast(:toDate as date)) as period_to
                from generate_series(date_trunc('month',cast(:fromDate as timestamp)),
                    date_trunc('month',cast(:toDate as timestamp)),interval '1 month') value
            )
            select b.month_start,to_char(b.month_start,'YYYY/MM') as period_label,
                m.total_notes,m.applicable_reviewed_items,m.correct_items,m.error_items,
                m.item_quality_percentage,m.clean_reviewed_notes,m.quality_eligible_note_count,
                m.clean_reviewed_note_percent
            from months b cross join lateral reporting.fn_company_metrics_snapshot_v4_filtered(
                :companyId,b.period_from,b.period_to,:factoryId,:lineId,:noteTypeId,:status,
                cast(:cutoff as date),:dateBasis) m
            order by b.month_start
            """,args,(rs,row)->new DashboardCompanyMonthlyRow(
                rs.getObject("month_start",java.time.LocalDate.class),rs.getString("period_label"),rs.getInt("total_notes"),
                rs.getInt("applicable_reviewed_items"),rs.getInt("correct_items"),rs.getInt("error_items"),
                rs.getBigDecimal("item_quality_percentage"),rs.getInt("clean_reviewed_notes"),
                rs.getInt("quality_eligible_note_count"),rs.getBigDecimal("clean_reviewed_note_percent")));
    }

    private DashboardCompanyMetrics fetch(MapSqlParameterSource args) {
        var rows=jdbc.query(COMPANY_SQL,args,(rs,index)->map(rs));
        if(rows.size()!=1) throw new DataRetrievalFailureException(
            "Canonical company metrics function must return exactly one row.");
        return rows.getFirst();
    }

    private static MapSqlParameterSource parameters(
        DashboardSummaryCriteria criteria,UUID companyId,
        java.time.LocalDate from,java.time.LocalDate to,
        java.time.LocalDate cutoff
    ) {
        return new MapSqlParameterSource()
            .addValue("companyId",companyId,Types.OTHER)
            .addValue("fromDate",from,Types.DATE)
            .addValue("toDate",to,Types.DATE)
            .addValue("factoryId",criteria.factoryId(),Types.OTHER)
            .addValue("lineId",criteria.productionLineId(),Types.OTHER)
            .addValue("noteTypeId",criteria.noteTypeId(),Types.OTHER)
            .addValue("status",criteria.status(),Types.VARCHAR)
            .addValue("cutoff",cutoff,Types.DATE)
            .addValue("dateBasis",criteria.dateBasis(),Types.VARCHAR);
    }

    private static DashboardCompanyMetrics map(ResultSet rs) throws SQLException {
        return new DashboardCompanyMetrics(
            rs.getInt("total_notes"),
            rs.getInt("expected_items"),
            rs.getInt("reviewed_items"),
            rs.getInt("unreviewed_items"),
            rs.getInt("applicable_reviewed_items"),
            rs.getInt("correct_items"),
            rs.getInt("error_items"),
            rs.getInt("not_applicable_items"),
            rs.getBigDecimal("review_coverage_percentage"),
            rs.getBigDecimal("item_quality_percentage"),
            rs.getBigDecimal("errors_per_100_checked"),
            rs.getInt("quality_eligible_note_count"),
            rs.getInt("clean_reviewed_notes"),
            rs.getInt("all_not_applicable_note_count"),
            rs.getInt("no_expected_items_note_count"),
            rs.getBigDecimal("clean_reviewed_note_percent"),
            rs.getInt("error_notes"),
            rs.getInt("incomplete_review_notes"),
            rs.getInt("time_eligible_notes"),
            rs.getInt("on_time_notes"),
            rs.getInt("late_notes"),
            rs.getInt("late_6_to_10_notes"),
            rs.getInt("late_11_to_20_notes"),
            rs.getInt("late_over_20_notes"),
            rs.getInt("missing_writing_date_notes"),
            rs.getInt("invalid_date_order_notes"),
            rs.getBigDecimal("time_compliance_percentage"),
            rs.getBigDecimal("average_late_days"),
            rs.getBigDecimal("median_late_days"),
            rs.getBigDecimal("p90_late_days"),
            (Integer)rs.getObject("maximum_late_days"),
            rs.getBigDecimal("average_excess_delay_days"),
            rs.getInt("duplicate_number_incidents"),
            rs.getInt("company_resend_incidents"),
            rs.getInt("duplicate_incidents"),
            rs.getInt("affected_notes"),
            rs.getBigDecimal("incidents_per_100_notes"),
            rs.getBigDecimal("affected_note_rate_percentage"),
            rs.getBigDecimal("duplicate_free_percentage"),
            rs.getInt("entry_notes"),
            rs.getInt("linked_entry_notes"),
            rs.getInt("unlinked_entry_notes"),
            rs.getBigDecimal("link_efficiency_percentage")
        );
    }
}
