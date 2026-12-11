import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';

const { OPERATION: operation, TICKET: input, CONTROL_URL, GITHUB_RUN_ID } = process.env;
const endpoint = new URL(CONTROL_URL);
assert.equal(endpoint.protocol, 'https:');
const ticket = ['validate', 'p1'].includes(operation) ? 'run-' + GITHUB_RUN_ID : input;
assert.match(ticket, /^(?:run-[1-9][0-9]{0,19}|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/);
const issuer = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
issuer.searchParams.set('audience', 'scenario-operations-v1');
const oidc = await fetch(issuer, {
  headers: { Authorization: 'Bearer ' + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN },
  redirect: 'error', signal: AbortSignal.timeout(15000),
});
assert.ok(oidc.ok, 'GitHub OIDC unavailable');
const { value } = await oidc.json();
const response = await fetch(new URL('/operation', endpoint), {
  method: 'POST', redirect: 'error', signal: AbortSignal.timeout(45000),
  headers: { Authorization: 'Bearer ' + value, 'Content-Type': 'application/json' },
  body: JSON.stringify({ operation, ticket }),
});
assert.ok(response.ok, 'Control service returned HTTP ' + response.status);
const receipt = await response.json();
assert.ok(receipt.ticket === ticket, 'Receipt mismatch');
if (operation === 'authorize') assert.equal(receipt.state, 'ready', 'Approval not issued');
const states = ['ready','starting','queued','running','succeeded','failed','cancelled','skipped','expired','unknown'];
assert.ok(states.includes(receipt.state), 'Invalid receipt');
console.log('::notice title=Private execution::' + receipt.state);
appendFileSync(process.env.GITHUB_STEP_SUMMARY,
  `Receipt: **${ticket}**\n\nPrivate execution: **${receipt.state}**\n\nRefresh with Operations → status and this receipt ID.\n`);
if (['failed','cancelled','skipped','expired','unknown'].includes(receipt.state)) process.exitCode = 1;
