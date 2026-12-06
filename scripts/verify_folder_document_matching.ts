import assert from 'node:assert/strict';
import { matchFolderDocument, folderSlotConflicts, folderMime } from '../src/components/documents/folderDocumentMatching';
const types = [
  {id:'dt_eid', name:'Emirates ID'}, {id:'dt_passport',name:'Passport'},
  {id:'dt_labor', name:'Labour Card'}, {id:'dt_visa', name:'Residence Visa'},
  {id:'dt_dl',name:'Driving License'}, {id:'insurance',name:'Health Insurance'},
];
const match = (name: string, mime='application/pdf', text='') => matchFolderDocument(name,mime,types,text)?.key;
assert.equal(match('Ahmed_Emirates_ID.pdf'),'dt_eid:pdf');
assert.equal(match('Ahmed_EID_front.jpg','image/jpeg'),'dt_eid:front');
assert.equal(match('EID_BACK.png','image/png'),'dt_eid:back');
assert.equal(match('passport copy.pdf'),'dt_passport:file');
assert.equal(match('LABOR-CARD.pdf'),'dt_labor:file');
assert.equal(match('work-permit.jpg','image/jpeg'),'dt_labor:file');
assert.equal(match('ResidenceVisa.pdf'),'dt_visa:file');
assert.equal(match('visa.pdf'),'dt_visa:file');
assert.equal(match('Health Insurance.pdf'),'insurance:file');
assert.equal(match('Ahmed.jpg','image/jpeg'),undefined);
assert.equal(match('Hamid.pdf'),undefined);
assert.equal(match('EID.jpg','image/jpeg'),undefined);
assert.equal(match('EID-front-back.jpg','image/jpeg'),undefined);
assert.equal(match('passport_visa.pdf'),undefined);
assert.equal(match('scan001.pdf','application/pdf','United Arab Emirates Identity Card'),'dt_eid:pdf');
assert.equal(match('scan002.pdf','application/pdf','Electronic Work Permit'),'dt_labor:file');
assert.equal(match('scan003.pdf','application/pdf','Residence Permit Passport Number 123'),'dt_visa:file');
assert.equal(match('scan004.pdf','application/pdf','Residence Permit Electronic Work Permit'),undefined);
assert.equal(match('visa.pdf','application/pdf','Residence Permit Passport Number 123'),'dt_visa:file');
assert.equal(folderSlotConflicts('dt_eid:pdf','dt_eid:back'),true);
assert.equal(folderSlotConflicts('dt_eid:front','dt_eid:back'),false);
assert.equal(folderSlotConflicts('dt_eid:front','dt_eid:front'),true);
assert.equal(folderSlotConflicts('dt_eid:pdf','dt_passport:file'),false);
assert.equal(folderMime({name:'passport.PDF',type:''}),'application/pdf');
assert.equal(folderMime({name:'passport.pdf',type:'image/png'}),'');
assert.equal(folderMime({name:'notes.txt',type:'text/plain'}),'');
console.log('26 folder document matching checks passed');
