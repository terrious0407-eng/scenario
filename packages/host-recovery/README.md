# Host recovery engine

A bounded maintenance controller and private-host audit/update primitives. Uses synthetic repositories, mock endpoint and disposable Git fixture tests only. No real remote host, provider, credential, or private data is used by CI.

The private installer supplies trusted repository origins, hook paths, a preflight verifier, an HTTPS endpoint and host identity. Claims never define commands, URLs, credentials, hook paths or repository origins. A real startup lock and protected source approval are required by the deployment adapter. The host update journal and hook readback preserve old data and hold unknown states. The controller uses caller-supplied authenticated storage and lookup/start/verification adapters; it does not replace project authorization.

Test with Node 22: `node --test packages/host-recovery/test/*.test.mjs`. Pin the reviewed commit and exact files in consumers. Do not publish actual receipts, runtime tokens or project configuration.


## Immediate operator operations
`src/immediate.mjs` exports the reusable, scheduler-independent orchestration for maintenance (audit, protected premerge, update, stage), recovery preparation and recovery dispatch. Use `immediateInstanceId(scope)` as the unique durable invocation ID and `runImmediateOperation(scope, step, createImmediateOperations(adapters))` in an authenticated Workflow entrypoint. The scope is exactly `{schema:'scenario.immediate-operation.v1',operation,ticket}`; it contains no commands, credentials, tenant IDs or URLs. The consumer supplies its existing approval reader, validators, authenticated maintenance transport, private closed-receipt writer and existing atomic guarded preparation/dispatch adapters. The latter must enforce their own idempotency and recheck approval; this package is not an authorization service. The workflow invokes immediately, makes no automatic mutation retry, and reads until verified shutdown or a bounded unconfirmed result. Full receipts remain private. Existing host locks, source verification and usage gates remain authoritative. Deploy and test the thin consumer binding separately; merging this library does not activate a production Workflow.
