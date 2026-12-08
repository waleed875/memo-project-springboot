package io.github.waleed875.memo.modules.identity.application;

public final class IdentityReadOnlyException extends RuntimeException {
    public IdentityReadOnlyException() {
        super("النظام في وضع القراءة فقط. لا يمكن تعديل الحسابات أو كلمات المرور.");
    }
}
