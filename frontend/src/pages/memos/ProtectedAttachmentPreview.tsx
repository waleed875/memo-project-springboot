import { ProtectedPdfPreview } from './ProtectedPdfPreview';
import { ProtectedImagePreview } from './ProtectedImagePreview';

// Filename is only a display hint; the server independently validates bytes.
export function attachmentPreviewKind(fileName:string,contentType?:string|null):'pdf'|'image'|null {
  const mime=contentType?.split(';')[0].trim().toLowerCase();
  if(mime==='application/pdf'||/\.pdf$/i.test(fileName))return 'pdf';
  if(['image/png','image/jpeg','image/gif','image/bmp'].includes(mime||'')||/\.(png|jpe?g|gif|bmp)$/i.test(fileName))return 'image';
  return null;
}
type Props={noteId:string;attachmentId:string;fileName:string;contentType?:string|null;invoice?:boolean};
export function ProtectedAttachmentPreview({contentType,...props}:Props) {
  const kind=attachmentPreviewKind(props.fileName,contentType);
  if(kind==='pdf')return <ProtectedPdfPreview {...props}/>;
  if(kind==='image')return <ProtectedImagePreview {...props}/>;
  return <p className="p-4 text-sm app-text-muted">معاينة هذا النوع غير مدعومة حالياً. يمكنك تنزيل المرفق الأصلي.</p>;
}
