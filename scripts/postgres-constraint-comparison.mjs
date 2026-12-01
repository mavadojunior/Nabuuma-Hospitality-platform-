import {
  canonicalizePostgresCheckExpression,
} from "./postgres-check-expression.mjs";

function hasPartitionParent(constraint) {
  return (
    typeof constraint.parent_constraint_schema === "string"
    && typeof constraint.parent_constraint_relation === "string"
    && typeof constraint.parent_constraint_name === "string"
    && constraint.is_local === false
    && Number.isInteger(constraint.inheritance_count)
    && constraint.inheritance_count > 0
  );
}

/**
 * Returns true only for catalog fields whose raw representation can differ
 * without changing the represented PostgreSQL constraint.
 */
export function isEquivalentConstraintField(field, left, right) {
  if (
    (field === "definition" || field === "check_expression")
    && left.constraint_type === "c"
    && right.constraint_type === "c"
    && typeof left.check_expression === "string"
    && typeof right.check_expression === "string"
  ) {
    return (
      canonicalizePostgresCheckExpression(left.check_expression)
      === canonicalizePostgresCheckExpression(right.check_expression)
    );
  }

  // For partition-child primary keys, compare the parent link and inheritance
  // metadata instead; the no-inherit flag is not part of primary-key enforcement.
  if (
    field === "no_inherit"
    && left.constraint_type === "p"
    && right.constraint_type === "p"
    && left.no_inherit !== right.no_inherit
    && hasPartitionParent(left)
    && hasPartitionParent(right)
  ) {
    return (
      left.parent_constraint_schema === right.parent_constraint_schema
      && left.parent_constraint_relation === right.parent_constraint_relation
      && left.parent_constraint_name === right.parent_constraint_name
    );
  }

  return false;
}
