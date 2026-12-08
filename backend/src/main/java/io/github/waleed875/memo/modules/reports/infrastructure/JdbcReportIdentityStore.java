package io.github.waleed875.memo.modules.reports.infrastructure;

import io.github.waleed875.memo.modules.reports.application.*;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataWriteGate;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class JdbcReportIdentityStore implements ReportIdentityStore {
    private final JdbcTemplate jdbc;
    private final MasterDataWriteGate gate;
    public JdbcReportIdentityStore(JdbcTemplate jdbc, MasterDataWriteGate gate) { this.jdbc=jdbc; this.gate=gate; }

    private void requireLiveRole(UUID actor,boolean write) {
        var roles=jdbc.query("""
            select r.code from auth.users u join auth.roles r on r.id=u.role_id
            where u.id=? and u.is_active and not u.is_deleted and r.is_active
            """+(write?" for share of u,r":""),(rs,row)->rs.getString(1),actor);
        if(roles.size()!=1 || !(write?roles.getFirst().equals("ADMIN"):
            java.util.Set.of("ADMIN","REVIEWER","DATA_ENTRY","VIEWER").contains(roles.getFirst())))
            throw new MasterDataForbiddenException();
    }
    private static ReportIdentity map(ResultSet rs,int row) throws SQLException {
        return new ReportIdentity(
            rs.getString("republic_name_ar"),
            rs.getString("republic_name_en"),
            rs.getString("ministry_name"),
            rs.getString("ministry_name_en"),
            rs.getString("company_name"),
            rs.getString("company_name_en"),
            rs.getString("administrative_level_one"),
            rs.getString("administrative_level_one_en"),
            rs.getString("administrative_level_two"),
            rs.getString("administrative_level_two_en"),
            rs.getString("administrative_level_three"),
            rs.getString("administrative_level_three_en"),
            rs.getString("issuing_entity_name"),
            rs.getString("default_city"),
            rs.getObject("updated_at",LocalDateTime.class),rs.getObject("updated_by",UUID.class));
    }
    @Override @Transactional(readOnly=true)
    public ReportIdentity read(UUID actor) {
        requireLiveRole(actor,false);
        return jdbc.query("select * from system.report_identity_settings where singleton=true",JdbcReportIdentityStore::map)
            .stream().findFirst().orElseGet(ReportIdentity::defaults);
    }
    @Override @Transactional
    public ReportIdentity save(UUID actor,ReportIdentity identity) {
        gate.requireWritable();
        requireLiveRole(actor,true);
        // Also serializes the rare missing-singleton case among Spring writers.
        jdbc.query("select pg_advisory_xact_lock(750043)",(rs,row)->rs.getObject(1));
        var existing=jdbc.query("select * from system.report_identity_settings where singleton=true for update",
            JdbcReportIdentityStore::map).stream().findFirst().orElse(null);
        if(identity.updatedAt()!=null && (existing==null || !identity.updatedAt().equals(existing.updatedAt())))
            throw new ReportIdentityConflict();
        var saved=jdbc.query("""
            insert into system.report_identity_settings(singleton,
                republic_name_ar,
                republic_name_en,
                ministry_name,
                ministry_name_en,
                company_name,
                company_name_en,
                administrative_level_one,
                administrative_level_one_en,
                administrative_level_two,
                administrative_level_two_en,
                administrative_level_three,
                administrative_level_three_en,
                issuing_entity_name,
                default_city,updated_at,updated_by)
            values (true,?,?,?,?,?,?,?,?,?,?,?,?,?,?,clock_timestamp(),?)
            on conflict(singleton) do update set
                republic_name_ar=excluded.republic_name_ar,
                republic_name_en=excluded.republic_name_en,
                ministry_name=excluded.ministry_name,
                ministry_name_en=excluded.ministry_name_en,
                company_name=excluded.company_name,
                company_name_en=excluded.company_name_en,
                administrative_level_one=excluded.administrative_level_one,
                administrative_level_one_en=excluded.administrative_level_one_en,
                administrative_level_two=excluded.administrative_level_two,
                administrative_level_two_en=excluded.administrative_level_two_en,
                administrative_level_three=excluded.administrative_level_three,
                administrative_level_three_en=excluded.administrative_level_three_en,
                issuing_entity_name=excluded.issuing_entity_name,
                default_city=excluded.default_city,
                updated_at=greatest(clock_timestamp()::timestamp,system.report_identity_settings.updated_at+interval '1 microsecond'),
                updated_by=excluded.updated_by
            returning *
            """,JdbcReportIdentityStore::map,identity.republicNameArabic(),identity.republicNameEnglish(),identity.ministryName(),identity.ministryNameEnglish(),identity.companyName(),identity.companyNameEnglish(),identity.administrativeLevelOne(),identity.administrativeLevelOneEnglish(),identity.administrativeLevelTwo(),identity.administrativeLevelTwoEnglish(),identity.administrativeLevelThree(),identity.administrativeLevelThreeEnglish(),identity.issuingEntityName(),identity.defaultCity(),actor).getFirst();
        jdbc.update("""
            insert into audit.logs(user_id,action_type,schema_name,table_name,record_id,description)
            values (?,'UPDATE_REPORT_IDENTITY','system','report_identity_settings',null,'تم تحديث إعدادات الترويسة الموحدة للتقارير.')
            """,actor);
        return saved;
    }
}
