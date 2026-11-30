import { describe, expect, it } from "vitest";
import {
  ancestorsOf,
  DEFAULT_GRAPH_METRICS,
  descendantsOf,
  type GraphKey,
  type GraphLayout,
  type GraphStep,
  graphNeighbor,
  layoutGraph,
  planSignature,
  reducedEdges,
} from "./step-graph";

const metrics = DEFAULT_GRAPH_METRICS;

function plan(...rows: [number, number[]][]): GraphStep[] {
  return rows.map(([number, dependsOn]) => ({ number, dependsOn }));
}

function chain(length: number): GraphStep[] {
  return Array.from({ length }, (_, i) => ({ number: i + 1, dependsOn: i === 0 ? [] : [i] }));
}

const diamond = plan([1, []], [2, [1]], [3, [1]], [4, [2, 3]]);

function node(layout: GraphLayout, number: number) {
  const found = layout.nodes.find((candidate) => candidate.number === number);
  if (found === undefined) throw new Error(`no node ${number}`);
  return found;
}

// A small deterministic generator, so the plan of 30 steps is always the same.
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function generatedPlan(size: number): GraphStep[] {
  const random = seeded(7);
  return Array.from({ length: size }, (_, i) => {
    const number = i + 1;
    const wanted = i === 0 ? 0 : 1 + Math.floor(random() * 3);
    const dependsOn = new Set<number>();
    for (let n = 0; n < wanted; n++) {
      // Mostly the recent steps, sometimes a far one, so edges skip layers.
      const reach = random() < 0.3 ? i : Math.min(i, 4);
      dependsOn.add(i - Math.floor(random() * reach));
    }
    return { number, dependsOn: [...dependsOn].sort((a, b) => a - b) };
  });
}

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
    expect(layoutGraph(cycle, 1200, metrics).nodes).toHaveLength(2);
  });
});

describe("layers", () => {
  it("put every step that can start at once in layer 0 and the rest one past the deepest dependency", () => {
    const layout = layoutGraph(
      plan([1, []], [2, []], [3, [1]], [4, [1, 3]], [5, [2]]),
      1200,
      metrics,
    );
    expect(layout.nodes.map((n) => n.layer)).toEqual([0, 0, 1, 2, 1]);
  });
});

describe("layoutGraph", () => {
  it("is empty for a plan with no steps", () => {
    expect(layoutGraph([], 800, metrics)).toEqual({
      width: 800,
      height: 0,
      nodes: [],
      edges: [],
      rows: [],
    });
  });

  it("puts a chain of 5 in one column at the center", () => {
    const layout = layoutGraph(chain(5), 1250, metrics);
    expect(new Set(layout.nodes.map((n) => n.centerX))).toEqual(new Set([625]));
    expect(layout.rows).toEqual([[1], [2], [3], [4], [5]]);
    expect(layout.edges.every((edge) => edge.points.length === 2)).toBe(true);
  });

  it("balances a diamond", () => {
    const layout = layoutGraph(diamond, 1250, metrics);
    const middle = 625;
    expect(node(layout, 1).centerX).toBe(middle);
    expect(node(layout, 4).centerX).toBe(middle);
    expect(node(layout, 2).centerX + node(layout, 3).centerX).toBe(2 * middle);
    expect(node(layout, 2).centerX).toBeLessThan(node(layout, 3).centerX);
  });

  it("orders a layer by the barycenter when it removes crossings", () => {
    const steps = plan([1, []], [2, []], [3, [2]], [4, [1]]);
    const layout = layoutGraph(steps, 1250, metrics);
    expect(layout.rows).toEqual([
      [1, 2],
      [4, 3],
    ]);
  });

  it("keeps the numeric order when the orders cross the same", () => {
    const steps = plan([1, []], [2, []], [3, [1, 2]], [4, [1, 2]]);
    expect(layoutGraph(steps, 1250, metrics).rows).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it("wraps a wide layer into rows of at most the columns that fit, inside the canvas", () => {
    const steps = plan(...Array.from({ length: 6 }, (_, i): [number, number[]] => [i + 1, []]));
    const layout = layoutGraph(steps, 800, metrics);
    expect(layout.rows.length).toBeGreaterThan(1);
    const columns = Math.floor((800 - 80 + 40) / (240 + 40));
    for (const row of layout.rows) expect(row.length).toBeLessThanOrEqual(columns);
    for (const placed of layout.nodes) {
      expect(placed.left).toBeGreaterThanOrEqual(0);
      expect(placed.left + placed.width).toBeLessThanOrEqual(800);
    }
  });

  it("does not depend on anything but the plan and the width", () => {
    const a = layoutGraph(diamond, 1000, metrics);
    expect(
      layoutGraph(
        diamond.map((s) => ({ ...s })),
        1000,
        metrics,
      ),
    ).toEqual(a);
  });

  it("lays out the same whatever the order the steps are listed in", () => {
    const steps = generatedPlan(30);
    expect(layoutGraph([...steps].reverse(), 1250, metrics)).toEqual(
      layoutGraph(steps, 1250, metrics),
    );
  });

  describe.each([760, 1250, 2200])("a plan of 30 steps at %i px", (width) => {
    const steps = generatedPlan(30);
    const layout = layoutGraph(steps, width, metrics);

    it("has whole numbers only", () => {
      const numbers = [
        layout.width,
        layout.height,
        ...layout.nodes.flatMap((n) => [n.left, n.top, n.width, n.height, n.centerX]),
        ...layout.edges.flatMap((e) => e.points.flatMap((p) => [p.x, p.y])),
      ];
      expect(numbers.every(Number.isInteger)).toBe(true);
      for (const edge of layout.edges) {
        expect(edge.path.match(/-?\d+(\.\d+)?/g)?.every((n) => /^-?\d+$/.test(n))).toBe(true);
      }
    });

    it("has no two nodes overlapping", () => {
      for (const a of layout.nodes) {
        for (const b of layout.nodes) {
          if (a.number >= b.number) continue;
          const apart =
            a.left + a.width <= b.left ||
            b.left + b.width <= a.left ||
            a.top + a.height <= b.top ||
            b.top + b.height <= a.top;
          expect(apart).toBe(true);
        }
      }
    });

    it("keeps every edge point on the canvas", () => {
      for (const edge of layout.edges) {
        for (const p of edge.points) {
          expect(p.x).toBeGreaterThanOrEqual(0);
          expect(p.x).toBeLessThanOrEqual(layout.width);
          expect(p.y).toBeGreaterThanOrEqual(0);
          expect(p.y).toBeLessThanOrEqual(layout.height);
        }
      }
    });

    it("never runs a vertical segment through a node the edge does not touch", () => {
      for (const edge of layout.edges) {
        for (let i = 1; i < edge.points.length; i++) {
          const a = edge.points[i - 1];
          const b = edge.points[i];
          if (a === undefined || b === undefined || a.x !== b.x) continue;
          const low = Math.min(a.y, b.y);
          const high = Math.max(a.y, b.y);
          for (const other of layout.nodes) {
            if (other.number === edge.from || other.number === edge.to) continue;
            const inside =
              a.x > other.left &&
              a.x < other.left + other.width &&
              high > other.top &&
              low < other.top + other.height;
            expect(inside).toBe(false);
          }
        }
      }
    });

    it("draws the transitive reduction", () => {
      expect(layout.edges.map(({ from, to }) => ({ from, to }))).toEqual(reducedEdges(steps));
    });
  });
});

describe("graphNeighbor", () => {
  const layout = layoutGraph(diamond, 1250, metrics);
  const move = (from: number, key: GraphKey) => graphNeighbor(layout, diamond, from, key);

  it("goes down to a dependent and up to a dependency", () => {
    expect(move(1, "ArrowDown")).toBe(2);
    expect(move(4, "ArrowUp")).toBe(2);
    expect(move(2, "ArrowDown")).toBe(4);
    expect(move(3, "ArrowUp")).toBe(1);
  });

  it("goes along the row without wrapping", () => {
    expect(move(2, "ArrowRight")).toBe(3);
    expect(move(3, "ArrowLeft")).toBe(2);
    expect(move(2, "ArrowLeft")).toBeNull();
    expect(move(3, "ArrowRight")).toBeNull();
  });

  it("goes to the first and the last step", () => {
    expect(move(3, "Home")).toBe(1);
    expect(move(2, "End")).toBe(4);
  });

  it("goes nowhere at the edges of the graph", () => {
    expect(move(1, "ArrowUp")).toBeNull();
    expect(move(4, "ArrowDown")).toBeNull();
    expect(graphNeighbor(layout, diamond, 9, "Home")).toBeNull();
  });

  it("falls back to the nearest node of the next row when a step has no dependents", () => {
    const steps = plan([1, []], [2, []], [3, [1]]);
    const spread = layoutGraph(steps, 1250, metrics);
    expect(graphNeighbor(spread, steps, 2, "ArrowDown")).toBe(3);
    expect(graphNeighbor(spread, steps, 3, "ArrowUp")).toBe(1);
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
