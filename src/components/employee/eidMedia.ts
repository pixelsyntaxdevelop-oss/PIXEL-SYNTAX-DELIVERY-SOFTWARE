import { parseIdentityText } from './eidIdentity';
export type PortraitRect = { x: number; y: number; width: number; height: number };
export const defaultPortrait: PortraitRect = { x: 0.045, y: 0.22, width: 0.25, height: 0.55 };
export async function loadIdentityCanvas(file: File) {
  const canvas = document.createElement('canvas'); const context = canvas.getContext('2d');
  if (!context) throw new Error('Image renderer unavailable');
  let text = '';
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    try {
      const pdf = await task.promise; const page = await pdf.getPage(1);
      const base = page.getViewport({scale:1}); const viewport = page.getViewport({scale: Math.min(3, 1800 / Math.max(base.width, base.height))});
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, canvasContext: context, viewport, background:'white' }).promise;
      for(let i=1;i<=Math.min(2,pdf.numPages);i++){
        const content = await (await pdf.getPage(i)).getTextContent();
        text += content.items.map(item=>'str' in item ? item.str + ('hasEOL' in item && item.hasEOL ? '\n' : ' ') : '').join('')+'\n';
      }
    } finally { await task.destroy(); }
  } else {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 2200 / Math.max(bitmap.width,bitmap.height));
      canvas.width = Math.max(1,Math.round(bitmap.width*scale)); canvas.height = Math.max(1,Math.round(bitmap.height*scale));
      context.fillStyle='white';context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(bitmap,0,0,canvas.width,canvas.height);
    } finally { bitmap.close(); }
  }
  return { canvas, text };
}
export async function readIdentity(canvas: HTMLCanvasElement, pdfText: string) {
  const existing = parseIdentityText(pdfText);
  if (existing.eid && existing.name && existing.expiry) return existing;
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', 1, { workerPath:'/ocr/worker.min.js', corePath:'/ocr/core',langPath:'/ocr/lang',workerBlobURL:false,cacheMethod:'none' });
  try {
    const { data } = await worker.recognize(canvas);
    const result = parseIdentityText(data.text);
    return { name:result.name||existing.name,eid:result.ambiguous||existing.ambiguous?'':result.eid||existing.eid,expiry:result.expiry||existing.expiry,ambiguous:result.ambiguous||existing.ambiguous||!!(result.eid&&existing.eid&&result.eid!==existing.eid) };
  } finally { await worker.terminate(); }
}
export async function makePortrait(canvas: HTMLCanvasElement, rect: PortraitRect): Promise<File> {
  const x=Math.max(0,Math.min(.99,rect.x)), y=Math.max(0,Math.min(.99,rect.y));
  const w=Math.min(1-x,Math.max(.02,rect.width)),h=Math.min(1-y,Math.max(.02,rect.height));
  const photo=document.createElement('canvas');photo.width=360;photo.height=450;
  const ctx=photo.getContext('2d');if(!ctx)throw new Error('Photo renderer unavailable');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,360,450);
  const sw=w*canvas.width, sh=h*canvas.height, scale=Math.min(340/sw,430/sh);
  ctx.drawImage(canvas,x*canvas.width,y*canvas.height,sw,sh,(360-sw*scale)/2,(450-sh*scale)/2,sw*scale,sh*scale);
  const blob=await new Promise<Blob>((resolve,reject)=>photo.toBlob(b=>b?resolve(b):reject(new Error('Photo crop failed')),'image/jpeg',.9));
  return new File([blob],'profile-photo.jpg',{type:'image/jpeg'});
}
