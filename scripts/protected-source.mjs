import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';

const stage = process.argv[2];
const {GITHUB_RUN_ID: run, GITHUB_SHA: sha, TICKET: ticket, GH_TOKEN: token} = process.env;
assert.ok(['verify','deploy'].includes(stage));
assert.match(run, /^[1-9]\d{0,18}$/);
assert.match(sha, /^[0-9a-f]{40}$/);
assert.match(ticket, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const context = 'scenario/source/' + run + '/' + stage;
const url = 'https://api.github.com/repos/terrious0407-eng/scenario/commits/' + sha + '/statuses';
const headers = {Authorization: 'Bearer ' + token, 'User-Agent': 'scenario-protected-source'};
for (const deadline = Date.now() + 23 * 60000; ; await sleep(10000)) {
  assert.ok(Date.now() < deadline, 'Private receipt timed out');
  let receipt;
  for (let page = 1; !receipt; page++) {
    const res = await fetch(url + '?per_page=100&page=' + page, {headers, redirect:'error', signal:AbortSignal.timeout(20000)});
    assert.ok(res.ok, 'GitHub status unavailable');
    const rows = await res.json();
    receipt = rows.find(row => row.context === context && row.creator?.id === 339539582);
    if (rows.length < 100) break;
  }
  if (!receipt || receipt.state === 'pending') continue;
  assert.equal(receipt.state, 'success', 'Private execution failed');
  assert.equal(receipt.description, ticket);
  break;
}
