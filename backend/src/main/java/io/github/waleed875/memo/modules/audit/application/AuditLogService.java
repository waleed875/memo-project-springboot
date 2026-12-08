package io.github.waleed875.memo.modules.audit.application;
import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.masterdata.application.*;
import java.util.*;

public final class AuditLogService {
    private final AuditLogReader reader;
    public AuditLogService(AuditLogReader reader){this.reader=reader;}
    private static UUID admin(UserProfile actor){
        if(actor==null||actor.id()==null||actor.id().equals(new UUID(0,0)))throw new UnauthenticatedMasterDataAccess();
        if(!"ADMIN".equals(actor.role()))throw new MasterDataForbiddenException();
        return actor.id();
    }
    public AuditLogPage search(UserProfile actor,AuditLogFilter filter){return reader.search(admin(actor),filter);}
    public List<String> actions(UserProfile actor){return reader.actions(admin(actor));}
}
