package io.github.waleed875.memo.modules.identity.application;

/** Operational permission for identity mutations; login and reads remain available. */
@FunctionalInterface
public interface IdentityWriteGate {
    void requireWritable();
}
