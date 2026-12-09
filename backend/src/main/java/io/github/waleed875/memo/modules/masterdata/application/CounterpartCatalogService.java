package io.github.waleed875.memo.modules.masterdata.application;

import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.masterdata.domain.CounterpartType;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class CounterpartCatalogService {
    private final CounterpartCatalogStore store;
    public CounterpartCatalogService(CounterpartCatalogStore store) { this.store = store; }

    private void require(UserProfile user, boolean admin) {
        if (user == null || user.id() == null || user.role() == null)
            throw new UnauthenticatedMasterDataAccess();
        if (!"ADMIN".equals(user.role()) && (admin || !"DATA_ENTRY".equals(user.role())))
            throw new MasterDataForbiddenException();
    }

    public List<CounterpartType> list(UserProfile user, boolean includeInactive) {
        require(user, includeInactive);
        return store.list(includeInactive);
    }

    public CounterpartType save(UserProfile user, UUID id, String name, Boolean active, Long revision) {
        require(user, true);
        if (name == null || name.strip().isBlank() || name.strip().length() > 150 || active == null
            || (id == null && revision != null)
            || (id != null && (id.equals(new UUID(0L, 0L)) || revision == null || revision < 1)))
            throw new MasterDataOperationException("اسم نوع المقابل وحالته ونسخته مطلوبة وصحيحة.");
        return store.save(id, name.strip(), active, revision, user.id());
    }
}
