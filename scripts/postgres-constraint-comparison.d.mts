type ConstraintManifestRow = {
  constraint_type?: string;
  check_expression?: unknown;
  no_inherit?: unknown;
  parent_constraint_schema?: string | null;
  parent_constraint_relation?: string | null;
  parent_constraint_name?: string | null;
  is_local?: boolean;
  inheritance_count?: number;
};

export function isEquivalentConstraintField(
  field: string,
  left: ConstraintManifestRow,
  right: ConstraintManifestRow,
): boolean;
