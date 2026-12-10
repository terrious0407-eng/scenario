export const phases = ['independent', 'rebuttal', 'synthesis'];
export const providers = ['openai', 'anthropic', 'gemini'];
const digest = /^[0-9a-f]{64}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function checkRequest(request) {
  if (!request || Object.keys(request).sort().join() !== 'phase,run,sha,ticket' ||
      !uuid.test(request.ticket) || !/^[1-9][0-9]{0,18}$/.test(request.run) ||
      !/^[0-9a-f]{40}$/.test(request.sha) || !phases.includes(request.phase)) {
    throw Error('INVALID_PILOT_REQUEST');
  }
}

function slots(phase) {
  return phase === 'synthesis' ? ['openai'] : providers;
}

function verified(row) {
  return row.state === 'validated' && row.validation_state === 'validated' &&
    row.verified === true && row.source_verified === true && row.hash_matches === true &&
    digest.test(row.content_sha256) && Number.isSafeInteger(row.attempt) && row.attempt > 0 &&
    row.result_attempt === row.attempt && (row.provider !== 'openai' || row.current_account === true);
}

// The private adapter returns the authenticated ledger readback, including the
// server's hash of each stored result. No assignment IDs or hashes leave this host.
function readRows(scope, status) {
  if (!scope.run_id || !scope.request_id || !digest.test(scope.manifest_sha256) ||
      status.run_id !== scope.run_id || status.request_id !== scope.request_id ||
      status.manifest_sha256 !== scope.manifest_sha256 || status.reserved !== true ||
      status.l3_executed_by_request !== false || !Array.isArray(status.results) ||
      status.results.length > 7) throw Error('PRIVATE_SCOPE_MISMATCH');
  const rows = new Map(status.results.map(r => [r.phase + ':' + r.provider, r]));
  if (rows.size !== status.results.length || status.results.some(r =>
    !phases.includes(r.phase) || !slots(r.phase).includes(r.provider))) throw Error('ASSIGNMENT_MATRIX_MISMATCH');
  return rows;
}

export async function executePhase(request, backend) {
  checkRequest(request);
  // Admission atomically binds this private approval to one Scenario run and
  // removes this run from every legacy dispatcher before any provider is called.
  const scope = await backend.admit(request);
  if (scope.route !== 'scenario-only' || scope.run !== request.run ||
      scope.sha !== request.sha || scope.ticket !== request.ticket) throw Error('ROUTING_NOT_CONFIRMED');
  const index = phases.indexOf(request.phase);
  const before = await backend.read(scope);
  const rows = readRows(scope, before);
  const prior = new Map();
  for (const phase of phases.slice(0, index)) {
    for (const provider of slots(phase)) {
      const key = phase + ':' + provider;
      const row = rows.get(key);
      if (!row || !verified(row)) throw Error('PRIOR_RESULT_UNVERIFIED');
      prior.set(key, row.content_sha256);
    }
  }
  if (before.phase_gate !== index) throw Error('PHASE_GATE_MISMATCH');
  // The pilot proves fresh execution. A reused, leased or ambiguous slot
  // needs reconciliation in the private ledger and cannot be re-dispatched.
  for (const phase of phases.slice(index)) {
    for (const provider of slots(phase)) {
      const row = rows.get(phase + ':' + provider);
      if (!row && phase !== request.phase) continue;
      if (!row) throw Error('MISSING_PHASE_ASSIGNMENT');
      if (row.state !== 'queued' || row.attempt !== 0 || row.content_sha256) throw Error('SLOT_NOT_FRESH');
    }
  }
  const receipts = new Map();
  for (const provider of slots(request.phase)) {
    const receipt = await backend.execute(scope, request.phase, provider);
    if (receipt.assignment_id !== scope.run_id + ':' + request.phase + ':' + provider ||
        receipt.attempt !== 1 || !digest.test(receipt.content_sha256)) throw Error('PRIVATE_EXECUTION_UNCONFIRMED');
    receipts.set(request.phase + ':' + provider, receipt.content_sha256);
  }
  const after = await backend.waitForValidation(scope, request.phase);
  const saved = readRows(scope, after);
  for (const [key, hash] of [...prior, ...receipts]) {
    if (!saved.has(key) || !verified(saved.get(key)) || saved.get(key).content_sha256 !== hash) throw Error('STORED_RESULT_MISMATCH');
  }
  if (after.phase_gate !== index + 1 || (index === 2 &&
      (after.complete !== true || after.run_state !== 'ready_for_review'))) throw Error('PHASE_INCOMPLETE');
  return {phase: request.phase, verified: receipts.size};
}
