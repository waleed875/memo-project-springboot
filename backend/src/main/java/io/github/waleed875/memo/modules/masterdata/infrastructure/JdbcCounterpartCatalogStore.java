package io.github.waleed875.memo.modules.masterdata.infrastructure;

import io.github.waleed875.memo.modules.masterdata.application.*;
import io.github.waleed875.memo.modules.masterdata.domain.CounterpartType;
import java.util.List;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class JdbcCounterpartCatalogStore implements CounterpartCatalogStore {
    private final JdbcTemplate jdbc;
    private final MasterDataWriteGate gate;
    private static final RowMapper<CounterpartType> ROW = (rs,n) -> new CounterpartType(
        rs.getObject("id", UUID.class), rs.getString("name_ar"),
        rs.getBoolean("is_active"), rs.getLong("revision"));

    public JdbcCounterpartCatalogStore(JdbcTemplate jdbc, MasterDataWriteGate gate) {
        this.jdbc = jdbc;
        this.gate = gate;
    }

    private void requireSchema() {
        if (!Boolean.TRUE.equals(jdbc.queryForObject(
            "select to_regclass('core.counterpart_types') is not null", Boolean.class)))
            throw new CounterpartCatalogUnavailable();
    }

    @Override
    public List<CounterpartType> list(boolean includeInactive) {
        requireSchema();
        return jdbc.query("""
            select id,name_ar,is_active,revision from core.counterpart_types
            where (? or is_active) order by name_ar,id
            """, ROW, includeInactive);
    }

    @Override @Transactional
    public CounterpartType save(UUID id, String name, boolean active, Long expectedRevision, UUID actor) {
        gate.requireWritable();
        // Re-check live administrator role under a row lock before mutation.
        if (jdbc.query("""
            select u.id from auth.users u join auth.roles r on r.id=u.role_id
            where u.id=? and u.is_active and not u.is_deleted and r.is_active and r.code='ADMIN'
            for share of u,r
            """, (rs,n)->rs.getObject(1,UUID.class),actor).isEmpty())
            throw new MasterDataForbiddenException();
        requireSchema();
        CounterpartType result;
        String before = null;
        try {
            if (id == null) {
                result = jdbc.queryForObject("""
                    insert into core.counterpart_types(name_ar,is_active,created_by,updated_by)
                    values (?,?,?,?) returning id,name_ar,is_active,revision
                    """, ROW, name,active,actor,actor);
            } else {
                var old = jdbc.query("""
                    select jsonb_build_object('nameAr',name_ar,'isActive',is_active,'revision',revision)::text
                    from core.counterpart_types where id=? and revision=? for update
                    """, (rs,n)->rs.getString(1),id,expectedRevision);
                if (old.isEmpty()) throw new CounterpartCatalogConflict("تغير نوع المقابل أو لم يعد موجوداً. أعد تحميل القائمة.");
                before = old.getFirst();
                result = jdbc.queryForObject("""
                    update core.counterpart_types set name_ar=?,is_active=?,revision=revision+1,
                    updated_by=?,updated_at=clock_timestamp() where id=? and revision=?
                    returning id,name_ar,is_active,revision
                    """, ROW,name,active,actor,id,expectedRevision);
            }
        } catch (DuplicateKeyException ex) {
            throw new CounterpartCatalogConflict("اسم نوع المقابل مستخدم مسبقاً.");
        }
        jdbc.update("""
            insert into audit.logs(user_id,action_type,schema_name,table_name,record_id,description,old_value,new_value)
            values (?,?,'core','counterpart_types',?,'تغيير تعريف نوع المقابل',cast(? as jsonb),
                jsonb_build_object('nameAr',cast(? as text),'isActive',cast(? as boolean),'revision',cast(? as bigint)))
            """, actor,id==null?"CREATE_COUNTERPART_TYPE":"UPDATE_COUNTERPART_TYPE",
            result.id(),before==null?"null":before,result.nameAr(),result.isActive(),result.revision());
        return result;
    }
}
