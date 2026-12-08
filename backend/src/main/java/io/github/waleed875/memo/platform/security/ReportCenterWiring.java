package io.github.waleed875.memo.platform.security;

import io.github.waleed875.memo.modules.reports.application.*;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataWriteGate;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class ReportCenterWiring {
    @Bean ReportTableService reportTableService(ReportCenterService center,ReportTableReader reader) {
        return new ReportTableService(center,reader,java.time.Clock.system(java.time.ZoneId.of("Asia/Damascus")));
    }
    @Bean MemoLogExportService memoLogExportService(ReportCenterService center,MemoLogDatasetReader reader,ReportWorkbook workbook){
        return new MemoLogExportService(center,reader,workbook,java.time.Clock.system(java.time.ZoneId.of("Asia/Damascus")));
    }
    @Bean ReportHtmlService reportHtmlService(){return new ReportHtmlService();}
    @Bean ReportExcelService reportExcelService(ReportWorkbook workbook) { return new ReportExcelService(workbook); }
    @Bean CompanyDetailedReportService companyDetailedReportService(CompanyDetailedReportReader reader) {
        return new CompanyDetailedReportService(reader,java.time.Clock.system(java.time.ZoneId.of("Asia/Damascus")));
    }
    @Bean ReportCenterService reportCenterService(ReportIdentityStore store,MasterDataWriteGate gate) {
        return new ReportCenterService(store,gate);
    }
}
