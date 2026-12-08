package io.github.waleed875.memo.modules.audit.infrastructure;

import io.github.waleed875.memo.modules.audit.application.*;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataForbiddenException;
import java.sql.Types;
import java.time.LocalDateTime;
import java.util.*;
import org.springframework.jdbc.core.namedparam.*;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.*;

@Repository
public class JdbcAuditLogReader implements AuditLogReader {
    private final NamedParameterJdbcTemplate jdbc;
    public JdbcAuditLogReader(NamedParameterJdbcTemplate jdbc){this.jdbc=jdbc;}
    private void requireAdmin(UUID actor){
        Boolean allowed=jdbc.queryForObject("""
            select exists(select 1 from auth.users u join auth.roles r on r.id=u.role_id
              where u.id=:actor and u.is_active and not u.is_deleted and r.is_active and r.code='ADMIN')
            """,new MapSqlParameterSource("actor",actor),Boolean.class);
        if(!Boolean.TRUE.equals(allowed))throw new MasterDataForbiddenException();
    }
    @Override @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ,timeout=15)
    public List<String> actions(UUID actor){
        requireAdmin(actor);
        return jdbc.query("select distinct action_type from audit.logs order by action_type",new MapSqlParameterSource(),(rs,row)->rs.getString(1));
    }
    @Override @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ,timeout=30)
    public AuditLogPage search(UUID actor,AuditLogFilter f){
        requireAdmin(actor);
        var p=new MapSqlParameterSource()
            .addValue("userId",f.userId(),Types.OTHER).addValue("action",f.actionType(),Types.VARCHAR)
            .addValue("classification",f.duplicateClassification(),Types.VARCHAR)
            .addValue("company",f.companyId(),Types.OTHER).addValue("companyText",f.companyId()==null?null:f.companyId().toString(),Types.VARCHAR)
            .addValue("number",f.noteNumber()).addValue("attempts",f.duplicateAttemptsOnly())
            .addValue("description",f.descriptionSearch(),Types.VARCHAR).addValue("tableName",f.tableName(),Types.VARCHAR)
            .addValue("from",f.from(),Types.DATE).addValue("to",f.to(),Types.DATE);
        String scope="""
            from audit.logs l left join auth.users u on u.id=l.user_id
            left join core.notes n on n.id=l.record_id left join core.companies c on c.id=n.company_id
            where (cast(:from as date) is null or l.created_at>=cast(:from as timestamp))
              and (cast(:to as date) is null or l.created_at<cast(:to as date)+interval '1 day')
              and (cast(:userId as uuid) is null or l.user_id=:userId)
              and (cast(:action as text) is null or l.action_type=:action)
              and (cast(:classification as text) is null or l.action_type=:classification)
              and (not :attempts or l.action_type='DATA_ENTRY_DUPLICATE_ATTEMPT')
              and (cast(:company as uuid) is null or n.company_id=:company
                   or l.new_value @> jsonb_build_object('CompanyId',cast(:companyText as text)))
              and (:number='' or n.note_number_normalized=:number
                   or l.new_value @> jsonb_build_object('normalizedNumber',cast(:number as text)))
              and (cast(:description as text) is null or strpos(lower(coalesce(l.description,'')),lower(:description))>0)
              and (cast(:tableName as text) is null or lower(l.table_name)=lower(:tableName)
                   or lower(concat(l.schema_name,'.',l.table_name))=lower(:tableName))
            """;
        long count=jdbc.queryForObject("select count(*) "+scope,p,Long.class);
        long pages=count==0?0:1+(count-1)/f.pageSize();
        int page=pages==0?1:(int)Math.min(f.pageNumber(),pages);
        p.addValue("limit",f.pageSize()).addValue("offset",(page-1L)*f.pageSize());
        var items=jdbc.query("""
            select l.id,l.user_id,u.username,l.action_type,l.schema_name,l.table_name,l.record_id,
                l.description,l.created_at,n.id as note_id,
                coalesce(n.note_number,l.new_value->>'noteNumber') as note_number,
                coalesce(c.name,l.new_value->>'company') as company_name
            """+scope+" order by l.created_at desc,l.id desc limit :limit offset :offset",p,
            (rs,row)->new AuditLogPage.Item(rs.getString("id"),rs.getObject("user_id",UUID.class),
                rs.getString("username"),rs.getString("action_type"),rs.getString("schema_name"),
                rs.getString("table_name"),rs.getObject("record_id",UUID.class),rs.getString("description"),
                rs.getObject("created_at",LocalDateTime.class),rs.getObject("note_id",UUID.class),
                rs.getString("note_number"),rs.getString("company_name")));
        return new AuditLogPage(items,count,page,f.pageSize(),pages);
    }
}
