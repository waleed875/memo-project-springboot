package io.github.waleed875.memo.modules.notes.application;

import java.util.UUID;

public interface CompleteIndicatorRepository {
    void complete(CompleteIndicatorCommand command, UUID actorId);
}
