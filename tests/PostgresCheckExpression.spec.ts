import {
  describe,
  expect,
  it,
} from "vitest";
import { readFile } from "node:fs/promises";
import {
  canonicalizePostgresCheckExpression,
} from "../scripts/postgres-check-expression.mjs";

describe("PostgreSQL CHECK expression canonicalization", () => {
  it("normalizes the PostgreSQL 18 varchar-array cast placement seen after restore", () => {
    const source =
      "outcome::text = ANY (ARRAY['SUCCESS'::character varying, 'FAILURE'::character varying]::text[])";
    const restored =
      "outcome::text = ANY (ARRAY['SUCCESS'::character varying::text, 'FAILURE'::character varying::text])";

    expect(canonicalizePostgresCheckExpression(source))
      .toBe(canonicalizePostgresCheckExpression(restored));
  });

  it("preserves semantic differences in literal values", () => {
    const source =
      "outcome::text = ANY (ARRAY['SUCCESS'::character varying, 'FAILURE'::character varying]::text[])";
    const changed =
      "outcome::text = ANY (ARRAY['SUCCESS'::character varying::text, 'REJECTED'::character varying::text])";

    expect(canonicalizePostgresCheckExpression(source))
      .not.toBe(canonicalizePostgresCheckExpression(changed));
  });

  it("does not rewrite arrays containing non-varchar expressions", () => {
    const expression =
      "status = ANY (ARRAY[1, 2]::integer[])";

    expect(canonicalizePostgresCheckExpression(expression))
      .toBe(expression);
  });

  it("does not rewrite partially recognized varchar arrays", () => {
    const expression =
      "status = ANY (ARRAY['READY'::character varying, lower('READY')]::text[])";

    expect(canonicalizePostgresCheckExpression(expression))
      .toBe(expression);
  });

  it("handles escaped quotes and commas inside string constants", () => {
    const source =
      "status = ANY (ARRAY['O''Brien, READY'::character varying]::text[])";
    const restored =
      "status = ANY (ARRAY['O''Brien, READY'::character varying::text])";

    expect(canonicalizePostgresCheckExpression(source))
      .toBe(canonicalizePostgresCheckExpression(restored));
  });

  it("does not interpret array syntax embedded inside a SQL string literal", () => {
    const expression =
      "note = 'ANY (ARRAY[''READY''::character varying]::text[])' AND status = ANY (ARRAY['READY'::character varying]::text[])";
    const expected =
      "note = 'ANY (ARRAY[''READY''::character varying]::text[])' AND status = ANY (ARRAY['READY'::character varying::text])";

    expect(canonicalizePostgresCheckExpression(expression))
      .toBe(expected);
  });

  it("uses the canonicalizer in the disposable backup/restore comparison", async () => {
    const script = await readFile(
      new URL("../scripts/verify-disposable-backup-roundtrip.sh", import.meta.url),
      "utf8",
    );

    expect(script).toContain("canonicalizePostgresCheckExpression(left.check_expression)");
    expect(script).toContain("canonicalizePostgresCheckExpression(right.check_expression)");
  });
});

[executed on device: localhost (a0278923-4794-40a0-a17e-a07689ba4e5a)]
