import { LocalPdfPreview } from './ProtectedPdfPreview';
import { LocalImagePreview } from './ProtectedImagePreview';

// Only passive raster images and the existing bounded PDF.js renderer.
// Do not embed HTML, SVG or arbitrary local documents as active content.
export function LocalAttachmentPreview({file}:{file:File}) {
  if (file.size === 0 || file.size > 20 * 1024 * 1024) return <p role="alert" className="text-sm app-text-muted">الملف فارغ أو أكبر من حد المعاينة.</p>;
  const mime=file.type.toLowerCase();
  if (/\.pdf$/i.test(file.name) && (!mime || mime==='application/pdf' || mime==='application/octet-stream')) return <LocalPdfPreview file={file}/>;
  if (/\.(png|jpe?g|gif|bmp|webp)$/i.test(file.name) &&
      (!mime || mime==='application/octet-stream' || /^image\/(png|jpeg|jpg|gif|bmp|webp)$/.test(mime))) return <LocalImagePreview file={file}/>;
  return <p role="status" className="text-sm app-text-muted">لا يدعم المتصفح معاينة هذا النوع مباشرة. يمكنك الاحتفاظ بالملف للحفظ إذا كان من الأنواع المسموحة.</p>;
}
