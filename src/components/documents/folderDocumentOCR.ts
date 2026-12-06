import { createWorker } from 'tesseract.js';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { matchFolderContent, type FolderDocType, type FolderMatch } from './folderDocumentMatching';

type Result={text:string;match?:FolderMatch;confidence:number};
export async function createFolderReader() {
  // All OCR assets are served by the same ERP; documents never go to an external OCR provider.
  let worker: Awaited<ReturnType<typeof createWorker>>|undefined;
  async function recognize(canvas:HTMLCanvasElement) {
    if(!worker) worker=await createWorker('eng',1,{workerPath:'/ocr/worker.min.js',corePath:'/ocr/core',langPath:'/ocr/lang',workerBlobURL:false,cacheMethod:'none'});
    const {data}=await worker.recognize(canvas);return {text:data.text,confidence:data.confidence};
  }
  function rotate(source:HTMLCanvasElement,degrees:number) {
    const c=document.createElement('canvas');const swap=degrees===90||degrees===270;
    c.width=swap?source.height:source.width;c.height=swap?source.width:source.height;
    const ctx=c.getContext('2d');if(!ctx)throw new Error('Image rendering unavailable');
    ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.translate(c.width/2,c.height/2);ctx.rotate(degrees*Math.PI/180);ctx.drawImage(source,-source.width/2,-source.height/2);return c;
  }
  async function scanImage(canvas:HTMLCanvasElement,mime:string,types:FolderDocType[]):Promise<Result> {
    let best:Result={text:'',confidence:0};
    for(const angle of [0,90,270,180]){
      const scan=await recognize(angle?rotate(canvas,angle):canvas);
      const match=scan.confidence>=35?matchFolderContent(scan.text,mime,types):undefined;
      if(match)return {...scan,match};
      if(scan.confidence>best.confidence)best=scan;
    }
    return best;
  }
  async function read(file:File,types:FolderDocType[]):Promise<Result>{
    if(file.type==='application/pdf'){
      const pdfjs=await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc=new URL('pdfjs-dist/build/pdf.worker.min.mjs',import.meta.url).toString();
      const task=pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer())});
      try{
        const pdf=await task.promise;
        const result:Result[]=[];
        // Read every page up to a fixed limit; never classify an unread remainder as one document.
        if(pdf.numPages>12)throw new Error('PDF contains more than 12 pages');
        for(let i=1;i<=pdf.numPages;i++){
          const page=await pdf.getPage(i);const content=await page.getTextContent();
          const extracted=content.items.map(item=>'str' in item?item.str:'').join(' ');
          const direct=matchFolderContent(extracted,file.type,types);
          if(direct){result.push({text:extracted,match:direct,confidence:100});continue;}
          const base=page.getViewport({scale:1}),viewport=page.getViewport({scale:Math.min(3,2000/Math.max(base.width,base.height))});
          const c=document.createElement('canvas');c.width=Math.ceil(viewport.width);c.height=Math.ceil(viewport.height);
          const ctx=c.getContext('2d');if(!ctx)throw new Error('PDF rendering unavailable');
          await page.render({canvas:c,canvasContext:ctx,viewport,background:'white'}).promise;
          const scan=await scanImage(c,file.type,types);result.push({...scan,text:extracted+'\n'+scan.text});c.width=0;c.height=0;
        }
        const combined=result.map(r=>r.text).join('\n');
        const matches=[...new Set(result.filter(r=>r.match).map(r=>r.match!.key))];
        const match=matches.length===1?result.find(r=>r.match)?.match:undefined;
        return {text:combined,match,confidence:Math.max(0,...result.map(r=>r.confidence))};
      }finally{await task.destroy();}
    }
    const bitmap=await createImageBitmap(file);
    try{
      const canvas=document.createElement('canvas'),scale=Math.min(2200/Math.max(bitmap.width,bitmap.height),2);
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Image renderer unavailable');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      return await scanImage(canvas,file.type,types);
    }finally{bitmap.close();}
  }
  return {read,close:async()=>{if(worker)await worker.terminate();}};
}
