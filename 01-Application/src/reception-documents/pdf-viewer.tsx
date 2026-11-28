'use client';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import type {PDFDocumentLoadingTask,PDFDocumentProxy,RenderTask} from 'pdfjs-dist';
import {Button} from '@/components/ui/controls';
import {useLocalization} from '@/localization/localization-provider';
import {useDocumentRequest} from './use-documents';
import {archiveText} from '@/invoice-archive/text';

export function LocalPdfViewer({title,number,endpoint,read,actions,onClose,testId,unavailableText}:{
  title:string;number:string;endpoint:'invoice-archive'|'order-card'|'reception-documents';read:(request:ReturnType<typeof useDocumentRequest>)=>Promise<Response>;actions?:ReactNode;onClose:()=>void;testId:string;unavailableText?:string;
}){
  const {locale}=useLocalization(),m=archiveText[locale],request=useDocumentRequest(endpoint);
  const [pdf,setPdf]=useState<PDFDocumentProxy|null>(null),[page,setPage]=useState(1),[ready,setReady]=useState(false);
  const [unavailable,setUnavailable]=useState(false);
  const [error,setError]=useState(false),[attempt,setAttempt]=useState(0);
  const [download,setDownload]=useState<string|null>(null);
  const canvas=useRef<HTMLCanvasElement>(null),heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{heading.current?.focus();},[]);
  useEffect(()=>{
    let active=true,task:PDFDocumentLoadingTask|undefined,url:string|undefined;
    async function open(){
      const [response,engine]=await Promise.all([read(request),import('pdfjs-dist')]);
      const blob=await response.blob(),bytes=await blob.arrayBuffer();
      if(!active)return;
      url=URL.createObjectURL(blob);setDownload(url);
      engine.GlobalWorkerOptions.workerSrc='/pdf-engine';
      task=engine.getDocument({data:new Uint8Array(bytes),useWasm:false,disableFontFace:true,useSystemFonts:false,isOffscreenCanvasSupported:false});
      const document=await task.promise;if(active)setPdf(document);
    }
    open().catch((reason:unknown)=>{if(active){setUnavailable(Boolean(unavailableText && reason instanceof Error && reason.message==='NOT_AVAILABLE'));setError(true);}});
    return ()=>{active=false;if(url)URL.revokeObjectURL(url);void task?.destroy().catch(()=>{});};
  },[read,request,attempt,unavailableText]);
  useEffect(()=>{
    const target=canvas.current;
    if(!target||!pdf)return;
    let active=true,render:RenderTask|undefined;
    async function draw(document:PDFDocumentProxy,element:HTMLCanvasElement){
      const current=await document.getPage(page);if(!active)return;
      const viewport=current.getViewport({scale:1.45});element.width=Math.ceil(viewport.width);element.height=Math.ceil(viewport.height);
      render=current.render({canvas:element,viewport});await render.promise;
      if(active)setReady(true);
    }
    draw(pdf,target).catch(()=>{if(active)setError(true);});
    return ()=>{active=false;render?.cancel();};
  },[pdf,page]);
  const turn=(p:number)=>{setReady(false);setPage(p);};
  return <section className="invoice-preview" aria-label={m.preview} data-testid={testId}>
    <div className="archive-heading"><h3 ref={heading} tabIndex={-1}>{title}</h3>
      <Button variant="ghost" onClick={onClose}>{m.close}</Button></div>
    <div className="archive-actions">
      {actions}
      {download&&<a href={download} download={number+'.pdf'}>{m.download}</a>}
    </div>
    {error?<p role="alert">{unavailable?unavailableText:m.error} <Button variant="secondary" onClick={()=>{setDownload(null);setPdf(null);setReady(false);setError(false);setPage(1);setAttempt(n=>n+1);}}>{m.retry}</Button></p>:
      <><p aria-live="polite">{ready&&pdf?m.page+' '+page+' / '+pdf.numPages:m.loading}</p>
        <canvas hidden={!ready} ref={canvas} aria-label={number+' · '+m.page+' '+page}/>
        {pdf&&pdf.numPages>1&&<div className="archive-actions"><Button variant="secondary" disabled={page<=1} onClick={()=>turn(page-1)}>{m.prev}</Button>
          <Button variant="secondary" disabled={page>=pdf.numPages} onClick={()=>turn(page+1)}>{m.next}</Button></div>}
      </>}
  </section>;
}
