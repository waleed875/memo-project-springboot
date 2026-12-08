"""Fail the full-schema CI gate if any expected suite is absent or skipped."""
import pathlib
import sys
import xml.etree.ElementTree as ET

EXPECTED = {
    "LegacyFullSchemaSpringSourceLinkLockTest": 2,
    "LegacyFullSchemaSharedLockProtocolTest": 2,
    "LegacyFullSchemaNoteCreateParityTest": 10,
    "LegacyFullSchemaNoteLinkSyncTest": 8,
    "LegacyFullSchemaReviewAuditParityTest": 9,
    "LegacyFullSchemaOwnerDraftMediaLinksIT": 7,
    "LegacyFullSchemaAdminApprovedMetadataEditIT": 4,
    "LegacyFullSchemaAuditLogParityTest": 2,
    "LegacyFullSchemaReportTableTest": 4,
}


def verify(directory):
    errors = []
    total = 0
    for suite, minimum in EXPECTED.items():
        reports = list(directory.glob(f"TEST-*.{suite}.xml"))
        if len(reports) != 1:
            errors.append(f"{suite}: expected one report, found {len(reports)}")
            continue
        root = ET.parse(reports[0]).getroot()
        counts = {k: int(root.attrib[k]) for k in
                  ("tests", "failures", "errors", "skipped")}
        print(f"{suite}: {counts}")
        if counts["tests"] < minimum or any(counts[k] for k in
                                           ("failures", "errors", "skipped")):
            errors.append(f"{suite}: expected at least {minimum} tests, all passing")
        total += counts["tests"]
    if errors:
        raise SystemExit("\n".join(errors))
    print(f"Full-schema acceptance: {total} cases across {len(EXPECTED)} suites, zero skipped")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: verify_full_schema_reports.py REPORT_DIRECTORY")
    verify(pathlib.Path(sys.argv[1]))
