import { describe, expect, it } from "vitest";
import {
  ancestorsOf,
  descendantsOf,
  type GraphStep,
  longestChain,
  planSignature,
  reducedEdges,
} from "./step-graph";

function plan(...rows: [number, number[]][]): GraphStep[] {
  return rows.map(([number, dependsOn]) => ({ number, dependsOn }));
}

function chain(length: number): GraphStep[] {
  return Array.from({ length }, (_, i) => ({ number: i + 1, dependsOn: i === 0 ? [] : [i] }));
}

const diamond = plan([1, []], [2, [1]], [3, [1]], [4, [2, 3]]);

describe("reducedEdges", () => {
  it("drops the dependency another dependency already implies", () => {
    const steps = plan([1, []], [2, []], [3, [1]], [4, [1, 3]]);
    expect(reducedEdges(steps)).toEqual([
      { from: 1, to: 3 },
      { from: 3, to: 4 },
    ]);
  });

  it("keeps the edges that are not redundant", () => {
    expect(reducedEdges(diamond)).toEqual([
      { from: 1, to: 2 },
      { from: 1, to: 3 },
      { from: 2, to: 4 },
      { from: 3, to: 4 },
    ]);
  });

  it("ignores a dependency the plan has no step for", () => {
    expect(reducedEdges(plan([1, [9]], [2, [1]]))).toEqual([{ from: 1, to: 2 }]);
  });
});

describe("relations", () => {
  it("follow the declared dependencies, transitively", () => {
    expect([...ancestorsOf(diamond, 4)].sort()).toEqual([1, 2, 3]);
    expect([...descendantsOf(diamond, 1)].sort()).toEqual([2, 3, 4]);
    expect([...descendantsOf(diamond, 2)]).toEqual([4]);
    expect(ancestorsOf(diamond, 1).size).toBe(0);
  });

  it("never loop on a cycle", () => {
    const cycle = plan([1, [2]], [2, [1]]);
    expect([...ancestorsOf(cycle, 1)]).toEqual([2]);
    expect([...descendantsOf(cycle, 1)]).toEqual([2]);
  });
});

describe("planSignature", () => {
  it("names the plan and nothing else", () => {
    expect(planSignature(plan([1, []], [2, [1]], [3, [2, 1]]))).toBe("1:|2:1|3:1,2");
  });

  it("is the same for the same plan whatever the state", () => {
    const a = chain(3).map((s) => ({ ...s }));
    expect(planSignature(a)).toBe(planSignature(chain(3)));
  });
});

describe("longestChain", () => {
  it("is the whole of a chain", () => {
    expect(longestChain(chain(4))).toEqual([1, 2, 3, 4]);
  });

  it("takes the lowest number between chains of the same length", () => {
    expect(longestChain(diamond)).toEqual([1, 2, 4]);
  });

  it("is the step of a plan of one step", () => {
    expect(longestChain(plan([1, []]))).toEqual([1]);
  });

  it("is the lowest step when no step depends on another", () => {
    expect(longestChain(plan([2, []], [1, []], [3, []]))).toEqual([1]);
  });

  it("is empty for an empty plan", () => {
    expect(longestChain([])).toEqual([]);
  });

  it("follows the deepest dependency back from the end", () => {
    const steps = plan([1, []], [2, []], [3, [1]], [4, [1]], [5, [2, 4]], [6, [5]], [7, [3]]);
    expect(longestChain(steps)).toEqual([1, 4, 5, 6]);
  });
});
