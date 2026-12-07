package io.github.waleed875.memo.modules.notes.application;

import io.github.waleed875.memo.modules.identity.application.UserProfile;
import io.github.waleed875.memo.modules.masterdata.application.MasterDataWriteGate;
import io.github.waleed875.memo.modules.masterdata.application.UnauthenticatedMasterDataAccess;
import io.github.waleed875.memo.modules.notes.domain.NoteSaveValidationException;
import org.springframework.stereotype.Service;

@Service
public final class CompleteIndicatorService {
    private final CompleteIndicatorRepository repository;
    private final MasterDataWriteGate gate;

    public CompleteIndicatorService(CompleteIndicatorRepository repository, MasterDataWriteGate gate) {
        this.repository = repository;
        this.gate = gate;
    }

    public void complete(UserProfile actor, CompleteIndicatorCommand command) {
        if (actor == null || actor.id() == null) throw new UnauthenticatedMasterDataAccess();
        if (!"ADMIN".equals(actor.role()) && !"REVIEWER".equals(actor.role())) throw new NoteAccessDenied();
        gate.requireWritable();
        if (command == null) throw new NoteSaveValidationException("بيانات التقييم مطلوبة.");
        repository.complete(command, actor.id());
    }
}
