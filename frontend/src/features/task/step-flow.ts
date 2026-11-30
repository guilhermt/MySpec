// The layout of the step flow: pure functions from the plan, a width and the metrics to the whole
// pixels the flow draws, from left to right. A column per layer of the longest path, between a
// start terminal (the plan) and an end terminal (the pull request); the order of each column by the
// barycenter, with the edges that skip columns holding a lane in each column they cross; each
// column placed near its neighbours; edges as smooth curves from the right port of a step to the
// left port of the one that waits. It depends on the plan and the width, never on the state.

import { type GraphStep, reducedEdges } from "@/features/task/step-graph";

/** FlowMetrics are the sizes the layout works with, in whole pixels, read from the tokens. */
export interface FlowMetrics {
  /** nodeMin is --graph-node-min. */
  nodeMin: number;
  /** nodeMax is --graph-node-max. */
  nodeMax: number;
  /** nodeHeight is --graph-node-h. */
  nodeHeight: number;
  /** colGap is --graph-col-gap. */
  colGap: number;
  /** rowGap is --graph-row-gap. */
  rowGap: number;
  /** lane is --graph-lane. */
  lane: number;
  /** terminal is --graph-terminal. */
  terminal: number;
  /** pad is --graph-pad. */
  pad: number;
}

/** DEFAULT_FLOW_METRICS are the metrics on the 16px root, for a layout that has nothing to measure (jsdom). */
export const DEFAULT_FLOW_METRICS: FlowMetrics = {
  nodeMin: 208,
  nodeMax: 288,
  nodeHeight: 112,
  colGap: 56,
  rowGap: 16,
  lane: 12,
  terminal: 36,
  pad: 32,
};

/** FALLBACK_WIDTH is the width of a flow whose container measures nothing (jsdom). */
export const FALLBACK_WIDTH = 1200;

/** START is the number of the start terminal, the plan. */
export const START = -1;

/** END is the number of the end terminal, the pull request. */
export const END = -2;

/** FlowNode is a step or a terminal with its place on the canvas, in whole pixels. */
export interface FlowNode {
  /** number is the step, or START and END for the terminals. */
  number: number;
  column: number;
  row: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** FlowEdge is a link drawn from the right port of from to the left port of to. */
export interface FlowEdge {
  from: number;
  to: number;
  /** path is the SVG path of the smooth curve, whole pixels at its ends. */
  path: string;
}

/** FlowLayout is everything the flow draws. */
export interface FlowLayout {
  width: number;
  height: number;
  /** pad is the padding of the canvas the layout was made with. */
  pad: number;
  nodes: readonly FlowNode[];
  edges: readonly FlowEdge[];
  /** columns are the step numbers of each column, top to bottom. */
  columns: readonly (readonly number[])[];
}

// Item is a step, a terminal or, for an edge that skips columns, the lane it holds in a column.
interface Item {
  id: string;
  column: number;
  rank: number;
  /** number is the step or terminal; null for the lane of an edge that crosses the column. */
  number: number | null;
}

// layersOf is the layer of each step by the longest path: 0 with no dependency, else one past the
// deepest dependency. A loop, which the plan validator forbids, falls on layer 0.
function layersOf(steps: readonly GraphStep[]): Map<number, number> {
  const deps = new Map(steps.map((step) => [step.number, step.dependsOn]));
  const layers = new Map<number, number>();
  const visiting = new Set<number>();
  const visit = (number: number): number => {
    const known = layers.get(number);
    if (known !== undefined) return known;
    if (visiting.has(number)) return 0;
    visiting.add(number);
    let layer = 0;
    for (const dep of deps.get(number) ?? []) {
      if (deps.has(dep) && dep !== number) layer = Math.max(layer, visit(dep) + 1);
    }
    visiting.delete(number);
    layers.set(number, layer);
    return layer;
  };
  for (const step of steps) visit(step.number);
  return layers;
}

/**
 * layoutFlow places the steps and the terminals and routes the edges for a canvas of the given
 * width. The result depends only on the plan, the width and the metrics.
 */
export function layoutFlow(
  steps: readonly GraphStep[],
  width: number,
  metrics: FlowMetrics = DEFAULT_FLOW_METRICS,
): FlowLayout {
  const numbers = steps.map((step) => step.number).sort((a, b) => a - b);
  const layers = layersOf(steps);
  const depth = numbers.length === 0 ? 0 : Math.max(...numbers.map((n) => layers.get(n) ?? 0)) + 1;
  // Columns: 0 is the start, 1..depth the steps, depth + 1 the end.
  const columnOf = (number: number) =>
    number === START ? 0 : number === END ? depth + 1 : (layers.get(number) ?? 0) + 1;

  const edges = reducedEdges(steps);
  const hasDependent = new Set(edges.map((edge) => edge.from));
  const links: { from: number; to: number }[] = [
    ...numbers.filter((n) => (layers.get(n) ?? 0) === 0).map((n) => ({ from: START, to: n })),
    ...[...edges].sort((a, b) => a.from - b.from || a.to - b.to),
    ...numbers.filter((n) => !hasDependent.has(n)).map((n) => ({ from: n, to: END })),
  ];

  const items: Item[] = [START, ...numbers, END].map((number, rank) => ({
    id: String(number),
    column: columnOf(number),
    rank,
    number,
  }));
  const chains = new Map<string, string[]>();
  const up = new Map<string, string[]>();
  const down = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    up.set(b, [...(up.get(b) ?? []), a]);
    down.set(a, [...(down.get(a) ?? []), b]);
  };
  for (const { from, to } of links) {
    const chain = [String(from)];
    for (let column = columnOf(from) + 1; column < columnOf(to); column++) {
      const id = `v:${from}-${to}:${column}`;
      items.push({ id, column, rank: items.length, number: null });
      chain.push(id);
    }
    chain.push(String(to));
    for (let i = 1; i < chain.length; i++) link(chain[i - 1] as string, chain[i] as string);
    chains.set(`${from}-${to}`, chain);
  }

  const byId = new Map(items.map((item) => [item.id, item]));
  const count = depth + 2;
  const order: string[][] = Array.from({ length: count }, (_, column) =>
    items
      .filter((item) => item.column === column)
      .sort((a, b) => a.rank - b.rank)
      .map((item) => item.id),
  );
  const position = () => new Map(order.flatMap((col) => col.map((id, i) => [id, i] as const)));
  const crossings = () => {
    const at = position();
    let total = 0;
    for (let column = 0; column < count - 1; column++) {
      const pairs = (order[column] ?? []).flatMap((a) =>
        (down.get(a) ?? []).map((b) => [at.get(a) ?? 0, at.get(b) ?? 0] as const),
      );
      pairs.forEach((p, i) => {
        for (const q of pairs.slice(i + 1)) if ((p[0] - q[0]) * (p[1] - q[1]) < 0) total++;
      });
    }
    return total;
  };
  const sweep = (column: number, near: Map<string, string[]>) => {
    const at = position();
    const key = (id: string) => {
      const others = near.get(id) ?? [];
      return others.length === 0
        ? (at.get(id) ?? 0)
        : others.reduce((sum, other) => sum + (at.get(other) ?? 0), 0) / others.length;
    };
    const current = order[column] ?? [];
    const keys = new Map(current.map((id) => [id, key(id)]));
    order[column] = [...current].sort(
      (a, b) =>
        (keys.get(a) ?? 0) - (keys.get(b) ?? 0) ||
        (byId.get(a)?.rank ?? 0) - (byId.get(b)?.rank ?? 0),
    );
  };
  let best = order.map((col) => [...col]);
  let fewest = crossings();
  for (let i = 0; i < 6; i++) {
    for (let column = 1; column < count; column++) sweep(column, up);
    for (let column = count - 2; column >= 0; column--) sweep(column, down);
    const total = crossings();
    if (total < fewest) {
      fewest = total;
      best = order.map((col) => [...col]);
    }
  }

  // Widths: the node width fills the container between the minimum and the maximum.
  const { nodeMin, nodeMax, nodeHeight, colGap, rowGap, lane, terminal, pad } = metrics;
  const fixed = 2 * pad + 2 * terminal + (count - 1) * colGap;
  const nodeWidth =
    depth === 0
      ? nodeMax
      : Math.max(nodeMin, Math.min(nodeMax, Math.floor((width - fixed) / depth)));
  const columnWidth = (column: number) =>
    column === 0 || column === count - 1 ? terminal : nodeWidth;
  const columnLeft: number[] = [];
  let x = pad;
  for (let column = 0; column < count; column++) {
    columnLeft.push(x);
    x += columnWidth(column) + colGap;
  }
  const canvasWidth = Math.max(Math.floor(width), x - colGap + pad);
  const shift = Math.floor((canvasWidth - (x - colGap + pad)) / 2);

  const heightOf = (id: string) => {
    const item = byId.get(id);
    if (item?.number === null) return lane;
    return item?.number === START || item?.number === END ? terminal : nodeHeight;
  };

  // Vertical placement: each column starts as a centered stack, then each item moves toward the
  // mean center of its neighbours, keeping the order and the gaps.
  const center = new Map<string, number>();
  const gapAfter = (id: string) => (byId.get(id)?.number === null ? rowGap / 2 : rowGap);
  const stack = (col: readonly string[]) =>
    col.reduce((sum, id, i) => sum + heightOf(id) + (i < col.length - 1 ? gapAfter(id) : 0), 0);
  for (const col of best) {
    let y = -stack(col) / 2;
    for (const id of col) {
      center.set(id, y + heightOf(id) / 2);
      y += heightOf(id) + gapAfter(id);
    }
  }
  const settle = (col: readonly string[], near: Map<string, string[]>) => {
    const desired = col.map((id) => {
      const others = near.get(id) ?? [];
      return others.length === 0
        ? (center.get(id) ?? 0)
        : others.reduce((sum, other) => sum + (center.get(other) ?? 0), 0) / others.length;
    });
    // Keep the order: a forward pass pushes down, a backward pass pulls up, then the block is
    // centered on what it wanted.
    const placed = [...desired];
    for (let i = 1; i < col.length; i++) {
      const prev = col[i - 1] as string;
      const id = col[i] as string;
      const min =
        (placed[i - 1] as number) + heightOf(prev) / 2 + gapAfter(prev) + heightOf(id) / 2;
      placed[i] = Math.max(placed[i] as number, min);
    }
    const wanted = desired.reduce((a, b) => a + b, 0) / Math.max(1, desired.length);
    const got = placed.reduce((a, b) => a + b, 0) / Math.max(1, placed.length);
    col.forEach((id, i) => {
      center.set(id, (placed[i] as number) + (wanted - got));
    });
  };
  const both = new Map<string, string[]>();
  for (const item of items)
    both.set(item.id, [...(up.get(item.id) ?? []), ...(down.get(item.id) ?? [])]);
  for (let i = 0; i < 4; i++) {
    for (let column = 1; column < count; column++) settle(best[column] ?? [], up);
    for (let column = count - 2; column >= 0; column--) settle(best[column] ?? [], down);
  }
  for (let column = 0; column < count; column++) settle(best[column] ?? [], both);

  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    const c = center.get(item.id) ?? 0;
    top = Math.min(top, c - heightOf(item.id) / 2);
    bottom = Math.max(bottom, c + heightOf(item.id) / 2);
  }
  const offset = pad - top;
  const yOf = (id: string) => Math.round((center.get(id) ?? 0) + offset);
  const xOf = (column: number) => columnLeft[column] as number;

  const nodes: FlowNode[] = [];
  const columns: number[][] = best.slice(1, count - 1).map(() => []);
  for (let column = 0; column < count; column++) {
    (best[column] ?? []).forEach((id) => {
      const item = byId.get(id);
      if (item === undefined || item.number === null) return;
      const h = heightOf(id);
      const w = columnWidth(column);
      if (column > 0 && column < count - 1) columns[column - 1]?.push(item.number);
      nodes.push({
        number: item.number,
        column,
        row: (columns[column - 1]?.length ?? 1) - 1,
        left: xOf(column) + shift,
        top: yOf(id) - Math.round(h / 2),
        width: w,
        height: h,
      });
    });
  }

  const flowEdges: FlowEdge[] = links.map(({ from, to }) => {
    const chain = chains.get(`${from}-${to}`) ?? [];
    const points: { x: number; y: number }[] = [];
    chain.forEach((id, i) => {
      const item = byId.get(id);
      if (item === undefined) return;
      const left = xOf(item.column) + shift;
      const right = left + columnWidth(item.column);
      const y = yOf(id);
      if (i === 0) points.push({ x: right, y });
      else if (i === chain.length - 1) points.push({ x: left, y });
      else points.push({ x: left, y }, { x: right, y });
    });
    let path = "";
    points.forEach((point, i) => {
      if (i === 0) {
        path = `M ${point.x} ${point.y}`;
        return;
      }
      const prev = points[i - 1] as { x: number; y: number };
      if (prev.y === point.y) {
        path += ` L ${point.x} ${point.y}`;
      } else {
        const mid = (prev.x + point.x) / 2;
        path += ` C ${mid} ${prev.y} ${mid} ${point.y} ${point.x} ${point.y}`;
      }
    });
    return { from, to, path };
  });

  return {
    width: canvasWidth,
    height: Math.round(bottom - top) + 2 * pad,
    pad,
    nodes,
    edges: flowEdges,
    columns,
  };
}

/** FlowKey is a key that moves the focus along the flow. */
export type FlowKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Home" | "End";

// centerOf is the vertical center of a node, whole.
function centerOf(node: FlowNode): number {
  return node.top + Math.round(node.height / 2);
}

// nearest is the node whose vertical center is closest to y, the lowest number on a tie.
function nearest(layout: FlowLayout, candidates: readonly number[], y: number): number | null {
  let best: FlowNode | null = null;
  for (const number of candidates) {
    const node = layout.nodes.find((candidate) => candidate.number === number);
    if (node === undefined) continue;
    const distance = Math.abs(centerOf(node) - y);
    if (
      best === null ||
      distance < Math.abs(centerOf(best) - y) ||
      (distance === Math.abs(centerOf(best) - y) && node.number < best.number)
    )
      best = node;
  }
  return best === null ? null : best.number;
}

/**
 * flowNeighbor is the step a key moves the focus to from a step, or null when it goes nowhere.
 * Right follows an edge to a dependent and left an edge to a dependency, the one nearest in height;
 * up and down walk the column without wrapping; Home and End go to the lowest and the highest
 * number. The terminals are never a target.
 */
export function flowNeighbor(
  layout: FlowLayout,
  steps: readonly GraphStep[],
  from: number,
  key: FlowKey,
): number | null {
  const origin = layout.nodes.find((node) => node.number === from);
  if (origin === undefined || origin.number < 0) return null;
  if (key === "Home" || key === "End") {
    const numbers = layout.columns.flat();
    return numbers.length === 0
      ? null
      : key === "Home"
        ? Math.min(...numbers)
        : Math.max(...numbers);
  }
  if (key === "ArrowUp" || key === "ArrowDown") {
    const column = layout.columns[origin.column - 1] ?? [];
    return column[column.indexOf(from) + (key === "ArrowUp" ? -1 : 1)] ?? null;
  }
  const right = key === "ArrowRight";
  const linked = reducedEdges(steps)
    .filter((edge) => (right ? edge.from === from : edge.to === from))
    .map((edge) => (right ? edge.to : edge.from));
  return nearest(layout, linked, centerOf(origin));
}
