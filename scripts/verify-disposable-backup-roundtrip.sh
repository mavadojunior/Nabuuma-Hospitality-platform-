#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

: "${SOURCE_DATABASE_URL:?SOURCE_DATABASE_URL is required}"
: "${NABUUMA_BACKUP_RESTORE_DRILL:?Explicit drill acknowledgement is required}"

[[ "$NABUUMA_BACKUP_RESTORE_DRILL" == "YES" ]] || {
  echo "BACKUP_RESTORE_DRILL=BLOCKED reason=explicit_acknowledgement_missing" >&2
  exit 2
}

for command_name in pg_dump pg_restore psql sha256sum node; do
  command -v "$command_name" >/dev/null || {
    echo "BACKUP_RESTORE_DRILL=BLOCKED reason=missing_command command=$command_name" >&2
    exit 2
  }
done

source_identity="$(node --input-type=module -e '
const url = new URL(process.env.SOURCE_DATABASE_URL);
if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("PostgreSQL URL required");
if (!["127.0.0.1", "localhost", "::1"].includes(url.hostname)) throw new Error("Only loopback PostgreSQL is allowed");
if (url.port !== "55434") throw new Error("Only the isolated CI PostgreSQL port 55434 is allowed");
const database = decodeURIComponent(url.pathname.slice(1));
if (database !== "nabuuma_rls_test") throw new Error("Source database must be nabuuma_rls_test");
process.stdout.write(database);
')"

restore_name="nabuuma_restore_drill_${GITHUB_RUN_ID:-local}_$$_${RANDOM}"
[[ "$restore_name" =~ ^nabuuma_restore_drill_[a-zA-Z0-9_]+$ ]] || {
  echo "BACKUP_RESTORE_DRILL=FAILED reason=invalid_generated_target_name" >&2
  exit 2
}

restore_url="$(SOURCE_DATABASE_URL="$SOURCE_DATABASE_URL" RESTORE_DATABASE_NAME="$restore_name" node --input-type=module -e '
const url = new URL(process.env.SOURCE_DATABASE_URL);
url.pathname = "/" + process.env.RESTORE_DATABASE_NAME;
process.stdout.write(url.toString());
')"

work_dir="$(mktemp -d)"
target_created=0
cleanup() {
  status=$?
  if [[ "$target_created" == "1" ]]; then
    if ! psql "$SOURCE_DATABASE_URL" -X -v ON_ERROR_STOP=1 --set=target="$restore_name" >/dev/null <<'SQL'
SELECT format('DROP DATABASE IF EXISTS %I', :'target') \gexec
SQL
    then
      echo "BACKUP_RESTORE_DRILL=FAILED reason=disposable_target_cleanup_failed target=$restore_name" >&2
      status=1
    fi
  fi
  rm -rf "$work_dir"
  exit "$status"
}
trap cleanup EXIT

if psql "$SOURCE_DATABASE_URL" -X -v ON_ERROR_STOP=1 -Atc \
  "SELECT 1 FROM pg_database WHERE datname = '$restore_name'" | grep -q 1; then
  echo "BACKUP_RESTORE_DRILL=FAILED reason=generated_target_already_exists" >&2
  exit 3
fi

archive="$work_dir/nabuuma-restore-drill.dump"
source_manifest="$work_dir/source-manifest.json"
restored_manifest="$work_dir/restored-manifest.json"

echo "Creating custom-format backup from isolated CI database: $source_identity"
pg_dump --format=custom --file="$archive" "$SOURCE_DATABASE_URL"
pg_restore --list "$archive" >/dev/null
sha256sum "$archive" > "$archive.sha256"
sha256sum --check "$archive.sha256"

MANIFEST_FILE="$source_manifest" DATABASE_URL="$SOURCE_DATABASE_URL" \
  node scripts/database-state-manifest.mjs >/dev/null

psql "$SOURCE_DATABASE_URL" -X -v ON_ERROR_STOP=1 --set=target="$restore_name" <<'SQL'
SELECT format('CREATE DATABASE %I', :'target') \gexec
SQL
target_created=1

echo "Restoring into newly created disposable database: $restore_name"
pg_restore --exit-on-error --dbname="$restore_url" "$archive"

MANIFEST_FILE="$restored_manifest" DATABASE_URL="$restore_url" \
  node scripts/database-state-manifest.mjs >/dev/null

node --input-type=module - "$source_manifest" "$restored_manifest" <<'NODE'
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import {
  canonicalizePostgresCheckExpression,
} from './scripts/postgres-check-expression.mjs';

assert.equal(isDeepStrictEqual([2, 3], [2, 3]), true);
assert.equal(isDeepStrictEqual([2, 3], [3, 2]), false);

const source = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const restored = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));

delete source.created_at;
delete source.database;
delete restored.created_at;
delete restored.database;

const differences = [];

function compare(left, right, path = '$') {
  if (Object.is(left, right)) return;

  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) differences.push(path + '.length');
    const length = Math.min(left.length, right.length);
    for (let index = 0; index < length; index += 1) {
      compare(left[index], right[index], path + '[' + index + ']');
    }
    return;
  }

  if (left && right && typeof left === 'object' && typeof right === 'object') {
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    for (const key of [...keys].sort()) {
      compare(left[key], right[key], path + '.' + key);
    }
    return;
  }

  differences.push(path);
}

// Match inherited partition constraints through their parent constraint,
// not through PostgreSQL-generated child names.
function constraintKey(value) {
  const child = value.schema_name + '.' + value.relation_name;
  if (value.parent_constraint_name) {
    const parent = [
      value.parent_constraint_schema,
      value.parent_constraint_relation,
      value.parent_constraint_name,
    ].join('.');
    return child + ' <- ' + parent;
  }
  return child + ' :: ' + value.constraint_name;
}

const sourceConstraints = new Map(source.constraints.map(value => [constraintKey(value), value]));
const restoredConstraints = new Map(restored.constraints.map(value => [constraintKey(value), value]));
const constraintDifferences = [];

for (const key of [...new Set([...sourceConstraints.keys(), ...restoredConstraints.keys()])].sort()) {
  const left = sourceConstraints.get(key);
  const right = restoredConstraints.get(key);

  if (!left || !right) {
    constraintDifferences.push({ key, source: left ?? null, restored: right ?? null });
    continue;
  }

  const fields = [];
  const fieldNames = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
  for (const field of fieldNames) {
    // Child names are implementation-generated for inherited partition constraints.
    if (field === 'constraint_name' && left.parent_constraint_name && right.parent_constraint_name) continue;
    // Compare CHECK expressions through PostgreSQL's expression deparser. Keep
    // the raw definition in the manifest for diagnostics, but don't fail solely
    // on pg_get_constraintdef formatting when the deparsed expressions agree.
    if (
      field === 'definition' &&
      left.constraint_type === 'c' &&
      right.constraint_type === 'c' &&
      typeof left.check_expression === 'string' &&
      typeof right.check_expression === 'string' &&
      canonicalizePostgresCheckExpression(left.check_expression) ===
        canonicalizePostgresCheckExpression(right.check_expression)
    ) continue;
    if (!isDeepStrictEqual(left[field], right[field])) fields.push(field);
  }
  if (fields.length) {
    constraintDifferences.push({ key, fields, source: left, restored: right });
  }
}

delete source.constraints;
delete restored.constraints;
compare(source, restored);

if (constraintDifferences.length > 0) {
  differences.push('constraints.identity_or_definition');
  console.error('CONSTRAINT_IDENTITY_DIFF_COUNT=' + constraintDifferences.length);
  for (const difference of constraintDifferences.slice(0, 5)) {
    console.error('CONSTRAINT_DIFF=' + JSON.stringify(difference));
  }
}

if (differences.length > 0) {
  for (const path of differences.slice(0, 40)) console.error('MANIFEST_DIFF=' + path);
  console.error('BACKUP_RESTORE_DRILL=FAILED reason=restored_database_manifest_mismatch differences=' + differences.length);
  process.exit(1);
}
console.log('BACKUP_RESTORE_DRILL=VERIFIED manifest=identical schema=data-digests=ACLs=RLS=policies=triggers=functions=roles=memberships');
NODE

echo "BACKUP_RESTORE_DRILL=VERIFIED source=nabuuma_rls_test target=$restore_name archive_validation=PASS checksum=PASS restore=PASS manifest_comparison=PASS"

