// The relations of the plan: the declared dependencies of the steps, their transitive reduction, the
// ancestors and the dependents of a step and the signature of the plan. Pure functions of the plan,
// never of the state of the steps.

/** GraphStep is what the layout reads of a step: its number and the steps it waits for. */
export interface GraphStep {
  number: number;
  dependsOn: readonly number[];
}

/** Dependencies are the declared dependencies of each step, by number, that the plan has a step for. */
type Dependencies = ReadonlyMap<number, readonly number[]>;

// dependenciesOf keeps, for each step, the declared dependencies the plan has a step for, ascending
// and without repeats; a step never waits for itself.
function dependenciesOf(steps: readonly GraphStep[]): Dependencies {
  const known = new Set(steps.map((step) => step.number));
  const result = new Map<number, number[]>();
  for (const step of [...steps].sort((a, b) => a.number - b.number)) {
    const declared = step.dependsOn.filter((number) => known.has(number) && number !== step.number);
    result.set(
      step.number,
      [...new Set(declared)].sort((a, b) => a - b),
    );
  }
  return result;
}

// reach is every step reached from a start by following a relation, transitively, never entering a
// loop and never counting the start itself.
function reach(start: number, next: (number: number) => readonly number[]): Set<number> {
  const seen = new Set<number>();
  const pending = [...next(start)];
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined || seen.has(current)) continue;
    seen.add(current);
    pending.push(...next(current));
  }
  seen.delete(start);
  return seen;
}

function ancestorsIn(dependencies: Dependencies, number: number): Set<number> {
  return reach(number, (step) => dependencies.get(step) ?? []);
}

function reduction(dependencies: Dependencies): { from: number; to: number }[] {
  const edges: { from: number; to: number }[] = [];
  for (const [to, declared] of dependencies) {
    const ancestors = declared.map((dependency) => ancestorsIn(dependencies, dependency));
    declared.forEach((from, index) => {
      const implied = ancestors.some((others, other) => other !== index && others.has(from));
      if (!implied) edges.push({ from, to });
    });
  }
  return edges.sort((a, b) => a.to - b.to || a.from - b.from);
}

/**
 * reducedEdges are the edges the graph draws: each declared dependency, less the ones another
 * declared dependency of the same step already implies. Sorted by (to, from).
 */
export function reducedEdges(steps: readonly GraphStep[]): { from: number; to: number }[] {
  return reduction(dependenciesOf(steps));
}

/** ancestorsOf are the steps a step waits for, following the declared dependencies transitively. */
export function ancestorsOf(steps: readonly GraphStep[], number: number): Set<number> {
  return ancestorsIn(dependenciesOf(steps), number);
}

/** descendantsOf are the steps that wait for a step, transitively. */
export function descendantsOf(steps: readonly GraphStep[], number: number): Set<number> {
  const dependencies = dependenciesOf(steps);
  const dependents = new Map<number, number[]>();
  for (const [to, declared] of dependencies) {
    for (const from of declared) dependents.set(from, [...(dependents.get(from) ?? []), to]);
  }
  return reach(number, (step) => dependents.get(step) ?? []);
}

/** planSignature is the memo key of the layout: the plan with no state, like "1:|2:1|3:1,2". */
export function planSignature(steps: readonly GraphStep[]): string {
  const dependencies = dependenciesOf(steps);
  return [...dependencies].map(([number, declared]) => `${number}:${declared.join(",")}`).join("|");
}
