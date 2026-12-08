package io.github.waleed875.memo.modules.notes.infrastructure;

import io.github.waleed875.memo.modules.notes.application.IncompleteIndicatorQueueReader;
import io.github.waleed875.memo.modules.notes.application.NoteAccessDenied;
import io.github.waleed875.memo.modules.notes.domain.NoteStatus;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.UUID;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Port of DataServices.cs SearchIncompleteIndicatorsAsync (1830–1987).
 * Missing row or numeric Unreviewed=0, not the already assessed Incomplete=5.
 */
@Repository
public class JdbcIncompleteIndicatorQueueReader implements IncompleteIndicatorQueueReader {
    private static final String CTE = """
        with incomplete as (
            select n.id as note_id, nf.id as field_id, nf.name_ar as field_name,
                n.note_number, c.name as company_name, nt.name_ar as note_type_name,
                f.name as factory_name, p.name as production_line_name,
                n.arrival_at, n.writing_date, n.status, n.updated_at, n.created_by,
                creator.full_name as created_by_name, n.created_at, ntf.sort_order,
                count(*) over(partition by n.id)::int as incomplete_field_count
            from core.notes n
            join core.note_types nt on nt.id=n.note_type_id and not nt.is_deleted
            join core.companies c on c.id=n.company_id
            left join core.factories f on f.id=n.factory_id
            left join core.production_lines p on p.id=n.production_line_id
            left join auth.users creator on creator.id=n.created_by
            join core.note_type_fields ntf on ntf.note_type_id=n.note_type_id and ntf.is_active and not ntf.is_deleted
            join core.note_fields nf on nf.id=ntf.field_id and nf.is_active and not nf.is_deleted
            left join core.note_field_values nfv on nfv.note_id=n.id and nfv.field_id=nf.id
            where not n.is_deleted and (nfv.id is null or nfv.field_value=0)
              and (cast(:companyId as uuid) is null or n.company_id=:companyId)
              and (cast(:noteTypeId as uuid) is null or n.note_type_id=:noteTypeId)
              and (cast(:fieldId as uuid) is null or nf.id=:fieldId)
              and (cast(:createdBy as uuid) is null or n.created_by=:createdBy)
              and (cast(:fromDate as date) is null or n.arrival_at::date >= :fromDate)
              and (cast(:toDate as date) is null or n.arrival_at::date <= :toDate)
        ), matched as (
            select * from incomplete
            where :search = ''
               or strpos(lower(note_number),lower(:search)) > 0
               or strpos(lower(company_name),lower(:search)) > 0
               or strpos(lower(field_name),lower(:search)) > 0
               or strpos(lower(note_type_name),lower(:search)) > 0
        )
        """;
    private final NamedParameterJdbcTemplate jdbc;
    public JdbcIncompleteIndicatorQueueReader(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Override
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Page search(UUID actorId, Filter filter) {
        var authorized = jdbc.queryForObject("""
            select exists(select 1 from auth.users u join auth.roles r on r.id=u.role_id
                where u.id=:actor and u.is_active and not u.is_deleted and r.is_active
                  and r.code in ('ADMIN','REVIEWER'))
            """, new MapSqlParameterSource("actor", actorId), Boolean.class);
        if (!Boolean.TRUE.equals(authorized)) throw new NoteAccessDenied();
        var params = new MapSqlParameterSource()
            .addValue("companyId", filter.companyId()).addValue("noteTypeId", filter.noteTypeId())
            .addValue("fieldId", filter.fieldId()).addValue("createdBy", filter.createdBy())
            .addValue("fromDate", filter.from()).addValue("toDate", filter.to())
            .addValue("search", filter.search());
        Long total = jdbc.queryForObject(CTE + "select count(*) from matched", params, Long.class);
        long count = total == null ? 0 : total;
        int pages = Math.max(1, Math.toIntExact((count + filter.pageSize() - 1) / filter.pageSize()));
        int page = Math.min(filter.pageNumber(), pages);
        params.addValue("limit", filter.pageSize()).addValue("offset", (long)(page-1)*filter.pageSize());
        var items = jdbc.query(CTE + """
            select *, count(*) over()::int as queue_total_count from matched
            order by arrival_at desc, created_at desc, note_id desc, sort_order, field_id
            limit :limit offset :offset
            """, params, (rs, row) -> new Item(rs.getObject("note_id", UUID.class), rs.getObject("field_id", UUID.class),
                rs.getString("field_name"), rs.getString("note_number"), rs.getString("company_name"), rs.getString("note_type_name"),
                rs.getString("factory_name"), rs.getString("production_line_name"), rs.getObject("arrival_at", LocalDate.class),
                rs.getObject("writing_date", LocalDate.class), NoteStatus.valueOf(rs.getString("status")),
                rs.getObject("updated_at", LocalDateTime.class), rs.getObject("created_by", UUID.class),
                rs.getString("created_by_name"), rs.getObject("created_at", LocalDateTime.class),
                rs.getInt("sort_order"), "Unreviewed", rs.getInt("incomplete_field_count"), rs.getInt("queue_total_count")));
        return new Page(items, count, page, filter.pageSize(), pages);
    }
}
