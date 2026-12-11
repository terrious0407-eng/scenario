import assert from 'node:assert/strict';
import {appendFileSync} from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const control = 'https://scenario-operations-control.terrious0407.workers.dev';
const [action] = process.argv.slice(2);
assert.ok(['next','preflight','start','status','stop'].includes(action));
const ticket = process.env.L2_TICKET;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
if(action==='next')assert.equal(process.env.GITHUB_EVENT_NAME,'schedule');
else assert.match(ticket,uuid);
const issuer = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
issuer.searchParams.set('audience', 'scenario-operations-v1');
const deadline = Date.now() + (action==='status'?60:5) * 60000;
while (true) {
  const token = await fetch(issuer, {headers:{Authorization:'Bearer ' + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN},
    redirect:'error', signal:AbortSignal.timeout(15000)});
  assert.ok(token.ok, 'GitHub identity unavailable');
  const {value} = await token.json();
  const result = await fetch(control + '/analysis/' + action, {method:'POST',redirect:'error',
    signal:AbortSignal.timeout(40000), headers:{Authorization:'Bearer ' + value,'Content-Type':'application/json'},
    body:JSON.stringify(action==='next'?{}:{ticket})});
  if(action==='next' && result.status===200){
    const next=await result.json();
    assert.match(next.ticket,uuid);
    appendFileSync(process.env.GITHUB_OUTPUT,'ticket='+next.ticket+'\n');
    break;
  }
  if (action === 'start' && result.status === 202 || action !== 'start' && result.status === 204) break;
  if (action === 'preflight' || action === 'start' || result.status !== 202 || Date.now() >= deadline) {
    const code = result.headers.get('X-Scenario-Diagnostic') || '';
    const safe = /^(?:CONTROL_(?:CONFIG|INTERNAL)|LOOKUP_RESPONSE|(?:LOOKUP|START|STOP)_(?:FETCH|HTTP_[1-5][0-9]{2}))$/.test(code);
    throw Error('Private executor lifecycle unconfirmed: HTTP ' + result.status + (safe ? ' (' + code + ')' : ''));
  }
  await sleep(15000);
}
