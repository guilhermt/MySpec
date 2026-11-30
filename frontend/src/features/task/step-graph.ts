// The layout of the step graph: pure functions from the plan, a width and the metrics to the whole
// pixels the graph draws. Layers by the longest path, the transitive reduction of the edges, the
// order of each layer by the barycenter, a grid of half columns, wide layers wrapped into rows and
// orthogonal edges that never pass behind a node. It depends on the plan and the width, never on the
// state of the steps.

/** GraphStep is what the layout reads of a step: its number and the steps it waits for. */
export interface GraphStep {
  number: number;
  dependsOn: readonly number[];
}

/** GraphMetrics are the sizes the layout works with, in whole pixels, read from the tokens. */
export interface GraphMetrics {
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
  /** track is --graph-track. */
  track: number;
  /** corner is --graph-corner. */
  corner: number;
  /** pad is --graph-pad. */
  pad: number;
}

/** DEFAULT_GRAPH_METRICS are the metrics on the 16px root, for a layout that has nothing to measure (jsdom). */
export const DEFAULT_GRAPH_METRICS: GraphMetrics = {
  nodeMin: 240,
  nodeMax: 320,
  nodeHeight: 136,
  colGap: 40,
  rowGap: 48,
  track: 4,
  corner: 6,
  pad: 24,
};

/** FALLBACK_WIDTH is the width of a graph whose container measures nothing (jsdom). */
export const FALLBACK_WIDTH = 1200;

/** PlacedNode is a step with its place on the canvas, in whole pixels. */
export interface PlacedNode {
  number: number;
  layer: number;
  /** row is the visual row, counting the rows a wide layer wraps into. */
  row: number;
  left: number;
  top: number;
  width: number;
  height: number;
  /** centerX is left + width / 2, whole. */
  centerX: number;
}

/** Point is a position on the canvas, in whole pixels. */
export interface Point {
  x: number;
  y: number;
}

/** PlacedEdge is a dependency drawn from the bottom of a step to the top of the one that waits. */
export interface PlacedEdge {
  from: number;
  to: number;
  /** points is the orthogonal polyline from the bottom of from to the top of to, whole pixels. */
  points: readonly Point[];
  /** path is the SVG path of points with rounded corners. */
  path: string;
}

/** GraphLayout is everything the graph draws. */
export interface GraphLayout {
  width: number;
  height: number;
  /** nodes are by step number, ascending. */
  nodes: readonly PlacedNode[];
  /** edges are the transitive reduction, by (to, from). */
  edges: readonly PlacedEdge[];
  /** rows are the step numbers of each visual row, left to right. */
  rows: readonly (readonly number[])[];
}

/** GraphKey is a key that moves the focus along the graph. */
export type GraphKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Home" | "End";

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

// layersOf is the layer of each step: 0 with no dependency, else one past the deepest dependency.
function layersOf(dependencies: Dependencies): Map<number, number> {
  const layers = new Map<number, number>();
  const visiting = new Set<number>();
  const layerOf = (number: number): number => {
    const known = layers.get(number);
    if (known !== undefined) return known;
    if (visiting.has(number)) return 0;
    visiting.add(number);
    let layer = 0;
    for (const dependency of dependencies.get(number) ?? [])
      layer = Math.max(layer, layerOf(dependency) + 1);
    visiting.delete(number);
    layers.set(number, layer);
    return layer;
  };
  for (const number of dependencies.keys()) layerOf(number);
  return layers;
}

// OrderNode is a step or, for an edge that skips layers, the virtual node it leaves in each layer
// between; the virtual ones only steer the order and are never placed.
interface OrderNode {
  id: string;
  layer: number;
  /** rank is the initial order: the steps by number, then the virtual ones by (from, to). */
  rank: number;
}

// orderLayers is the order of the steps of each layer that crosses the fewest edges: a number order
// refined by the barycenter, keeping the best order seen.
function orderLayers(
  numbers: readonly number[],
  edges: readonly { from: number; to: number }[],
  layers: ReadonlyMap<number, number>,
): number[][] {
  const layerOf = (number: number) => layers.get(number) ?? 0;
  const nodes: OrderNode[] = numbers.map((number) => ({
    id: String(number),
    layer: layerOf(number),
    rank: 0,
  }));
  const links: [string, string][] = [];
  for (const { from, to } of byOrigin(edges)) {
    let previous = String(from);
    for (let layer = layerOf(from) + 1; layer < layerOf(to); layer++) {
      const id = `v:${from}-${to}:${layer}`;
      nodes.push({ id, layer, rank: 0 });
      links.push([previous, id]);
      previous = id;
    }
    links.push([previous, String(to)]);
  }
  nodes.forEach((node, index) => {
    node.rank = index;
  });

  const depth = Math.max(...nodes.map((node) => node.layer));
  const rank = new Map(nodes.map((node) => [node.id, node.rank]));
  const order: string[][] = Array.from({ length: depth + 1 }, (_, layer) =>
    nodes.filter((node) => node.layer === layer).map((node) => node.id),
  );
  const up = new Map<string, string[]>();
  const down = new Map<string, string[]>();
  for (const [a, b] of links) {
    up.set(b, [...(up.get(b) ?? []), a]);
    down.set(a, [...(down.get(a) ?? []), b]);
  }

  const positions = () =>
    new Map(order.flatMap((layer) => layer.map((id, index) => [id, index] as const)));
  const crossings = (): number => {
    const position = positions();
    let count = 0;
    for (let layer = 0; layer < depth; layer++) {
      const pairs = (order[layer] ?? []).flatMap((a) =>
        (down.get(a) ?? []).map((b) => ({ a: position.get(a) ?? 0, b: position.get(b) ?? 0 })),
      );
      pairs.forEach((first, i) => {
        for (const second of pairs.slice(i + 1)) {
          if ((first.a - second.a) * (first.b - second.b) < 0) count++;
        }
      });
    }
    return count;
  };
  const sweep = (layer: number, neighbors: ReadonlyMap<string, string[]>) => {
    const position = positions();
    const key = (id: string): number => {
      const near = neighbors.get(id) ?? [];
      if (near.length === 0) return position.get(id) ?? 0;
      return near.reduce((sum, other) => sum + (position.get(other) ?? 0), 0) / near.length;
    };
    const current = order[layer] ?? [];
    const keys = new Map(current.map((id) => [id, key(id)]));
    order[layer] = [...current].sort(
      (a, b) => (keys.get(a) ?? 0) - (keys.get(b) ?? 0) || (rank.get(a) ?? 0) - (rank.get(b) ?? 0),
    );
  };

  let best = order.map((layer) => [...layer]);
  let fewest = crossings();
  const keep = () => {
    const count = crossings();
    if (count < fewest) {
      fewest = count;
      best = order.map((layer) => [...layer]);
    }
  };
  for (let iteration = 0; iteration < 4; iteration++) {
    for (let layer = 1; layer <= depth; layer++) sweep(layer, up);
    keep();
    for (let layer = depth - 1; layer >= 0; layer--) sweep(layer, down);
    keep();
  }
  return best.map((layer) => layer.filter((id) => !id.startsWith("v:")).map(Number));
}

// byOrigin is the edges by (from, to), the order the virtual nodes and the corridor offsets follow.
function byOrigin<T extends { from: number; to: number }>(edges: readonly T[]): T[] {
  return [...edges].sort((a, b) => a.from - b.from || a.to - b.to);
}

// evenDown rounds down to an even number.
function evenDown(value: number): number {
  return value - (value % 2);
}

// halfColumns places the nodes of a row on the grid of half columns, as integers h: desired near the
// middle of their dependencies, at least 2 apart (a whole column) and inside [-(C-1), C-1].
function halfColumns(
  row: readonly number[],
  columns: number,
  placed: ReadonlyMap<number, number>,
  reducedDependencies: ReadonlyMap<number, readonly number[]>,
): number[] {
  const k = row.length;
  const h = row.map((number, i) => {
    const near = (reducedDependencies.get(number) ?? []).flatMap(
      (dependency) => placed.get(dependency) ?? [],
    );
    const desired =
      near.length > 0
        ? near.reduce((sum, value) => sum + value, 0) / near.length
        : -(k - 1) + 2 * i;
    return Math.floor(desired + 0.5);
  });
  const at = (i: number): number => h[i] ?? 0;
  for (let i = 0; i < k; i++) {
    h[i] = Math.max(
      at(i),
      i > 0 ? at(i - 1) + 2 : Number.NEGATIVE_INFINITY,
      -(columns - 1) + 2 * i,
    );
  }
  for (let i = k - 1; i >= 0; i--) {
    h[i] = Math.min(
      at(i),
      i < k - 1 ? at(i + 1) - 2 : Number.POSITIVE_INFINITY,
      columns - 1 - 2 * (k - 1 - i),
    );
  }
  return h;
}

interface Interval {
  from: number;
  to: number;
}

// freeIntervals is what is left of [0, width] when the rows between two rows are covered by their
// nodes, each widened by a clearance.
function freeIntervals(covered: readonly Interval[], width: number): Interval[] {
  const free: Interval[] = [];
  let cursor = 0;
  for (const { from, to } of [...covered].sort((a, b) => a.from - b.from)) {
    if (from > cursor) free.push({ from: cursor, to: from });
    cursor = Math.max(cursor, to);
  }
  if (cursor < width) free.push({ from: cursor, to: width });
  return free;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

// Route is an edge before it has its tracks: where it leaves and arrives and, when it skips rows,
// the corridor it goes down.
interface Route {
  from: number;
  to: number;
  fromRow: number;
  toRow: number;
  fromX: number;
  toX: number;
  /** corridor is the free interval a long edge goes down and the x it holds there. */
  corridor: { interval: Interval; x: number } | null;
}

// Segment is a horizontal run in a gutter that edges share: the fan of an origin or of a destination.
interface Segment {
  gutter: number;
  key: string;
  order: number;
  from: number;
  to: number;
}

// offsetOf is the k-th corridor offset: 0, +track, -track, +2 track, ...
function offsetOf(k: number, track: number): number {
  return k === 0 ? 0 : (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * track;
}

// simplify drops repeated and collinear points from an orthogonal polyline.
function simplify(points: readonly Point[]): Point[] {
  const unique = points.filter((p, i) => {
    const before = points[i - 1];
    return before === undefined || p.x !== before.x || p.y !== before.y;
  });
  return unique.filter((p, i) => {
    const before = unique[i - 1];
    const after = unique[i + 1];
    if (before === undefined || after === undefined) return true;
    return !((before.x === p.x && p.x === after.x) || (before.y === p.y && p.y === after.y));
  });
}

// roundedPath is the SVG path of a polyline with rounded corners, in whole numbers.
function roundedPath(points: readonly Point[], corner: number): string {
  const first = points[0];
  if (first === undefined) return "";
  const parts = [`M${first.x} ${first.y}`];
  points.forEach((here, i) => {
    const before = points[i - 1];
    const after = points[i + 1];
    if (before === undefined) return;
    if (after === undefined) {
      parts.push(`L${here.x} ${here.y}`);
      return;
    }
    const incoming = Math.abs(here.x - before.x) + Math.abs(here.y - before.y);
    const outgoing = Math.abs(after.x - here.x) + Math.abs(after.y - here.y);
    const r = Math.floor(Math.min(corner, incoming / 2, outgoing / 2));
    if (r <= 0) {
      parts.push(`L${here.x} ${here.y}`);
      return;
    }
    const enter = {
      x: here.x - Math.sign(here.x - before.x) * r,
      y: here.y - Math.sign(here.y - before.y) * r,
    };
    const leave = {
      x: here.x + Math.sign(after.x - here.x) * r,
      y: here.y + Math.sign(after.y - here.y) * r,
    };
    parts.push(`L${enter.x} ${enter.y}`, `Q${here.x} ${here.y} ${leave.x} ${leave.y}`);
  });
  return parts.join(" ");
}

/**
 * layoutGraph places the steps and routes the edges for a canvas of the given width. The result
 * depends only on the plan, the width and the metrics.
 */
export function layoutGraph(
  steps: readonly GraphStep[],
  width: number,
  metrics: GraphMetrics,
): GraphLayout {
  const dependencies = dependenciesOf(steps);
  const numbers = [...dependencies.keys()];
  if (numbers.length === 0) return { width, height: 0, nodes: [], edges: [], rows: [] };

  const { nodeMin, nodeMax, nodeHeight, colGap, rowGap, track, corner, pad } = metrics;
  const edges = reduction(dependencies);
  const reducedDependencies = new Map<number, number[]>();
  for (const { from, to } of edges)
    reducedDependencies.set(to, [...(reducedDependencies.get(to) ?? []), from]);

  // Layers, order, columns and rows.
  const layers = layersOf(dependencies);
  const order = orderLayers(numbers, edges, layers);
  const usable = width - 2 * colGap;
  const fit = Math.max(1, Math.floor((usable + colGap) / (nodeMin + colGap)));
  const widest = Math.max(...order.map((layer) => layer.length));
  const columns = Math.min(fit, widest);
  const nodeWidth = Math.max(
    2,
    evenDown(Math.min(nodeMax, Math.floor((usable - (columns - 1) * colGap) / columns))),
  );
  const half = (nodeWidth + colGap) / 2;
  const center = Math.floor(width / 2);

  const rows: number[][] = [];
  for (const layer of order) {
    for (let start = 0; start < layer.length; start += columns)
      rows.push(layer.slice(start, start + columns));
  }

  const placed = new Map<number, PlacedNode>();
  const hOf = new Map<number, number>();
  rows.forEach((row, rowIndex) => {
    const h = halfColumns(row, columns, hOf, reducedDependencies);
    row.forEach((number, i) => {
      const column = h[i] ?? 0;
      hOf.set(number, column);
      const centerX = center + Math.round(column * half);
      placed.set(number, {
        number,
        layer: layers.get(number) ?? 0,
        row: rowIndex,
        left: centerX - nodeWidth / 2,
        top: pad + rowIndex * (nodeHeight + rowGap),
        width: nodeWidth,
        height: nodeHeight,
        centerX,
      });
    });
  });
  const nodeAt = (number: number): PlacedNode => {
    const node = placed.get(number);
    if (node === undefined) throw new Error(`step ${number} has no place`);
    return node;
  };
  const height = 2 * pad + rows.length * nodeHeight + (rows.length - 1) * rowGap;

  // Routes: a long edge picks the free corridor nearest its ends, then shares it with the others.
  const clear = 2 * track;
  const routes: Route[] = edges.map(({ from, to }) => {
    const origin = nodeAt(from);
    const target = nodeAt(to);
    return {
      from,
      to,
      fromRow: origin.row,
      toRow: target.row,
      fromX: origin.centerX,
      toX: target.centerX,
      corridor: null,
    };
  });
  const taken = new Map<string, { fromRow: number; toRow: number; used: Set<number> }[]>();
  for (const route of byOrigin(routes)) {
    if (route.toRow <= route.fromRow + 1) continue;
    const covered = rows
      .slice(route.fromRow + 1, route.toRow)
      .flat()
      .map((number) => nodeAt(number))
      .map((node) => ({ from: node.left - clear, to: node.left + node.width + clear }));
    let choice: { interval: Interval; x: number; cost: number } | null = null;
    for (const interval of freeIntervals(covered, width)) {
      const x = clamp(route.toX, interval.from, interval.to);
      const cost = Math.abs(x - route.fromX) + Math.abs(x - route.toX);
      if (choice === null || cost < choice.cost) choice = { interval, x, cost };
    }
    if (choice === null) continue;
    const group = `${choice.interval.from}:${choice.interval.to}`;
    const sharing = taken.get(group) ?? [];
    const crossing = sharing.filter(
      (other) => other.fromRow <= route.toRow - 1 && route.fromRow <= other.toRow - 1,
    );
    let k = 0;
    while (crossing.some((other) => other.used.has(k))) k++;
    const entry = { fromRow: route.fromRow, toRow: route.toRow, used: new Set([k]) };
    taken.set(group, [...sharing, entry]);
    route.corridor = {
      interval: choice.interval,
      x: clamp(choice.x + offsetOf(k, track), choice.interval.from, choice.interval.to),
    };
  }

  // Segments in the gutters: the edges that leave a step share one below it, and the long ones that
  // arrive at a step share one above it.
  const segments = new Map<string, Segment>();
  const extend = (gutter: number, key: string, order: number, a: number, b: number) => {
    const id = `${gutter}|${key}`;
    const known = segments.get(id);
    const from = Math.min(a, b);
    const to = Math.max(a, b);
    if (known === undefined) segments.set(id, { gutter, key, order, from, to });
    else
      segments.set(id, { ...known, from: Math.min(known.from, from), to: Math.max(known.to, to) });
  };
  for (const route of routes) {
    const exit = route.corridor?.x ?? route.toX;
    extend(route.fromRow, `out:${route.from}`, 0, route.fromX, exit);
    if (route.corridor !== null)
      extend(route.toRow - 1, `in:${route.to}`, 1, route.corridor.x, route.toX);
  }
  const gutterMid = (gutter: number) =>
    pad + gutter * (nodeHeight + rowGap) + nodeHeight + Math.floor(rowGap / 2);
  const maxTracks = Math.max(1, Math.floor((rowGap - 4 * corner) / track) + 1);
  const lanes = new Map<string, number>();
  const byGutter = new Map<number, Segment[]>();
  for (const segment of segments.values()) {
    if (segment.to > segment.from)
      byGutter.set(segment.gutter, [...(byGutter.get(segment.gutter) ?? []), segment]);
  }
  for (const [gutter, list] of byGutter) {
    const ends: number[] = [];
    const tracks = new Map<Segment, number>();
    const sorted = [...list].sort(
      (a, b) =>
        a.from - b.from || a.order - b.order || a.key.localeCompare(b.key, "en", { numeric: true }),
    );
    for (const segment of sorted) {
      let t = ends.findIndex((end) => end < segment.from - clear);
      if (t === -1) t = ends.length;
      ends[t] = segment.to;
      tracks.set(segment, Math.min(t, maxTracks - 1));
    }
    const used = Math.min(ends.length, maxTracks);
    for (const [segment, t] of tracks) {
      lanes.set(
        `${gutter}|${segment.key}`,
        gutterMid(gutter) + Math.round((t - (used - 1) / 2) * track),
      );
    }
  }
  const laneOf = (gutter: number, key: string) =>
    lanes.get(`${gutter}|${key}`) ?? gutterMid(gutter);

  const placedEdges: PlacedEdge[] = routes.map((route) => {
    const out = nodeAt(route.from).top + nodeHeight;
    const arrive = nodeAt(route.to).top;
    const y1 = laneOf(route.fromRow, `out:${route.from}`);
    let points: Point[];
    if (route.corridor === null) {
      points = [
        { x: route.fromX, y: out },
        { x: route.fromX, y: y1 },
        { x: route.toX, y: y1 },
        { x: route.toX, y: arrive },
      ];
    } else {
      const { x } = route.corridor;
      const y2 = laneOf(route.toRow - 1, `in:${route.to}`);
      points = [
        { x: route.fromX, y: out },
        { x: route.fromX, y: y1 },
        { x, y: y1 },
        { x, y: y2 },
        { x: route.toX, y: y2 },
        { x: route.toX, y: arrive },
      ];
    }
    const simple = simplify(points);
    return { from: route.from, to: route.to, points: simple, path: roundedPath(simple, corner) };
  });

  return {
    width,
    height,
    nodes: numbers.map(nodeAt),
    edges: placedEdges,
    rows: rows.map((row) => [...row]),
  };
}

// nearest is the node whose center is closest to x, the lowest number on a tie.
function nearest(layout: GraphLayout, candidates: readonly number[], x: number): number | null {
  let best: PlacedNode | null = null;
  for (const number of candidates) {
    const node = layout.nodes.find((candidate) => candidate.number === number);
    if (node === undefined) continue;
    const closer =
      best === null ||
      Math.abs(node.centerX - x) < Math.abs(best.centerX - x) ||
      (Math.abs(node.centerX - x) === Math.abs(best.centerX - x) && node.number < best.number);
    if (closer) best = node;
  }
  return best === null ? null : best.number;
}

/**
 * graphNeighbor is the step a key moves the focus to from a step, or null when it goes nowhere.
 * Up and down follow the edges drawn, and the row below or above when there are none; left and
 * right stay in the row, without wrapping; Home and End go to the lowest and the highest number.
 */
export function graphNeighbor(
  layout: GraphLayout,
  steps: readonly GraphStep[],
  from: number,
  key: GraphKey,
): number | null {
  const origin = layout.nodes.find((node) => node.number === from);
  if (origin === undefined) return null;
  if (key === "Home" || key === "End") {
    const numbers = layout.nodes.map((node) => node.number);
    return numbers.length === 0
      ? null
      : key === "Home"
        ? Math.min(...numbers)
        : Math.max(...numbers);
  }
  if (key === "ArrowLeft" || key === "ArrowRight") {
    const row = layout.rows[origin.row] ?? [];
    const index = row.indexOf(from) + (key === "ArrowLeft" ? -1 : 1);
    return row[index] ?? null;
  }
  const down = key === "ArrowDown";
  const linked = reducedEdges(steps)
    .filter((edge) => (down ? edge.from === from : edge.to === from))
    .map((edge) => (down ? edge.to : edge.from));
  const direct = nearest(layout, linked, origin.centerX);
  if (direct !== null) return direct;
  return nearest(layout, layout.rows[origin.row + (down ? 1 : -1)] ?? [], origin.centerX);
}
