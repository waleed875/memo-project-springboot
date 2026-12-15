import { createPortal } from 'react-dom';
import { MemoViewModal } from './MemoViewModal';
import type { NoteLinkCandidateModel } from '../../types/memo';

// Use the same layout and authorized attachment viewer as the register.
// Render above the picker, not inside its scrolling content; closing preserves selection.
export function CounterpartReadOnlyPreview({candidate,onClose,sourceNumber,linked=false,embedded=false}: {candidate:NoteLinkCandidateModel;onClose:()=>void;sourceNumber?:string;linked?:boolean;embedded?:boolean}) {
  const content = <MemoViewModal key={candidate.noteId} isOpen noteId={candidate.noteId} onClose={onClose} readOnly embedded={embedded} initialAttachmentPreview counterpartContext={{sourceNumber,targetNumber:candidate.noteNumber,linked}}/>;
  return embedded ? content : createPortal(content, document.body);
}
