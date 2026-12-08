package io.github.waleed875.memo.modules.identity.domain;

import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;

class PasswordPolicyTest {
    @Test void acceptsUserChoiceWithinBcryptLimit() {
        assertFalse(PasswordPolicy.validNewPassword(null));
        assertFalse(PasswordPolicy.validNewPassword(""));
        assertTrue(PasswordPolicy.validNewPassword("1"));
        assertFalse(PasswordPolicy.validNewPassword(" "));
        assertFalse(PasswordPolicy.validNewPassword("a\0b"));
        assertTrue(PasswordPolicy.validNewPassword("ا".repeat(36)));
        assertFalse(PasswordPolicy.validNewPassword("ا".repeat(37)));
        assertTrue(PasswordPolicy.validNewPassword("12345678"));
        assertTrue(PasswordPolicy.validNewPassword("x".repeat(72)));
        assertFalse(PasswordPolicy.validNewPassword("x".repeat(73)));
    }
}
