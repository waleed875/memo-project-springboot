package io.github.waleed875.memo.modules.notes.domain;

import static org.junit.jupiter.api.Assertions.*;
import java.util.List;
import org.junit.jupiter.api.Test;

class NoteCounterpartPolicyTest {
    @Test void legacyRulesDoNotAdmitTransfer() {
        assertEquals(List.of("EXIT"),NoteCounterpartPolicy.counterpartTypes("ENTRY",false));
        assertEquals(List.of("ENTRY"),NoteCounterpartPolicy.counterpartTypes("EXIT",false));
        assertFalse(NoteCounterpartPolicy.permits("TRANSFER","ENTRY",false));
        assertFalse(NoteCounterpartPolicy.permits("ENTRY","TRANSFER",false));
    }
    @Test void enabledRulesOnlyExtendEntryCounterparts() {
        assertEquals(List.of("EXIT","TRANSFER"),NoteCounterpartPolicy.counterpartTypes("ENTRY",true));
        assertEquals(List.of("ENTRY"),NoteCounterpartPolicy.counterpartTypes("TRANSFER",true));
        for(String a:List.of("EXIT","TRANSFER"))
            for(String b:List.of("EXIT","TRANSFER"))
                assertFalse(NoteCounterpartPolicy.permits(a,b,true));
        assertFalse(NoteCounterpartPolicy.permits("ENTRY","ENTRY",true));
        assertFalse(NoteCounterpartPolicy.permits("OTHER","ENTRY",true));
    }
}
