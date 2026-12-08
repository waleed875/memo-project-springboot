package io.github.waleed875.memo.modules.reports.application;

import java.time.LocalDateTime;
import java.util.UUID;
import java.util.function.UnaryOperator;

/** Original bilingual singleton shape; server owns revision and updater. */
public record ReportIdentity(
    String republicNameArabic,
    String republicNameEnglish,
    String ministryName,
    String ministryNameEnglish,
    String companyName,
    String companyNameEnglish,
    String administrativeLevelOne,
    String administrativeLevelOneEnglish,
    String administrativeLevelTwo,
    String administrativeLevelTwoEnglish,
    String administrativeLevelThree,
    String administrativeLevelThreeEnglish,
    String issuingEntityName,
    String defaultCity,
    LocalDateTime updatedAt,UUID updatedBy
) {
    public static ReportIdentity defaults() {
        return new ReportIdentity("الجمهورية العربية السورية","Syrian Arab Republic","","","","","","","","","","","","",null,null);
    }
    public ReportIdentity normalize(UnaryOperator<String> cleaner) {
        return new ReportIdentity(cleaner.apply(republicNameArabic),
            cleaner.apply(republicNameEnglish),
            cleaner.apply(ministryName),
            cleaner.apply(ministryNameEnglish),
            cleaner.apply(companyName),
            cleaner.apply(companyNameEnglish),
            cleaner.apply(administrativeLevelOne),
            cleaner.apply(administrativeLevelOneEnglish),
            cleaner.apply(administrativeLevelTwo),
            cleaner.apply(administrativeLevelTwoEnglish),
            cleaner.apply(administrativeLevelThree),
            cleaner.apply(administrativeLevelThreeEnglish),
            cleaner.apply(issuingEntityName),
            cleaner.apply(defaultCity),updatedAt,null);
    }
}
