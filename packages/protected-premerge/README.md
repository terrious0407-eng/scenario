# Owner-run protected premerge verification

This is an alternative **local transport on the authorized private Linux host**, not a new remote shell or an authorization bypass. It reuses the existing public Protected source workflow and exact owner-issued commit receipt format. The public runner receives only an opaque ticket and status. Candidate source stays private and enters the existing network-disabled Docker test container. The outer CI driver must be byte-identical to the reviewed base-main driver.

Operator prerequisites: trusted host and exclusive existing startup lock; Node 22, authenticated owner GitHub CLI, Docker, private repo read access and status write access, public workflow dispatch permission, sufficient included Codespace quota. Do not place a PAT in command arguments or public logs. The operator supplies exact reviewed repo IDs, owner ID, PR head and public commit. The script never merges, starts a host, deploys, invokes a model or changes a budget. No actual host installation is performed here. The shell lock is an operator responsibility; the marker is not itself lock proof. Never set it without acquiring the existing exclusive lock.

Example (replace all placeholders with reviewed values; run from a pinned Scenario checkout):
```sh
flock -n "$EXISTING_STARTUP_LOCK" env SCENARIO_PRIVATE_VERIFY_LOCK=1 node packages/protected-premerge/bin/verify.mjs OWNER/PRIVATE OWNER/PUBLIC PR EXPECTED_HEAD EXPECTED_PUBLIC OWNER_ID PRIVATE_REPO_ID PUBLIC_REPO_ID
```

The runner checks identity, exact PR merge parents and tree, owner dispatch metadata, exact receipt context and current source before issuing success. An ambiguous dispatch is not retried. The actual private release and installation must still pass their separate existing gates. Public CI mocks all GitHub operations, and is not a private source verification receipt. Test using Node 22: `node --test packages/protected-premerge/test/*.test.mjs`.

## Remote maintenance transport
The shared host-maintenance controller supports an allowlisted `premerge` command with exact approved PR head, base, tested merge, tree, current public commit and existing host pins. The host agent must supply a fixed `premerge` adapter, run under its existing exclusive lock, and return only the bounded receipt. Controller callbacks fail closed by default; independently confirm the actual public run and private commit statuses before accepting a successful receipt. The CLI accepts an optional complete triple `EXPECTED_BASE EXPECTED_TESTED EXPECTED_TREE` after its existing arguments; remote adapters must supply all three. No arbitrary command argument, deployment, merge, credential export or model call is introduced. Host and cloud adapter integration, protected private CI and a genuine remote execution/Shutdown remain required.
