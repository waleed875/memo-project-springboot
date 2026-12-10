package io.github.waleed875.memo.modules.masterdata.domain;
import java.util.UUID;

/** Independent alternative counterpart definition, not a memo type. */
public record CounterpartType(UUID id, String nameAr, boolean isActive, long revision) {}
