import { mkdirSync, copyFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const output = 'public/ocr';
mkdirSync(join(output,'core'),{recursive:true});mkdirSync(join(output,'lang'),{recursive:true});
copyFileSync('node_modules/tesseract.js/dist/worker.min.js',join(output,'worker.min.js'));
for(const name of readdirSync('node_modules/tesseract.js-core')) {
  if (/^tesseract-core.*\.wasm(?:\.js)?$/.test(name)) copyFileSync(join('node_modules/tesseract.js-core',name),join(output,'core',name));
}
copyFileSync('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',join(output,'lang','eng.traineddata.gz'));

mkdirSync(join(output,'portrait'),{recursive:true});
for(const name of ['tiny_face_detector_model-weights_manifest.json','tiny_face_detector_model.bin'])copyFileSync(join('node_modules/@vladmandic/face-api/model',name),join(output,'portrait',name));
