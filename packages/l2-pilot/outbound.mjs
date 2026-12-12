import { execFileSync } from 'node:child_process';
import { isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { checkRequest, executePhase, phases } from './phases.mjs';

const owner = 'terrious0407-eng';
const repo = owner + '/scenario';
const workflow = '.github/workflows/l2-outbound.yml';
const modes = ['probe', 'analysis'];
const descriptions = {pending: 'Private executor connected', success: 'Private execution verified', failure: 'Private execution incomplete'};
const context = id => 'scenario/l2/' + id;

export function checkRun(run, id, ticket, mode, sha, claimedLease=false) {
  checkRequest({ticket, run: id, sha, phase: 'independent'});
  const scheduled=claimedLease && mode==='analysis' && run.event==='schedule' && run.display_title==='L2 scheduled analysis';
  const batch=claimedLease && mode==='analysis' && run.event==='workflow_dispatch' && run.display_title==='L2 approved batch';
  const manual=run.event==='workflow_dispatch' && run.display_title==='L2 '+mode+' · '+ticket;
  if (!modes.includes(mode) || String(run.id) !== id || run.repository?.full_name !== repo ||
      run.head_sha !== sha || run.head_branch !== 'main' || run.path !== workflow ||
      !(manual||scheduled||batch) || run.actor?.login !== owner ||
      run.triggering_actor?.login !== owner || run.run_attempt !== 1 ||
      run.status !== 'in_progress') {
    throw Error('RUN_NOT_AUTHORIZED');
  }
}

export function receipt(rows, id) {
  const row = rows.find(s => s.context === context(id) && s.creator?.login === owner);
  if (!row) return 'absent';
  if (!Object.hasOwn(descriptions, row.state) || row.description !== descriptions[row.state]) {
    throw Error('INVALID_RECEIPT');
  }
  return row.state;
}

// Local authentication stays in GitHub CLI's credential store.
function gh(...args) {
  return execFileSync(process.env.GH_BIN || 'gh', args, {
    encoding: 'utf8', timeout: 45000, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  }).trim();
}

async function wait() {
  const {GITHUB_RUN_ID: id, GITHUB_SHA: sha, L2_MODE: mode, L2_TICKET: ticket} = process.env;
  checkRequest({ticket, run:id, sha, phase:'independent'});
  if (!modes.includes(mode)) throw Error('INVALID_MODE');
  const started = Date.now();
  const headers = {Authorization: 'Bearer ' + process.env.GH_TOKEN, 'User-Agent': 'scenario-l2-receipt'};
  while (Date.now() - started < 180 * 60000) {
    let state = 'absent';
    for (let page = 1; ; page++) {
      const url = 'https://api.github.com/repos/' + repo + '/commits/' + sha + '/statuses?per_page=100&page=' + page;
      const response = await fetch(url, {headers, redirect:'error', signal:AbortSignal.timeout(30000)});
      if (!response.ok) throw Error('STATUS_READ_FAILED');
      const rows = await response.json();
      state = receipt(rows, id);
      if (state !== 'absent' || rows.length < 100) break;
    }
    if (state === 'success') {
      console.log(mode === 'probe' ? 'Private executor connectivity verified' : 'Verified private results: independent 3, rebuttal 3, synthesis 1');
      return;
    }
    if (state === 'failure' || (state === 'absent' && Date.now() - started > 5 * 60000)) throw Error('EXECUTOR_INCOMPLETE');
    await sleep(state === 'pending' ? 30000 : 10000);
  }
  throw Error('EXECUTOR_TIMEOUT');
}

async function consume(id, ticket, mode) {
  const path = 'repos/' + repo;
  const getRun = () => JSON.parse(gh('api', path + '/actions/runs/' + id));
  if (!/^[1-9][0-9]{0,18}$/.test(id) || !modes.includes(mode)) throw Error('INVALID_INPUT');
  const sha = gh('api', path + '/branches/main', '--jq', '.commit.sha');
  checkRun(getRun(), id, ticket, mode, sha);
  if (gh('api', 'user', '--jq', '.login') !== owner) throw Error('OWNER_LOGIN_REQUIRED');
  const publish = state => gh('api', '--silent', '-X', 'POST', path + '/statuses/' + sha,
    '-f', 'state=' + state, '-f', 'context=' + context(id), '-f', 'description=' + descriptions[state]);
  let backend;
  if (mode === 'analysis') {
    const adapter = process.env.SCENARIO_L2_PRIVATE_ADAPTER;
    if (!adapter || !isAbsolute(adapter)) throw Error('PRIVATE_ADAPTER_REQUIRED');
    backend = await (await import(pathToFileURL(adapter).href)).createBackend();
  }
  publish('pending');
  try {
    if (mode === 'analysis') {
      for (const phase of phases) {
        checkRun(getRun(), id, ticket, mode, sha);
        await executePhase({ticket, run:id, sha, phase}, backend);
      }
    }
  } catch {
    publish('failure');
    throw Error('PRIVATE_EXECUTION_INCOMPLETE');
  }
  publish('success');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [command, ...args] = process.argv.slice(2);
    if (command === 'wait' && args.length === 0) await wait();
    else if (command === 'consume' && args.length === 3) await consume(...args);
    else throw Error('INVALID_COMMAND');
  } catch {
    console.error('L2 executor did not verify this request.');
    process.exitCode = 1;
  }
}
