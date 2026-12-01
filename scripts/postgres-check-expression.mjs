const ARRAY_ANY_START = /\bANY\s*\(\s*ARRAY\s*\[/iy;

function findNextArrayAny(expression, fromIndex) {
  let inString = false;

  for (let index = fromIndex; index < expression.length; index += 1) {
    if (expression[index] === "'") {
      if (inString && expression[index + 1] === "'") {
        index += 1;
        continue;
      }
      inString = !inString;
      continue;
    }

    if (inString) continue;

    ARRAY_ANY_START.lastIndex = index;
    const match = ARRAY_ANY_START.exec(expression);
    if (match) {
      return {
        index,
        arrayOpen: ARRAY_ANY_START.lastIndex - 1,
      };
    }
  }

  return null;
}

function findArrayEnd(expression, openIndex) {
  let depth = 1;
  let inString = false;

  for (let index = openIndex + 1; index < expression.length; index += 1) {
    const character = expression[index];

    if (character === "'") {
      if (inString && expression[index + 1] === "'") {
        index += 1;
        continue;
      }
      inString = !inString;
      continue;
    }

    if (inString) continue;
    if (character === "[") depth += 1;
    if (character === "]") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }

  return -1;
}

function splitArrayElements(source) {
  const elements = [];
  let start = 0;
  let inString = false;
  let bracketDepth = 0;
  let parenthesisDepth = 0;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];

    if (character === "'") {
      if (inString && source[index + 1] === "'") {
        index += 1;
        continue;
      }
      inString = !inString;
      continue;
    }

    if (inString) continue;
    if (character === "[") bracketDepth += 1;
    if (character === "]") bracketDepth -= 1;
    if (character === "(") parenthesisDepth += 1;
    if (character === ")") parenthesisDepth -= 1;

    if (
      character === ","
      && bracketDepth === 0
      && parenthesisDepth === 0
    ) {
      elements.push(source.slice(start, index).trim());
      start = index + 1;
    }
  }

  if (inString || bracketDepth !== 0 || parenthesisDepth !== 0) {
    return null;
  }

  const last = source.slice(start).trim();
  if (last.length === 0) return null;
  elements.push(last);
  return elements;
}

/**
 * Normalizes one PostgreSQL 18 pg_get_expr cast-placement variation.
 *
 * A text[] cast over an ARRAY of varchar string constants is equivalent to
 * casting each varchar element to text before constructing the array. Only
 * this fully recognized form is rewritten; unknown expressions remain exact.
 */
export function canonicalizePostgresCheckExpression(expression) {
  if (typeof expression !== "string") return expression;

  let output = "";
  let copiedThrough = 0;
  let searchFrom = 0;
  let changed = false;

  while (searchFrom < expression.length) {
    const match = findNextArrayAny(expression, searchFrom);
    if (!match) break;

    const arrayOpen = match.arrayOpen;
    const arrayClose = findArrayEnd(expression, arrayOpen);
    if (arrayClose < 0) break;

    const suffix = /^\s*::\s*text\s*\[\s*\]\s*\)/i.exec(
      expression.slice(arrayClose + 1),
    );
    if (!suffix) {
      searchFrom = arrayClose + 1;
      continue;
    }

    const elements = splitArrayElements(
      expression.slice(arrayOpen + 1, arrayClose),
    );
    if (!elements) {
      searchFrom = arrayClose + 1;
      continue;
    }

    const normalized = elements.map((element) => {
      const item = /^('(?:''|[^'])*')\s*::\s*character\s+varying(?:\s*::\s*text)?$/i
        .exec(element);
      return item ? item[1] + "::character varying::text" : null;
    });

    if (normalized.some((element) => element === null)) {
      searchFrom = arrayClose + 1;
      continue;
    }

    const suffixEnd = arrayClose + 1 + suffix[0].length;
    output += expression.slice(copiedThrough, match.index);
    output += "ANY (ARRAY[" + normalized.join(", ") + "])";
    copiedThrough = suffixEnd;
    searchFrom = suffixEnd;
    changed = true;
  }

  return changed
    ? output + expression.slice(copiedThrough)
    : expression;
}

