# Approved L2 batch

On main, the repository owner selects **L2 private executor → batch** and leaves the ticket blank. Do not enter private data. Each eligible task needs an existing one-use approval bound to this revision and a provisioned private executor. The batch does not issue approvals.

One job processes up to ten eligible analyses serially. It verifies shutdown before selecting the next task. An empty manual batch fails with NO_ELIGIBLE_APPROVAL. The selection window is 105 minutes. A grant with ten minutes or less remaining cannot start a batch item. An ambiguous start, invalid result or failed shutdown stops the batch. Reconcile the private ledger before requesting a new approval. Do not rerun a failed job.
