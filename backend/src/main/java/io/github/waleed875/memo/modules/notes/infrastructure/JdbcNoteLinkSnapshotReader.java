package io.github.waleed875.memo.modules.notes.infrastructure;

import io.github.waleed875.memo.modules.notes.application.NoteLinkSnapshotReader;
import io.github.waleed875.memo.modules.notes.domain.NoteStatus;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** Current DB role and ownership are checked in the same statement as the read. */
@Repository
public class JdbcNoteLinkSnapshotReader implements NoteLinkSnapshotReader {
    private final NamedParameterJdbcTemplate jdbc;

    public JdbcNoteLinkSnapshotReader(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<Snapshot> find(UUID noteId, UUID actorId) {
        return jdbc.query("""
            with scope as (
                select n.id, n.company_id, n.updated_at, t.code, n.is_loot,
                       r.code as actor_role,
                       (r.code = 'ADMIN' and (t.code in ('ENTRY', 'EXIT') or (:transfer and t.code='TRANSFER')) and not n.is_loot) as can_change
                from core.notes n
                join core.note_types t on t.id = n.note_type_id
                join auth.users u on u.id = :actorId
                join auth.roles r on r.id = u.role_id
                where n.id = :noteId and not n.is_deleted
                  and u.is_active and not u.is_deleted and r.is_active
                  and (r.code in ('ADMIN', 'REVIEWER', 'VIEWER')
                    or (r.code = 'DATA_ENTRY' and n.created_by = u.id))
            ), related as (
                select case when l.source_note_id = :noteId then l.related_note_id
                            else l.source_note_id end as id
                from core.note_links l
                where l.source_note_id = :noteId or l.related_note_id = :noteId
            )
            select s.updated_at as revision, s.code as source_code, s.can_change, x.*
            from scope s
            left join lateral (
                select n.id as note_id, n.note_number, c.name as company_name,
                       t.name_ar as note_type_name, f.name as factory_name,
                       p.name as production_line_name, n.writing_date, n.arrival_at,
                       n.status, n.is_invoice, (l.id is not null) as is_linked
                from core.notes n
                join core.note_types t on t.id = n.note_type_id
                join core.companies c on c.id = n.company_id
                left join core.factories f on f.id = n.factory_id
                left join core.production_lines p on p.id = n.production_line_id
                left join related l on l.id = n.id
                where n.id <> s.id and not n.is_deleted
                  and (s.actor_role <> 'DATA_ENTRY' or n.created_by = :actorId)
                  and (l.id is not null or (s.can_change and n.company_id = s.company_id
                       and ((s.code = 'ENTRY' and t.code = 'EXIT')
                         or (s.code = 'EXIT' and t.code = 'ENTRY' and not n.is_loot)
                         or (:transfer and ((s.code='ENTRY' and t.code='TRANSFER')
                            or (s.code='TRANSFER' and t.code='ENTRY' and not n.is_loot))))))
            ) x on true
            order by x.is_linked desc, x.arrival_at desc, x.note_id
            """, Map.of("noteId", noteId, "actorId", actorId, "transfer", TransferLinkCapability.enabled(jdbc.getJdbcOperations())), rs -> {
                if (!rs.next()) return Optional.empty();
                var revision = rs.getObject("revision", LocalDateTime.class);
                String sourceType = rs.getString("source_code");
                boolean canChange = rs.getBoolean("can_change");
                var linked = new ArrayList<Candidate>();
                var candidates = new ArrayList<Candidate>();
                do {
                    UUID id = rs.getObject("note_id", UUID.class);
                    if (id == null) continue;
                    var item = new Candidate(id, rs.getString("note_number"), rs.getString("company_name"),
                        rs.getString("note_type_name"), rs.getString("factory_name"),
                        rs.getString("production_line_name"), rs.getObject("writing_date", LocalDate.class),
                        rs.getObject("arrival_at", LocalDate.class), NoteStatus.valueOf(rs.getString("status")),
                        rs.getBoolean("is_linked"), rs.getBoolean("is_invoice"));
                    (item.isLinked() ? linked : candidates).add(item);
                } while (rs.next());
                return Optional.of(new Snapshot(revision, sourceType, canChange, linked, candidates));
            });
    }
}
