# Bounded evidence discovery

Credential-free, dependency-free common engine for writing and review systems. Project-specific source retrieval, permissions, provenance verification and persistence remain in private adapters.

- `walkLinkedEvidence`: deterministic bounded traversal of adapter-verified relationship locators; failed reads do not expose links; traversal does not infer authority.
- `createEvidenceSession`: one instance per provider, assignment, attempt and analysis phase. Search returns candidates only; read is restricted to seeded or discovered locators. A trusted adapter must live-verify the receipt (identity, revision, hash, excerpt, scope and authority). The engine does not itself authenticate a source or persist a receipt.
- Store supplemental receipts separately from the sealed original manifest. Do not allow supplemental citations in final results until the private result validator has independently verified those receipts. Independent sessions must not see peer output before cross-review.
- No model invocation, credentials, project data, network, CI trigger or deployment is included here.

Run locally: `node --test packages/evidence-engine/test/index.test.mjs`.

A missing hit or exhausted budget is not proof of source absence. Treat access failure, search incomplete and genuinely absent material separately.
