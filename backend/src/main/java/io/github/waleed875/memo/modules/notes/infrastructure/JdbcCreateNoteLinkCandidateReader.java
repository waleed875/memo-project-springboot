package io.github.waleed875.memo.modules.notes.infrastructure;

import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import io.github.waleed875.memo.modules.notes.application.CreateNoteLinkCandidateReader;
import io.github.waleed875.memo.modules.notes.application.NoteLinkSnapshotReader.Candidate;
import io.github.waleed875.memo.modules.notes.domain.NoteNumberNormalizer;
import io.github.waleed875.memo.modules.notes.domain.NoteStatus;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/** C# SearchLinkCandidatesAsync / QueryLinkCandidatesAsync (2822 onward). */
@Repository
public class JdbcCreateNoteLinkCandidateReader implements CreateNoteLinkCandidateReader {
    private final NamedParameterJdbcTemplate jdbc;
    public JdbcCreateNoteLinkCandidateReader(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Override
    @Transactional(readOnly=true)
    public boolean transferLinksEnabled(UUID actorId) {
        Boolean allowed = jdbc.queryForObject("""
            select exists(select 1 from auth.users u join auth.roles r on r.id=u.role_id
            where u.id=:actor and u.is_active and not u.is_deleted and r.is_active
              and r.code in ('ADMIN','DATA_ENTRY'))
            """, Map.of("actor",actorId),Boolean.class);
        if (!Boolean.TRUE.equals(allowed)) throw new MasterDataForbiddenException();
        return TransferLinkCapability.enabled(jdbc.getJdbcOperations());
    }

    @Override
    @Transactional(readOnly=true, isolation=Isolation.REPEATABLE_READ)
    public List<Candidate> search(UUID actorId, UUID companyId, UUID noteTypeId, String noteNumberSearch) {
        return query(actorId, companyId, noteTypeId, new Filters(noteNumberSearch,"",null,null,null,null), 0, 100);
    }

    @Override
    @Transactional(readOnly=true, isolation=Isolation.REPEATABLE_READ)
    public Page page(UUID actorId, UUID companyId, UUID noteTypeId, Filters filters, int page, int pageSize) {
        if (page < 1 || page > 10000 || pageSize < 1 || pageSize > 50) throw new IllegalArgumentException("invalid page");
        var rows = query(actorId, companyId, noteTypeId, filters, (page-1)*pageSize, pageSize+1);
        return new Page(List.copyOf(rows.subList(0,Math.min(pageSize,rows.size()))),page,pageSize,rows.size()>pageSize);
    }

    private List<Candidate> query(UUID actorId, UUID companyId, UUID noteTypeId, Filters filters, int offset, int limit) {
        String noteNumberSearch = filters.number();
        var roles = jdbc.queryForList("""
            select r.code from auth.users u join auth.roles r on r.id=u.role_id
            where u.id=:actor and u.is_active and not u.is_deleted and r.is_active
              and r.code in ('ADMIN','DATA_ENTRY')
            """, Map.of("actor", actorId), String.class);
        if (roles.isEmpty()) throw new MasterDataForbiddenException();
        boolean admin = roles.contains("ADMIN");
        String raw = noteNumberSearch == null ? "" : noteNumberSearch.trim();
        String normalized = NoteNumberNormalizer.normalize(raw);
        if (!raw.isEmpty() && normalized.isBlank()) return List.of();
        return jdbc.query("""
            select n.id, n.note_number, c.name as company_name, t.name_ar as type_name,
                   f.name as factory_name, p.name as line_name, n.writing_date,
                   n.arrival_at, n.status, n.is_invoice
            from core.notes n
            join core.companies c on c.id=n.company_id and c.is_active and not c.is_deleted
            join core.note_types t on t.id=n.note_type_id and t.is_active and not t.is_deleted
            join core.note_types s on s.id=:type and s.is_active and not s.is_deleted
            left join core.factories f on f.id=n.factory_id
            left join core.production_lines p on p.id=n.production_line_id
            where n.company_id=:company and not n.is_deleted and not coalesce(n.is_loot,false)
              and not exists(select 1 from core.note_sources ns where ns.note_id=n.id and ns.source_type='LOOT')
              and ((s.code='ENTRY' and t.code='EXIT') or (s.code='EXIT' and t.code='ENTRY')
                or (:transfer and ((s.code='ENTRY' and t.code='TRANSFER') or (s.code='TRANSFER' and t.code='ENTRY'))))
              and (:search='' or position(:search in n.note_number_normalized)>0)
              and (:search<>'' or :admin or n.created_by=:actor)
              and (t.code in ('ENTRY','TRANSFER') or not exists(select 1 from core.v_note_links_compat l
                      where l.source_note_id=n.id or l.related_note_id=n.id))
              and (:target='' or t.code=:target)
              and (:factory='' or n.factory_id=cast(nullif(:factory,'') as uuid))
              and (:status='' or cast(n.status as text)=:status)
              and (:fromDate='' or n.arrival_at>=cast(nullif(:fromDate,'') as date))
              and (:toDate='' or n.arrival_at<=cast(nullif(:toDate,'') as date))
            order by n.arrival_at desc, n.note_number, n.id
            limit :limit offset :offset
            """, Map.ofEntries(Map.entry("company",companyId),Map.entry("type",noteTypeId),Map.entry("search",normalized),
                Map.entry("admin",admin),Map.entry("actor",actorId),Map.entry("transfer",TransferLinkCapability.enabled(jdbc.getJdbcOperations())),
                Map.entry("target",filters.targetType()==null?"":filters.targetType()),Map.entry("factory",filters.factoryId()==null?"":filters.factoryId().toString()),
                Map.entry("status",filters.status()==null?"":filters.status().name()),Map.entry("fromDate",filters.from()==null?"":filters.from().toString()),
                Map.entry("toDate",filters.to()==null?"":filters.to().toString()),Map.entry("limit",limit),Map.entry("offset",offset)),
            (rs,i)->new Candidate(rs.getObject("id",UUID.class),rs.getString("note_number"),
                rs.getString("company_name"),rs.getString("type_name"),rs.getString("factory_name"),
                rs.getString("line_name"),rs.getObject("writing_date",LocalDate.class),
                rs.getObject("arrival_at",LocalDate.class),NoteStatus.valueOf(rs.getString("status")),
                false,rs.getBoolean("is_invoice")));
    }
}
