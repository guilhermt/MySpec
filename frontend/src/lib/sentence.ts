/** andList joins some items the way a sentence does: "a", "a and b", "a, b and c". */
export function andList(items: readonly string[]): string {
  const rest = [...items];
  const last = rest.pop();
  if (last === undefined) {
    return "";
  }
  return rest.length === 0 ? last : `${rest.join(", ")} and ${last}`;
}
