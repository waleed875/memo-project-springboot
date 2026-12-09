import { createPortal } from 'react-dom';
import { MemoViewModal } from './MemoViewModal';
import type { NoteLinkCandidateModel } from '../../types/memo';

// Use the same layout and authorized attachment viewer as the register.
// Render above the picker, not inside its scrolling content; closing preserves selection.
export function CounterpartReadOnlyPreview({candidate,onClose}: {candidate:NoteLinkCandidateModel;onClose:()=>void}) {
  return createPortal(<MemoViewModal key={candidate.noteId} isOpen noteId={candidate.noteId} onClose={onClose} readOnly initialAttachmentPreview/>, document.body);
}
