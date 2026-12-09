package io.github.waleed875.memo.modules.masterdata.application;

public final class CounterpartCatalogUnavailable extends RuntimeException {
    public CounterpartCatalogUnavailable() { super("ترحيل أنواع المقابل غير متاح في قاعدة البيانات الحالية."); }
}
