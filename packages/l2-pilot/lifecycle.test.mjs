import test from 'node:test';
import assert from 'node:assert/strict';

test('analysis sends only the opaque ticket to the control service and verifies the stop response',async t=>{
  const args=process.argv;
  t.after(()=>{process.argv=args;});
  const ticket='ab123456-1234-4567-8234-123456789abc';
  process.env.L2_TICKET=ticket;
  process.env.ACTIONS_ID_TOKEN_REQUEST_URL='https://issuer.example/identity';
  process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN='fixture';
  let status=202;
  let diagnostic='';
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(options.redirect,'error');
    if(new URL(url).hostname==='issuer.example') {
      assert.equal(url.searchParams.get('audience'),'scenario-operations-v1');
      return Response.json({value:'identity-fixture'});
    }
    assert.equal(new URL(url).origin,'https://scenario-operations-control.terrious0407.workers.dev');
    assert.equal(options.headers.Authorization,'Bearer identity-fixture');
    assert.deepEqual(JSON.parse(options.body),{ticket});
    calls.push(new URL(url).pathname);
    return new Response(null,{status,headers:{'X-Scenario-Diagnostic':diagnostic}});
  });
  process.argv=['node','script','start'];
  await import('../../scripts/l2-lifecycle.mjs?start');
  status=204;
  process.argv=['node','script','preflight'];
  await import('../../scripts/l2-lifecycle.mjs?preflight');
  process.argv=['node','script','status'];
  await import('../../scripts/l2-lifecycle.mjs?status');
  process.argv=['node','script','stop'];
  await import('../../scripts/l2-lifecycle.mjs?stop');
  status=403;
  diagnostic='LOOKUP_HTTP_403';
  await assert.rejects(import('../../scripts/l2-lifecycle.mjs?denied'),/unconfirmed: HTTP 403 \(LOOKUP_HTTP_403\)/);
  diagnostic='private fixture detail';
  await assert.rejects(import('../../scripts/l2-lifecycle.mjs?redacted'),{message:'Private executor lifecycle unconfirmed: HTTP 403'});
  assert.deepEqual(calls,['/analysis/start','/analysis/preflight','/analysis/status','/analysis/stop','/analysis/stop','/analysis/stop']);
});
