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
