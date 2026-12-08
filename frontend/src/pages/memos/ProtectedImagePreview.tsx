import { useEffect, useState } from 'react';
import { api } from '../../services/api';

type Props={noteId:string;attachmentId:string;fileName:string;invoice?:boolean};
export function ProtectedImagePreview(props:Props) {
  return <ImageContent key={JSON.stringify([props.noteId,props.attachmentId,props.invoice])} {...props}/>;
}
export function LocalImagePreview({file}:{file:File}) {
  return <ImageContent noteId="" attachmentId="" fileName={file.name} localFile={file}/>;
}
function ImageContent({noteId,attachmentId,fileName,invoice,localFile}:Props & {localFile?:File}) {
  const [url,setUrl]=useState('');
  const [ready,setReady]=useState(false);
  const [error,setError]=useState('');
  const [attempt,setAttempt]=useState(0);
  const [zoom,setZoom]=useState(1);
  const [rotation,setRotation]=useState(0);
  const [size,setSize]=useState({width:0,height:0});
  useEffect(()=>{
    const controller=new AbortController();
    let objectUrl='';
    setUrl('');setReady(false);setError('');setZoom(1);setRotation(0);setSize({width:0,height:0});
    void (async()=>{
      try{
        const blob=localFile??await api.getImagePreview(noteId,attachmentId,controller.signal,invoice);
        if(controller.signal.aborted)return;
        objectUrl=URL.createObjectURL(blob);
        setUrl(objectUrl);
      }catch(e){
        if(!controller.signal.aborted)setError(e instanceof Error?e.message:'تعذر تحميل الصورة.');
      }
    })();
    return()=>{controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[noteId,attachmentId,invoice,attempt,localFile]);
  const sideways=rotation%180!==0;
  // Bound displayed dimensions while retaining readable zoom and scroll space.
  const scale=Math.min(1,900/Math.max(1,size.width),900/Math.max(1,size.height))*zoom;
  const w=size.width*scale,h=size.height*scale;
  return <section className="w-full min-w-0 space-y-2" aria-label="معاينة الصورة">
    {error?<div role="alert" className="rounded-lg border app-border p-3 text-sm app-text">{error} <button type="button" className="central-btn" onClick={()=>setAttempt(n=>n+1)}>إعادة محاولة المعاينة</button></div>:!ready&&<p role="status" className="p-3 text-sm app-text-muted">جارٍ تحميل الصورة...</p>}
    <div className="flex flex-wrap items-center justify-center gap-2">
      <button type="button" className="central-btn" disabled={!ready||zoom>=3} onClick={()=>setZoom(n=>Math.min(3,n+.25))}>تكبير</button>
      <button type="button" className="central-btn" disabled={!ready||zoom<=.5} onClick={()=>setZoom(n=>Math.max(.5,n-.25))}>تصغير</button>
      <button type="button" className="central-btn" disabled={!ready} onClick={()=>setRotation(n=>(n+90)%360)}>تدوير الصورة</button>
      <button type="button" className="central-btn" disabled={!ready} onClick={()=>{setZoom(1);setRotation(0)}}>إعادة تعيين</button>
      <span className="text-xs app-text-muted">{Math.round(zoom*100)}%</span>
    </div>
    {url&&!error&&<div className="w-full max-h-[65vh] overflow-auto rounded-lg border app-border app-surface p-2">
      <div className="relative mx-auto" style={ready?{width:sideways?h:w,height:sideways?w:h}:undefined}>
        <img src={url} alt={fileName} data-image-ready={ready?'true':'false'} onLoad={e=>{const {naturalWidth:width,naturalHeight:height}=e.currentTarget;if(!width||!height){setError('تعذر قراءة الصورة.');setReady(false);return;}setSize({width,height});setReady(true);}}
          onError={()=>{setReady(false);setError('تعذر فك ترميز الصورة. يمكنك تنزيل الملف الأصلي.');}}
          className={ready?'absolute max-w-none':'invisible w-px h-px'}
          style={ready?{width:w,height:h,left:'50%',top:'50%',transform:`translate(-50%, -50%) rotate(${rotation}deg)`}:undefined}/>
      </div>
    </div>}
  </section>;
}
