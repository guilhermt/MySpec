import { describe, expect, it } from "vitest";
import {
  DEFAULT_FLOW_METRICS,
  END,
  type FlowKey,
  type FlowLayout,
  flowNeighbor,
  layoutFlow,
  START,
} from "./step-flow";
import type { GraphStep } from "./step-graph";

const metrics = DEFAULT_FLOW_METRICS;

function plan(...rows: [number, number[]][]): GraphStep[] {
  return rows.map(([number, dependsOn]) => ({ number, dependsOn }));
}

function chain(length: number): GraphStep[] {
  return Array.from({ length }, (_, i) => ({ number: i + 1, dependsOn: i === 0 ? [] : [i] }));
}

const diamond = plan([1, []], [2, [1]], [3, [1]], [4, [2, 3]]);

function node(layout: FlowLayout, number: number) {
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
    const wanted = i === 0 ? 0 : 1 + Math.floor(random() * 3);
    const dependsOn = new Set<number>();
    for (let n = 0; n < wanted; n++) {
      // Mostly the recent steps, sometimes a far one, so edges skip columns.
      const reach = random() < 0.3 ? i : Math.min(i, 4);
      dependsOn.add(i - Math.floor(random() * reach));
    }
    return { number: i + 1, dependsOn: [...dependsOn].sort((a, b) => a - b) };
  });
}

describe("layoutFlow", () => {
  it("puts a column on each layer of the longest path between the plan and the pull request", () => {
    const layout = layoutFlow(plan([1, []], [2, []], [3, [1]], [4, [1, 3]]), 1200, metrics);
    expect(node(layout, START).column).toBe(0);
    expect([1, 2].map((n) => node(layout, n).column)).toEqual([1, 1]);
    expect(node(layout, 3).column).toBe(2);
    expect(node(layout, 4).column).toBe(3);
    expect(node(layout, END).column).toBe(4);
    expect(layout.columns.map((column) => [...column].sort())).toEqual([[1, 2], [3], [4]]);
  });

  it("is only the terminals for a plan with no steps", () => {
    const layout = layoutFlow([], 1200, metrics);
    expect(layout.nodes.map((n) => n.number)).toEqual([START, END]);
    expect(layout.columns).toEqual([]);
  });

  it("draws a chain as a straight line", () => {
    const layout = layoutFlow(chain(5), 1200, metrics);
    const centers = layout.nodes.map((n) => n.top + Math.round(n.height / 2));
    expect(new Set(centers).size).toBe(1);
  });

  it("balances a diamond around the step before it", () => {
    const layout = layoutFlow(diamond, 1200, metrics);
    const middle = (n: number) => node(layout, n).top + node(layout, n).height / 2;
    expect(middle(1)).toBeCloseTo((middle(2) + middle(3)) / 2, 0);
    expect(middle(4)).toBeCloseTo(middle(1), 0);
  });

  it("holds a lane for an edge that skips columns, never crossing a node", () => {
    // 4 -> 5 stays in its column, 1 -> 5 skips the columns of 2 and 3; the plan to 4 skips none.
    const long = plan([1, []], [2, [1]], [3, [2]], [4, []], [5, [3, 1]]);
    for (const candidate of [long, generatedPlan(30)]) {
      const layout = layoutFlow(candidate, 1200, metrics);
      for (const edge of layout.edges) {
        const nums = [...edge.path.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
        const points = Array.from({ length: nums.length / 2 }, (_, i) => ({
          x: nums[2 * i] as number,
          y: nums[2 * i + 1] as number,
        }));
        // Every point where the path touches a column of nodes lies outside every other node.
        for (const point of points) {
          for (const other of layout.nodes) {
            if (other.number === edge.from || other.number === edge.to) continue;
            const inside =
              point.x >= other.left &&
              point.x <= other.left + other.width &&
              point.y > other.top &&
              point.y < other.top + other.height;
            expect(inside).toBe(false);
          }
        }
      }
    }
  });

  it("fills the width between the narrowest and the widest node", () => {
    const wide = layoutFlow(chain(2), 3000, metrics);
    expect(node(wide, 1).width).toBe(metrics.nodeMax);
    const fit = layoutFlow(chain(3), 1000, metrics);
    expect(node(fit, 1).width).toBeGreaterThanOrEqual(metrics.nodeMin);
    expect(node(fit, 1).width).toBeLessThanOrEqual(metrics.nodeMax);
    expect(fit.width).toBe(1000);
  });

  it("makes the canvas wider than the width when not even the narrowest node fits", () => {
    const layout = layoutFlow(chain(7), 800, metrics);
    expect(node(layout, 1).width).toBe(metrics.nodeMin);
    expect(layout.width).toBeGreaterThan(800);
  });

  it("uses whole pixels everywhere", () => {
    for (const steps of [diamond, chain(4), generatedPlan(30)]) {
      for (const width of [999, 1273.5]) {
        const layout = layoutFlow(steps, width, metrics);
        expect(Number.isInteger(layout.width)).toBe(true);
        expect(Number.isInteger(layout.height)).toBe(true);
        for (const n of layout.nodes) {
          for (const value of [n.left, n.top, n.width, n.height]) {
            expect(Number.isInteger(value)).toBe(true);
          }
        }
      }
    }
  });

  it("lays out the same whatever the order the steps are listed in", () => {
    const steps = generatedPlan(12);
    const shuffled = [...steps].reverse();
    expect(layoutFlow(shuffled, 1200, metrics)).toEqual(layoutFlow(steps, 1200, metrics));
  });

  it("does not loop on a cycle", () => {
    const layout = layoutFlow(plan([1, [2]], [2, [1]]), 1200, metrics);
    expect(layout.nodes.filter((n) => n.number > 0)).toHaveLength(2);
  });

  it("links the plan to the steps that start at once and the steps nothing waits for to the pull request", () => {
    const layout = layoutFlow(plan([1, []], [2, []], [3, [1]]), 1200, metrics);
    const pairs = layout.edges.map((e) => `${e.from}>${e.to}`).sort();
    expect(pairs).toEqual([`${START}>1`, `${START}>2`, "1>3", `2>${END}`, `3>${END}`].sort());
    for (const edge of layout.edges) expect(edge.path.startsWith("M ")).toBe(true);
  });
});

describe("flowNeighbor", () => {
  const steps = plan([1, []], [2, [1]], [3, [1]], [4, [2, 3]]);
  const layout = layoutFlow(steps, 1200, metrics);
  const go = (from: number, key: FlowKey) => flowNeighbor(layout, steps, from, key);
  const [top, bottom] = layout.columns[1] as readonly number[];

  it("follows the edges to a dependent with right and to a dependency with left", () => {
    expect(go(1, "ArrowRight")).toBe(top);
    expect(go(top as number, "ArrowRight")).toBe(4);
    expect(go(4, "ArrowLeft")).toBe(top);
    expect(go(top as number, "ArrowLeft")).toBe(1);
  });

  it("walks the column with up and down without wrapping", () => {
    expect(go(top as number, "ArrowDown")).toBe(bottom);
    expect(go(bottom as number, "ArrowUp")).toBe(top);
    expect(go(top as number, "ArrowUp")).toBeNull();
    expect(go(bottom as number, "ArrowDown")).toBeNull();
  });

  it("goes to the lowest and the highest number", () => {
    expect(go(3, "Home")).toBe(1);
    expect(go(1, "End")).toBe(4);
  });

  it("goes nowhere at the ends of the flow, and never to a terminal", () => {
    expect(go(1, "ArrowLeft")).toBeNull();
    expect(go(4, "ArrowRight")).toBeNull();
    expect(flowNeighbor(layout, steps, START, "ArrowRight")).toBeNull();
    expect(flowNeighbor(layout, steps, END, "ArrowLeft")).toBeNull();
  });

  it("picks the dependent nearest in height", () => {
    const fork = plan([1, []], [2, [1]], [3, [1]], [4, [1]]);
    const forked = layoutFlow(fork, 1200, metrics);
    const next = flowNeighbor(forked, fork, 1, "ArrowRight");
    const center = (n: number) => node(forked, n).top + node(forked, n).height / 2;
    const distances = [2, 3, 4].map((n) => Math.abs(center(n) - center(1)));
    expect(Math.abs(center(next as number) - center(1))).toBe(Math.min(...distances));
  });
});
