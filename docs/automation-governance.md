# Automation Governance

## Purpose

Nabuuma's GitHub Actions automation must be repeatable, bounded, and auditable. Workflow policy is checked on pull requests targeting `main`, pushes to `main`, and manual dispatch.

## Enforced policy

The `automation-policy.yml` workflow runs `scripts/verify-workflow-policy.mjs` without installing project dependencies. The verifier checks every YAML workflow under `.github/workflows` for:

- An explicit workflow-level `permissions` declaration.
- No workflow-level write permissions. A narrowly scoped job may request write access when its operation requires it.
- A positive `timeout-minutes` limit on every job.
- Third-party and first-party actions pinned to a full 40-character commit SHA.
- No `pull_request_target` trigger without a separate security review.

The policy is intentionally conservative. Exceptions require a documented security review and a corresponding change to this policy verifier.

## Existing release controls

The policy verifier supplements, rather than replaces:

- `release-gate.yml`: typecheck, production build, unit/security tests, disposable PostgreSQL integration, RLS role checks, migration sequencing, zero-skip release tests, and non-publishing container build.
- `supply-chain-security.yml`: dependency review and filesystem vulnerability scanning.
- `publish-release.yml`: SemVer validation, protected-main ancestry, exact-commit release-gate evidence, secret scanning, image publication and attestations.
- `verify-release.yml`: release tag/SHA, image manifest and provenance verification.
- `certify-container.yml`: manually dispatched, non-publishing container runtime and multi-platform certification.

## Safety boundaries

- Pull-request and quality workflows receive read-only repository permissions by default.
- Write permissions are confined to the release jobs that need them.
- CI database services are disposable test infrastructure; production credentials and production databases are not used.
- Container certification does not publish images.
- Release publication is tag-triggered and requires the exact commit to belong to `main` and have a successful main release-gate run.
- No workflow in this repository is authorised by this document to deploy application services or mutate production databases.

## Result semantics

The policy verifier emits `AUTOMATION_POLICY=VERIFIED` only when every discovered workflow satisfies its checks. Any violation emits `AUTOMATION_POLICY=FAILED` and exits non-zero. A successful static policy check does not prove that a workflow has run successfully; GitHub Actions run results remain the execution evidence.

## Disposable backup/restore drill

The release gate also runs `scripts/verify-disposable-backup-roundtrip.sh` against its isolated PostgreSQL 18 service. The script:

- Accepts only loopback PostgreSQL on port `55434` and source database `nabuuma_rls_test`.
- Requires the explicit `NABUUMA_BACKUP_RESTORE_DRILL=YES` acknowledgement.
- Creates a custom-format logical backup, validates the archive and SHA-256 checksum, and captures a source database-state manifest.
- Restores into a newly generated database whose name begins `nabuuma_restore_drill_`.
- Compares restored schema, data digests, ownership, RLS flags, policies, triggers, functions, ACLs, role contracts and role memberships against the source manifest.
- Drops only the generated disposable restore database on exit. It does not drop, truncate or modify the source database.

This drill proves restore fidelity within the same ephemeral CI PostgreSQL instance. It does not prove independent off-device backup retention, disaster recovery across hosts/regions, recovery-time objectives, or production restore readiness. Those remain separate operational exercises.
