import { mkdirSync, copyFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const output = 'public/ocr';
mkdirSync(join(output,'core'),{recursive:true});mkdirSync(join(output,'lang'),{recursive:true});
copyFileSync('node_modules/tesseract.js/dist/worker.min.js',join(output,'worker.min.js'));
for(const name of readdirSync('node_modules/tesseract.js-core')) {
  if (/^tesseract-core.*\.wasm(?:\.js)?$/.test(name)) copyFileSync(join('node_modules/tesseract.js-core',name),join(output,'core',name));
}
copyFileSync('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',join(output,'lang','eng.traineddata.gz'));
