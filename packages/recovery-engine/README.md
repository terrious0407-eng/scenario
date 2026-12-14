# Recovery engine

Pure slot classification and same-request renewal planning; private host journal and registration primitives. These modules do not dispatch models, start hosts, change grants on their own, authenticate external evidence, or authorize paid fallback. The caller must provide independently authenticated observations, exact approval and an exclusive lease. `prepareStageRenewal(input, {repositoryId, ownerId})` requires the trusted identity from private deployment configuration, never from the workflow or model response. The existing v1 wire schema labels are retained for compatibility; they are protocol names, not tenant IDs.

The journal requires a private 0700 directory, 0600 regular files and a caller-proven lock. The registration helper needs an authenticated verifier, a real exclusive lease, storage adapters and the existing readiness gate. Ready is published last. Neither helper returns permission to dispatch. Never expose the prepared key or journal to models or public logs.

Run `node --test packages/recovery-engine/test/*.test.mjs packages/evidence-engine/test/*.test.mjs` using Node 22. Synthetic fixtures only. Consumers must pin reviewed commits and content hashes; project-specific authority, storage, source readers, host configuration, and production rollout remain private. No operational integration is implied by passing these tests.


## Verified stage handoff
`stage.mjs` connects authority, local journal and central registration while retaining the original credentials and returning only hashed descriptors. The stage command binds the exact evidence snapshot, host, ticket, original request and current runtime. The installed transport must provide real authenticated evidence and local checks; `registerClosedStage` requires a separately authenticated immutable result and actual shutdown. Neither function starts a provider. Private transport integration, current source approval and actual production gate verification are mandatory before use.
