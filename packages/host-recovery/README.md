# Host recovery engine

A bounded maintenance controller and private-host audit/update primitives. Uses synthetic repositories, mock endpoint and disposable Git fixture tests only. No real remote host, provider, credential, or private data is used by CI.

The private installer supplies trusted repository origins, hook paths, a preflight verifier, an HTTPS endpoint and host identity. Claims never define commands, URLs, credentials, hook paths or repository origins. A real startup lock and protected source approval are required by the deployment adapter. The host update journal and hook readback preserve old data and hold unknown states. The controller uses caller-supplied authenticated storage and lookup/start/verification adapters; it does not replace project authorization.

Test with Node 22: `node --test packages/host-recovery/test/*.test.mjs`. Pin the reviewed commit and exact files in consumers. Do not publish actual receipts, runtime tokens or project configuration.
