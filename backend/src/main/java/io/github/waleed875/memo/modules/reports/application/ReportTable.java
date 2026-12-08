package io.github.waleed875.memo.modules.reports.application;

import java.util.List;
import java.util.Map;

public record ReportTable(String reportKey,String title,List<Column> columns,List<Map<String,Object>> rows,int rowCount) {
    public record Column(String key,String name,String caption,String type) {}
}
