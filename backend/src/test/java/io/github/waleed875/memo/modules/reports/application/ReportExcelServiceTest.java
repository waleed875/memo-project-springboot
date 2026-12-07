package io.github.waleed875.memo.modules.reports.application;

import static org.junit.jupiter.api.Assertions.*;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class ReportExcelServiceTest {
    @Test void mechanismIsComplementNotUnlinkedRateAndMissingIsNull() {
        assertEquals(new BigDecimal("70.00"),ReportExcelService.mechanism(10,3));
        assertEquals(new BigDecimal("100.00"),ReportExcelService.mechanism(10,0));
        assertEquals(new BigDecimal("0.00"),ReportExcelService.mechanism(10,10));
        assertNull(ReportExcelService.mechanism(0,0));
        assertEquals(new BigDecimal("50.00"),ReportExcelService.composite(BigDecimal.ZERO,new BigDecimal("80"),new BigDecimal("70")));
        assertEquals(new BigDecimal("83.33"),ReportExcelService.composite(null,new BigDecimal("80"),new BigDecimal("70")));
        assertNull(ReportExcelService.composite(null,null,new BigDecimal("70")));
    }
}
