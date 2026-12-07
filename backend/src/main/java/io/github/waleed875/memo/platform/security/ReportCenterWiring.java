package io.github.waleed875.memo.platform.security;

import io.github.waleed875.memo.modules.reports.application.*;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataWriteGate;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class ReportCenterWiring {
    @Bean ReportCenterService reportCenterService(ReportIdentityStore store,MasterDataWriteGate gate) {
        return new ReportCenterService(store,gate);
    }
}
