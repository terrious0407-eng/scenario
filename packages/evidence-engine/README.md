# Evidence discovery until sufficient

Credential-free common engine. No independent limits on number of searches, reads, graph depth, candidates or evidence receipts. The private adapter supplies a relevance/authority-aware sufficiency predicate, and retains existing authorization, platform, rate and cost protections. A protection pause is not an evidence-gap verdict.

- `walkLinkedEvidence`: continue until the supplied sufficiency predicate succeeds, the reachable graph is exhausted, or external protection pauses the work. Cycles and duplicate reads are suppressed. Failed or incomplete reads are reported as incomplete, not proof of absence. Pause returns a private checkpoint to the caller, which must bind it to the source version and revalidate before resumption.
- `createEvidenceSession`: one instance per assignment, attempt, provider and phase. Search returns candidate locators, not evidence; the private adapter must verify identity, authority, version, hash, excerpt and scope. No count limits. Existing locator and payload validation remains.
- Do not mutate the sealed original manifest. Supplemental receipts must be independently verified and stored privately before permitting citations. Independent phases cannot see peer output.
- Adapter search pagination, persistent session resumption, actual model integrations, credentials and deployment remain private responsibilities. No model calls are made by this package.

Test: `node --test packages/evidence-engine/test/index.test.mjs`.

## Cost-aware source adapters

Before designing any database query, the private adapter must inspect historical per-template read/return volumes, execution frequency, cumulative cost and rejected query plans. Exclude historically excessive or unverified-cost approaches before issuing queries. Prefer exact indexed lookups, keyset batches, change events and cached verified receipts; a small LIMIT is not a scan bound. Require a verified execution plan and project-specific resource admission before running novel queries. Keep evidence sufficiency separate from operational protection: a paused search is not evidence absence. Do not weaken source permissions, provider or billing gates, or evade protections by splitting an excessive operation into many queries. Project-specific thresholds and historical figures belong exclusively in the private adapter.
