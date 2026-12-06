import assert from 'node:assert/strict';
import { isDocumentUploadEmployeeEligible as eligible, collectDocumentUploadEmployees } from '../server/documentEmployeeEligibility';

async function verify() {
  for (const current_status of ['Cancelled', 'Cancel', 'Canceled', 'Exited', 'Inactive', 'Terminated', 'Termination', 'Absconding', 'ABSCONDED']) {
    assert.equal(eligible({current_status}), false, current_status);
  }
  for (const current_status of ['Assigned / Active', 'Available / Unassigned', 'On Hold', 'Suspended', 'On Leave', 'Emergency Leave', 'Active', 'Cancellation Pending']) {
    assert.equal(eligible({current_status}), true, current_status);
  }
  assert.equal(eligible({current_status:'On Hold', status:'Cancelled'}), true);
  assert.equal(eligible({current_status:'Terminated', status:'ACTIVE'}), false);
  assert.equal(eligible({current_status:' ', status:'Cancelled'}), false);
  assert.equal(eligible({working_status:'Absconding'}), false);
  assert.equal(eligible({current_status:'Active', is_archived:true}), false);
  const pages = [
    [{id:'1', current_status:'Exited'}, {id:'2', current_status:'Terminated'}],
    [{id:'3', current_status:'On Hold'}, {id:'4', current_status:'Assigned / Active'}],
  ];
  let calls = 0;
  const rows = await collectDocumentUploadEmployees(async after => {
    assert.equal(after, calls === 0 ? undefined : '2');
    return pages[calls++];
  }, 2, 2);
  assert.deepEqual(rows.map(row=>row.id), ['3','4']);
  assert.equal(calls, 2);
  console.log('Document employee eligibility regression passed');
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
