import {
  describe,
  expect,
  it,
} from "vitest";
import {
  isEquivalentConstraintField,
} from "../scripts/postgres-constraint-comparison.mjs";

const checkSource = {
  constraint_type: "c",
  check_expression:
    "outcome::text = ANY (ARRAY['SUCCESS'::character varying, 'FAILURE'::character varying]::text[])",
};
const checkRestored = {
  constraint_type: "c",
  check_expression:
    "outcome::text = ANY (ARRAY['SUCCESS'::character varying::text, 'FAILURE'::character varying::text])",
};

const partitionPrimaryKey = (no_inherit: boolean) => ({
  constraint_type: "p",
  no_inherit,
  is_local: false,
  inheritance_count: 1,
  parent_constraint_schema: "nabuuma",
  parent_constraint_relation: "audit_events",
  parent_constraint_name: "audit_events_pk",
});

describe("PostgreSQL constraint field equivalence", () => {
  it("treats the known PostgreSQL 18 CHECK cast-placement change as equivalent", () => {
    expect(isEquivalentConstraintField("check_expression", checkSource, checkRestored))
      .toBe(true);
    expect(isEquivalentConstraintField("definition", checkSource, checkRestored))
      .toBe(true);
  });

  it("does not equate CHECK expressions with different values", () => {
    const changed = {
      ...checkRestored,
      check_expression:
        "outcome::text = ANY (ARRAY['SUCCESS'::character varying::text, 'REJECTED'::character varying::text])",
    };

    expect(isEquivalentConstraintField("check_expression", checkSource, changed))
      .toBe(false);
  });

  it("ignores no_inherit differences only for matching inherited partition primary keys", () => {
    expect(isEquivalentConstraintField(
      "no_inherit",
      partitionPrimaryKey(false),
      partitionPrimaryKey(true),
    )).toBe(true);
  });

  it("does not ignore no_inherit differences for CHECK constraints", () => {
    const source = {
      ...partitionPrimaryKey(false),
      constraint_type: "c",
    };
    const restored = {
      ...partitionPrimaryKey(true),
      constraint_type: "c",
    };

    expect(isEquivalentConstraintField("no_inherit", source, restored))
      .toBe(false);
  });

  it("does not ignore no_inherit differences for non-partition primary keys", () => {
    const source = {
      constraint_type: "p",
      no_inherit: false,
      is_local: true,
      inheritance_count: 0,
    };
    const restored = {
      ...source,
      no_inherit: true,
    };

    expect(isEquivalentConstraintField("no_inherit", source, restored))
      .toBe(false);
  });

  it("does not ignore no_inherit differences for foreign keys", () => {
    const source = {
      ...partitionPrimaryKey(false),
      constraint_type: "f",
    };
    const restored = {
      ...partitionPrimaryKey(true),
      constraint_type: "f",
    };

    expect(isEquivalentConstraintField("no_inherit", source, restored))
      .toBe(false);
  });

  it("does not ignore no_inherit differences when partition parents differ", () => {
    const source = partitionPrimaryKey(false);
    const restored = {
      ...partitionPrimaryKey(true),
      parent_constraint_name: "different_pk",
    };

    expect(isEquivalentConstraintField("no_inherit", source, restored))
      .toBe(false);
  });
});
