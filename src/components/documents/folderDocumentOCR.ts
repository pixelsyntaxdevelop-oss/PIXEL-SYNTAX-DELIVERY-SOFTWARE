import { createWorker, PSM } from 'tesseract.js';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { resolveFolderDocument, type FolderDocType, type FolderMatch } from './folderDocumentMatching';
import { extractDocumentExpiry, extractSpatialExpiry, type OCRWord } from './documentExpiry';

export type FolderReadResult={text:string;match?:FolderMatch;confidence:number;expiry:string};
export async function createFolderReader() {
  // OCR stays on the user's device. Cache only public model assets, not document bytes.
  let worker: Awaited<ReturnType<typeof createWorker>>|undefined;
  async function recognize(canvas:HTMLCanvasElement, sparse=false, mrz=false, block=false) {
    if(!worker) worker=await createWorker('eng',1,{workerPath:'/ocr/worker.min.js',corePath:'/ocr/core',langPath:'/ocr/lang',workerBlobURL:false});
    await worker.setParameters({tessedit_pageseg_mode:mrz||block?PSM.SINGLE_BLOCK:sparse?PSM.SPARSE_TEXT:PSM.AUTO,tessedit_char_whitelist:mrz?'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<':''});
    const {data}=await worker.recognize(canvas);
    return {text:data.text,confidence:data.confidence,words:data.words as OCRWord[]};
  }
  function rotate(source:HTMLCanvasElement,degrees:number) {
    const c=document.createElement('canvas');const swap=degrees===90||degrees===270;
    c.width=swap?source.height:source.width;c.height=swap?source.width:source.height;
    const ctx=c.getContext('2d');if(!ctx)throw new Error('Image rendering unavailable');
    ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.translate(c.width/2,c.height/2);ctx.rotate(degrees*Math.PI/180);ctx.drawImage(source,-source.width/2,-source.height/2);return c;
  }
  function result(name:string,text:string,mime:string,types:FolderDocType[],confidence:number,words:OCRWord[]=[]):FolderReadResult{
    const match=resolveFolderDocument(name,text,mime,types);
    const textual=match?extractDocumentExpiry(text,match.key.split(':')[0]):'';
    const spatial=match?extractSpatialExpiry(words):'';
    const expiry=textual&&spatial&&textual!==spatial?'':textual||spatial;
    return {text,match,confidence,expiry};
  }
  async function scanImage(canvas:HTMLCanvasElement,name:string,mime:string,types:FolderDocType[]):Promise<FolderReadResult>{
    const first=await recognize(canvas);
    let best=result(name,first.text,mime,types,first.confidence,first.words);
    if(best.match&&best.expiry)return best;
    if(!best.match || (!best.expiry && (first.confidence<65||/passport|visa|residen|labou?r|work permit/i.test(name)))){
      // A sparse-text pass is usually more useful for cards than rotating a readable scan.
      const sparse=await recognize(canvas,true);
      const other=result(name,sparse.text,mime,types,sparse.confidence,sparse.words);
      if(other.match&&other.expiry)return other;
      if((!!other.match&&!best.match)||(!!other.match===!!best.match&&other.confidence>best.confidence))best=other;
    }
    // Dense visa and passport scans can be more legible as a single block than in automatic layout mode.
    if(!best.match||(!best.expiry&&/passport|visa|residen|labou?r|work permit/i.test(name))){
      const block=await recognize(canvas,false,false,true);
      const candidate=result(name,block.text,mime,types,block.confidence,block.words);
      if(candidate.match&&candidate.expiry)return candidate;
      if((candidate.match&&!best.match)||(!!candidate.match===!!best.match&&candidate.confidence>best.confidence))best=candidate;
    }
    // MRZ is often much smaller than the rest of a passport page. Read its lower
    // band separately when the passport is not yet identified or its date is missing.
    if((!best.match||(!best.expiry&&best.match.key.startsWith('dt_passport:')))&&(/passport|pass[ _-]port/i.test(name)||/<{2,}/.test(best.text))){
      const band=document.createElement('canvas'),start=Math.floor(canvas.height*.55),scale=Math.min(2,2500/canvas.width);
      band.width=Math.round(canvas.width*scale);band.height=Math.max(1,Math.round((canvas.height-start)*scale));
      const ctx=band.getContext('2d');
      try{if(ctx){
        ctx.drawImage(canvas,0,start,canvas.width,canvas.height-start,0,0,band.width,band.height);
        const scan=await recognize(band,false,true);
        const candidate=result(name,best.text+'\n'+scan.text,mime,types,Math.max(best.confidence,scan.confidence));
        if(candidate.match&&candidate.expiry)return candidate;
        if(candidate.match&&!best.match)best=candidate;
      }}finally{band.width=0;band.height=0;}
    }
    if(best.match || (best.confidence>=65&&best.text.trim().length>=50))return best;
    // Only poorly read or sideways pages need rotation; stop as soon as the type is verified.
    for(const angle of [90,270,180]){
      const rotated=rotate(canvas,angle);
      try{
        const scan=await recognize(rotated);
        const next=result(name,scan.text,mime,types,scan.confidence,scan.words);
        if(next.match)return next;
        if(next.confidence>best.confidence)best=next;
        if(best.confidence>=65&&best.text.trim().length>=50)break;
      }finally{rotated.width=0;rotated.height=0;}
    }
    return best;
  }
  async function read(file:File,types:FolderDocType[]):Promise<FolderReadResult>{
    if(file.type==='application/pdf'){
      const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc=pdfWorkerUrl;
      const task=pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer())});
      try{
        const pdf=await task.promise;
        const results:FolderReadResult[]=[];
        if(pdf.numPages>12)throw new Error('PDF contains more than 12 pages');
        for(let i=1;i<=pdf.numPages;i++){
          const page=await pdf.getPage(i);const content=await page.getTextContent();
          // Keep PDF text line structure to associate expiry labels with the actual value.
          let extracted='',lastY:number|undefined;
          for(const item of content.items)if('str' in item){
            const y=item.transform[5];
            if(lastY!==undefined&&Math.abs(lastY-y)>3&&!extracted.endsWith('\n'))extracted+='\n';
            extracted+=item.str+(item.hasEOL?'\n':' ');lastY=y;
          }
          const direct=result(file.name,extracted,file.type,types,100);
          if(direct.match&&direct.expiry){results.push(direct);continue;}
          // A text-based page with no expiry label may still have a scanned ID overlay.
          const base=page.getViewport({scale:1}),viewport=page.getViewport({scale:Math.min(3,1800/Math.max(base.width,base.height))});
          const c=document.createElement('canvas');c.width=Math.ceil(viewport.width);c.height=Math.ceil(viewport.height);
          const ctx=c.getContext('2d');if(!ctx)throw new Error('PDF rendering unavailable');
          try{
            await page.render({canvas:c,canvasContext:ctx,viewport,background:'white'}).promise;
            const scan=await scanImage(c,file.name,file.type,types);
            // Never combine conflicting categories into a single PDF.
            const conflict=direct.match&&scan.match&&direct.match.key!==scan.match.key;
            if(conflict)return {text:extracted+'\n'+scan.text,confidence:0,expiry:''};
            const chosen=direct.match?direct:scan;
            const combined=extracted+'\n'+scan.text;
            const candidates=new Set([direct.expiry,scan.expiry,chosen.match?extractDocumentExpiry(combined,chosen.match.key.split(':')[0]):''].filter(Boolean));
            const expiry=candidates.size===1?[...candidates][0]:'';
            results.push({...chosen,text:combined,expiry,confidence:Math.max(direct.match?100:0,scan.confidence)});
          }finally{c.width=0;c.height=0;page.cleanup();}
        }
        const text=results.map(r=>r.text).join('\n');
        const matches=[...new Set(results.filter(r=>r.match).map(r=>r.match!.key))];
        const match=matches.length===1?results.find(r=>r.match)?.match:undefined;
        const dates=new Set([...results.map(r=>r.expiry),match?extractDocumentExpiry(text,match.key.split(':')[0]):''].filter(Boolean));
        const expiry=match&&dates.size===1?[...dates][0]:'';
        return {text,match,expiry,confidence:Math.max(0,...results.map(r=>r.confidence))};
      }finally{await task.destroy();}
    }
    const bitmap=await createImageBitmap(file);
    const canvas=document.createElement('canvas');
    try{
      const scale=Math.min(1800/Math.max(bitmap.width,bitmap.height),2);
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Image renderer unavailable');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      return await scanImage(canvas,file.name,file.type,types);
    }finally{bitmap.close();canvas.width=0;canvas.height=0;}
  }
  return {read,close:async()=>{if(worker)await worker.terminate();}};
}
