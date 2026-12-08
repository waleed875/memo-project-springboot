package io.github.waleed875.memo.modules.identity.domain;

import java.nio.charset.StandardCharsets;

/** User-selected nonblank passwords. BCrypt's byte limit prevents truncation. */
public final class PasswordPolicy {
    public static final int MINIMUM_LENGTH = 1;
    public static final int MAXIMUM_LENGTH = 72;
    public static final int MAXIMUM_UTF8_BYTES = 72;

    private PasswordPolicy() {}

    public static boolean validNewPassword(String value) {
        return value != null && !value.isBlank() && value.indexOf('\0') < 0
            && value.getBytes(StandardCharsets.UTF_8).length <= MAXIMUM_UTF8_BYTES;
    }
}
