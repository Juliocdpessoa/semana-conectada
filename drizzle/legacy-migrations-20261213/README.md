# Preserved historical SQL — not an execution queue

On 2026-12-13, read-only reconciliation found exactly seven Drizzle ledger records (0000–0006). Their timestamps and SHA-256 hashes match the original Git SQL bytes. Files formerly numbered 0007–0043 were not in that ledger. Replaying them could replace newer production functions with older definitions or repeat historical data operations.

These 37 files are archived **byte-for-byte in canonical Git form**, with the original journal and a SHA-256 manifest. They are NOT marked as applied, and the production ledger is NOT modified by this baseline operation. Their old version labels are retained as historical identifiers, not claims of deployment.

`production-baseline.json` records the actual database's seven ledger entries, function-definition fingerprints and column metadata from read-only queries. It contains no task rows, credentials or user identities. The existing production database is the baseline for subsequent incremental migrations. This archive is not automatically executed by Drizzle or Lovable.

The active queue keeps the exact seven confirmed entries and adds only `0007_leader_nonexecution_observation` (formerly the never-applied 0044). No already-applied migration was renamed or modified. No database records were written during the reconciliation.

For a NEW database, do not treat the active incremental queue as a complete production bootstrap. Use a separately reviewed complete schema/data restore. Do not return these historical files to the active queue or fabricate ledger entries.

Future changes: create a normal new registered migration after the active journal's last entry. Do not rerun this archive. Compare the current database with the baseline before investigating any missing feature.
