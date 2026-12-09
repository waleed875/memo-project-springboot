package io.github.waleed875.memo.modules.masterdata.api;

import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.any;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.masterdata.application.*;
import io.github.waleed875.memo.modules.masterdata.domain.CounterpartType;
import io.github.waleed875.memo.platform.security.SessionUserResolver;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
class CounterpartCatalogControllerTest {
    static final String PATH="/api/master/counterpart-types";
    static final String BODY="""
        {"nameAr":"مياه","isActive":true}
        """;
    @Autowired MockMvc mvc;
    @MockitoBean SessionUserResolver sessions;
    @MockitoBean CounterpartCatalogStore store;
    final UUID actor=UUID.randomUUID(), id=UUID.randomUUID();

    void user(String role) {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.of(
            new UserProfile(actor,"test","Test",role)));
    }

    @Test void deniesAnonymousAndUnauthorizedWritesAndRequiresCsrf() throws Exception {
        when(sessions.resolve(any(HttpServletRequest.class))).thenReturn(Optional.empty());
        mvc.perform(get(PATH)).andExpect(status().isUnauthorized());
        user("DATA_ENTRY");
        mvc.perform(get(PATH).param("includeInactive","true")).andExpect(status().isForbidden());
        mvc.perform(post(PATH).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(BODY))
            .andExpect(status().isForbidden());
        user("ADMIN");
        mvc.perform(post(PATH).contentType(MediaType.APPLICATION_JSON).content(BODY))
            .andExpect(status().isForbidden());
        mvc.perform(delete(PATH+"/"+id).with(csrf())).andExpect(status().isForbidden());
        verifyNoInteractions(store);
    }

    @Test void readCreateAndConflictContracts() throws Exception {
        var value=new CounterpartType(id,"مياه",true,1);
        user("DATA_ENTRY");
        when(store.list(false)).thenReturn(List.of(value));
        mvc.perform(get(PATH)).andExpect(status().isOk()).andExpect(jsonPath("$[0].nameAr").value("مياه"));
        user("ADMIN");
        when(store.save(null,"مياه",true,null,actor)).thenReturn(value);
        mvc.perform(post(PATH).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(BODY))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.revision").value(1));
        when(store.save(id,"مياه",false,1L,actor)).thenThrow(new CounterpartCatalogConflict("تغيرت النسخة"));
        mvc.perform(put(PATH+"/"+id).with(csrf()).contentType(MediaType.APPLICATION_JSON)
            .content("""
                {"nameAr":"مياه","isActive":false,"expectedRevision":1}
                """)).andExpect(status().isConflict());
    }
}
