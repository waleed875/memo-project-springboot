package io.github.waleed875.memo.modules.masterdata.application;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.masterdata.domain.CounterpartType;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class CounterpartCatalogServiceTest {
    private final UUID actor = UUID.randomUUID(), id = UUID.randomUUID();
    private final UserProfile admin = new UserProfile(actor,"admin","Admin","ADMIN");
    private final UserProfile entry = new UserProfile(actor,"entry","Entry","DATA_ENTRY");
    private final UserProfile viewer = new UserProfile(actor,"viewer","Viewer","VIEWER");
    private final CounterpartCatalogStore store = mock(CounterpartCatalogStore.class);
    private final CounterpartCatalogService service = new CounterpartCatalogService(store);

    @Test void deniesUnauthenticatedAndUnauthorizedBeforeStore() {
        assertThrows(UnauthenticatedMasterDataAccess.class, () -> service.list(null,false));
        assertThrows(MasterDataForbiddenException.class, () -> service.list(viewer,false));
        assertThrows(MasterDataForbiddenException.class, () -> service.list(entry,true));
        assertThrows(MasterDataForbiddenException.class, () -> service.save(entry,null,"مياه",true,null));
        verifyNoInteractions(store);
    }

    @Test void activeLookupForEntryAndFullListForAdmin() {
        var active = new CounterpartType(id,"مياه",true,1);
        var inactive = new CounterpartType(UUID.randomUUID(),"كهرباء",false,2);
        when(store.list(false)).thenReturn(List.of(active));
        when(store.list(true)).thenReturn(List.of(active,inactive));
        assertEquals(List.of(active),service.list(entry,false));
        assertEquals(List.of(active,inactive),service.list(admin,true));
    }

    @Test void rejectsInvalidOrMissingRevisionBeforeWriting() {
        assertThrows(MasterDataOperationException.class, () -> service.save(admin,null,"  ",true,null));
        assertThrows(MasterDataOperationException.class, () -> service.save(admin,null,"س".repeat(151),true,null));
        assertThrows(MasterDataOperationException.class, () -> service.save(admin,null,"مياه",null,null));
        assertThrows(MasterDataOperationException.class, () -> service.save(admin,null,"مياه",true,1L));
        assertThrows(MasterDataOperationException.class, () -> service.save(admin,id,"مياه",true,null));
        assertThrows(MasterDataOperationException.class, () -> service.save(admin,id,"مياه",true,0L));
        verifyNoInteractions(store);
    }

    @Test void trimsCreateAndPassesRevisionForDeactivation() {
        var created = new CounterpartType(id,"مياه",true,1);
        var disabled = new CounterpartType(id,"مياه",false,2);
        when(store.save(null,"مياه",true,null,actor)).thenReturn(created);
        when(store.save(id,"مياه",false,1L,actor)).thenReturn(disabled);
        assertEquals(created,service.save(admin,null," مياه ",true,null));
        assertEquals(disabled,service.save(admin,id,"مياه",false,1L));
    }
}
