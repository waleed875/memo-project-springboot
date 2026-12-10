package io.github.waleed875.memo.modules.masterdata.application;
import io.github.waleed875.memo.modules.masterdata.domain.CounterpartType;
import java.util.List;
import java.util.UUID;

public interface CounterpartCatalogStore {
    List<CounterpartType> list(boolean includeInactive);
    CounterpartType save(UUID id, String name, boolean active, Long expectedRevision, UUID actor);
}
