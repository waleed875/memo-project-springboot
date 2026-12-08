package io.github.waleed875.memo.modules.reports.application;

import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.masterdata.application.*;
import io.github.waleed875.memo.sharedkernel.identity.MemoRole;
import java.util.List;
import java.util.UUID;

public final class ReportCenterService {
    private static final List<ReportMeta> CATALOG=List.of(
        new ReportMeta("CompanyDetailed","التقرير التفصيلي للشركة","التقارير التفصيلية","تقرير شامل ومفصل للشركة مع مؤشرات الأداء والترويسة الرسمية",true),
        new ReportMeta("MemoLogExport","تصدير سجل المذكرات الشامل لمطابقة البيانات (Excel)","سجلات المطابقة","تصدير شامل لكافة المذكرات إلى مصنف Excel متعدد الصفحات للمطابقة اليدوية",false),
        new ReportMeta("Duplicates","تقرير المذكرات المكررة (Excel)","الجودة والرقابة","تقرير تفصيلي لحوادث التكرار والمذكرات المتأثرة والمطابقة",false));
    private final ReportIdentityStore store;
    private final MasterDataWriteGate gate;
    public ReportCenterService(ReportIdentityStore store,MasterDataWriteGate gate) {
        this.store=store; this.gate=gate;
    }
    private MemoRole authorize(UserProfile actor) {
        if(actor==null || actor.id()==null || actor.id().equals(new UUID(0,0)) || actor.role()==null)
            throw new UnauthenticatedMasterDataAccess();
        try { return MemoRole.fromDatabase(actor.role()); }
        catch(IllegalArgumentException ex) { throw new MasterDataForbiddenException(); }
    }
    public List<ReportMeta> catalog(UserProfile actor) {
        authorize(actor);
        return CATALOG;
    }
    public ReportIdentity read(UserProfile actor) {
        authorize(actor);
        return store.read(actor.id());
    }
    public ReportIdentity save(UserProfile actor,ReportIdentity identity) {
        if(authorize(actor)!=MemoRole.ADMIN) throw new MasterDataForbiddenException();
        gate.requireWritable();
        if(identity==null) throw new MasterDataOperationException("إعدادات الهوية مطلوبة.");
        return store.save(actor.id(),identity.normalize(value->{
            String normalized=value==null?"":value.strip();
            if(normalized.length()>500 || normalized.codePoints().anyMatch(Character::isISOControl))
                throw new MasterDataOperationException("حقول الهوية لا تتجاوز 500 محرف ولا تتضمن محارف تحكم.");
            return normalized;
        }));
    }
}
