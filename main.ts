// Rubik's Cube solver — a clean-room implementation of Herbert Kociemba's
// two-phase algorithm (1992) for the make.fun solver bounty.
//
// One program answers a whole set of 10 scrambled cubes in one run:
// it reads /input/<id>/cube.txt (a 54-letter facelet string, Kociemba order)
// and writes /output/<id>/solution.txt (moves separated by spaces, half-turn
// metric). Node 22, standard library only, no network, no clock, no
// randomness: every budget is a fixed node count, so the two grading runs
// write byte-identical outputs.
//
// Method in one paragraph. A cube is held as corner/edge permutation plus
// orientation (the cubie model). Phase 1 drives the cube into the subgroup
// G1 = <U, D, R2, F2, L2, B2> — reached exactly when corner twist, edge
// flip and the UD-slice positions are all zero — by IDA* over those three
// coordinates, guided by two BFS pruning tables. Phase 2 finishes inside
// G1 with only the ten G1 moves, by IDA* over corner permutation, the
// permutation of the eight non-slice edges, the slice permutation and the
// corner parity, guided by two more BFS pruning tables. The search
// enumerates phase-1 depths in increasing order and, for every G1 state it
// reaches, runs phase 2 to its shortest completion; it keeps the best
// solution found and keeps improving it until a fixed node budget is spent
// (first:false semantics). All move tables and all four pruning tables are
// computed at run time by direct application and breadth-first search, so
// the repository ships code only — nothing is shipped as data.
//
// Move numbering: m = face * 3 + power, faces U=0 R=1 F=2 D=3 L=4 B=5,
// power 0 = clockwise quarter turn, 1 = half turn, 2 = counter-clockwise
// quarter turn. The ten phase-2 (G1) moves are U U2 U' D D2 D' R2 L2 F2 B2.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------
// The cube: faces, facelets, and the six face turns.
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';
// Corner positions: URF UFL ULB UBR DFR DLF DBL DRB (0..7).
// Edge positions:   UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
const SLICE_EDGES = [8, 9, 10, 11]; // FR FL BL BR — the UD-slice edges.
const NON_SLICE_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7];

// The ten moves allowed inside G1, in search order.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2

const faceIndex = (face, n) => 9 * FACES.indexOf(face) + n - 1;

// The three facelets of each corner position, in the order of that corner's
// colour letters (e.g. corner URF's facelets are U9, R1, F3).
const CORNER_FACELET = [
  [faceIndex('U', 9), faceIndex('R', 1), faceIndex('F', 3)],
  [faceIndex('U', 7), faceIndex('F', 1), faceIndex('L', 3)],
  [faceIndex('U', 1), faceIndex('L', 1), faceIndex('B', 3)],
  [faceIndex('U', 3), faceIndex('B', 1), faceIndex('R', 3)],
  [faceIndex('D', 3), faceIndex('F', 9), faceIndex('R', 7)],
  [faceIndex('D', 1), faceIndex('L', 9), faceIndex('F', 7)],
  [faceIndex('D', 7), faceIndex('B', 9), faceIndex('L', 7)],
  [faceIndex('D', 9), faceIndex('R', 9), faceIndex('B', 7)],
];
// The two facelets of each edge position, in the order of that edge's
// colour letters (e.g. edge UR's facelets are U6, R2).
const EDGE_FACELET = [
  [faceIndex('U', 6), faceIndex('R', 2)],
  [faceIndex('U', 8), faceIndex('F', 2)],
  [faceIndex('U', 4), faceIndex('L', 2)],
  [faceIndex('U', 2), faceIndex('B', 2)],
  [faceIndex('D', 6), faceIndex('R', 8)],
  [faceIndex('D', 2), faceIndex('F', 8)],
  [faceIndex('D', 4), faceIndex('L', 8)],
  [faceIndex('D', 8), faceIndex('B', 8)],
  [faceIndex('F', 6), faceIndex('R', 4)],
  [faceIndex('F', 4), faceIndex('L', 6)],
  [faceIndex('B', 6), faceIndex('L', 4)],
  [faceIndex('B', 4), faceIndex('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six face turns. Each turn is a cubie permutation plus an orientation
// change, in the multiply convention: after the turn, the cubie now at
// position `to` is the one that was at position `cp[to]` (resp. `ep[to]`),
// and its orientation grew by `co[to]` (resp. `eo[to]`). A clockwise turn
// is read looking at the face from outside the cube. These six tables are
// the definition of the moves — they are what "U" means — and they are
// verified against the kit's own cube model by the test script
// (verify-model.mjs in the research directory), not copied from a solver.
const TURNS = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// A cubie cube: cp/co (8 corners), ep/eo (12 edges). The solved cube is
// the identity on all four arrays with zero orientations.
function solvedCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// Applies one face turn (a quarter turn of face `face`) to a cubie cube,
// in place. A move number m applies its face (power + 1) times.
function turnFace(cube, face) {
  const t = TURNS[face];
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = cube.cp[t.cp[to]];
    co[to] = (cube.co[t.cp[to]] + t.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = cube.ep[t.ep[to]];
    eo[to] = (cube.eo[t.ep[to]] + t.eo[to]) % 2;
  }
  cube.cp = cp; cube.co = co; cube.ep = ep; cube.eo = eo;
  return cube;
}
function applyMove(cube, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) turnFace(cube, face);
  return cube;
}
function applyMoves(cube, moves) {
  for (const m of moves) applyMove(cube, m);
  return cube;
}
function isSolved(cube) {
  for (let i = 0; i < 8; i++) if (cube.cp[i] !== i || cube.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (cube.ep[i] !== i || cube.eo[i] !== 0) return false;
  return true;
}

// The facelet string of a cubie cube (54 letters, faces U R F D L B).
function toFacelets(cube) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + cube.co[i]) % 3]] = CORNER_COLOR[cube.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + cube.eo[i]) % 2]] = EDGE_COLOR[cube.ep[i]][n];
    }
  }
  return out.join('');
}

// The cube a facelet string names, or null when it names no cube.
// A corner's orientation is the index of the facelet carrying its U/D
// colour; an edge is flipped when its two colours sit in the reverse order.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cube = solvedCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cube.cp[i] = j;
    cube.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    cube.ep[i] = j;
    cube.eo[i] = o;
  }
  if (toFacelets(cube) !== s) return null;
  return cube;
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------------------
// Combinatorics: binomials, Lehmer (factorial number system) codes, and
// the "distinct slots" code used for edge-position coordinates.
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push([]);
  for (let k = 0; k <= 12; k++) {
    BINOM[n][k] = (k < 0 || k > n) ? 0 : (k === 0 || k === n) ? 1 : BINOM[n - 1][k - 1] + BINOM[n - 1][k];
  }
}
const Cnk = (n, k) => (n < 0 || k < 0 || k > n) ? 0 : BINOM[n][k];

// Lehmer index of a permutation p of 0..n-1 (0..n!-1).
function permIndex(p) {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx = idx * (n - i) + c;
  }
  return idx;
}
// The permutation of 0..n-1 with Lehmer index idx.
function permFromIndex(idx, n, out) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (idx / f) | 0;
    idx -= c * f;
    out[i] = avail[c];
    avail.splice(c, 1);
  }
  return out;
}

// Parity of a permutation (0 even, 1 odd), from its inversion count.
function permParity(p) {
  let inv = 0;
  for (let i = 0; i < p.length; i++) {
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) inv++;
  }
  return inv & 1;
}

// Ranking of 4 distinct slots (0..11) in a fixed per-edge order:
// digit i is the slot minus the earlier slots below it. Range 0..11879.
function slots4Index(s) {
  let idx = 0;
  for (let i = 0; i < 4; i++) {
    let less = 0;
    for (let j = 0; j < i; j++) if (s[j] < s[i]) less++;
    idx = idx * (12 - i) + (s[i] - less);
  }
  return idx;
}
// Ranking of 3 distinct slots in a fixed per-edge order. Range 0..1319.
function slots3Index(s) {
  let idx = 0;
  for (let i = 0; i < 3; i++) {
    let less = 0;
    for (let j = 0; j < i; j++) if (s[j] < s[i]) less++;
    idx = idx * (12 - i) + (s[i] - less);
  }
  return idx;
}
// Inverse of the slot rankings: the k slots, in the same per-edge order.
function slotsFromIndex(idx, k, out) {
  const digits = new Array(k);
  let rem = idx;
  for (let i = k - 1; i >= 0; i--) {
    const mod = 12 - i;
    digits[i] = rem % mod;
    rem = (rem / mod) | 0;
  }
  const used = new Array(12).fill(false);
  for (let i = 0; i < k; i++) {
    let d = digits[i];
    let s = 0;
    for (;; s++) {
      if (used[s]) continue;
      if (d === 0) break;
      d--;
    }
    out[i] = s;
    used[s] = true;
  }
  return out;
}

// Ranking of 4 sorted positions (0..11) as a combination. Range 0..494.
function combIndex(p) {
  return Cnk(p[0], 1) + Cnk(p[1], 2) + Cnk(p[2], 3) + Cnk(p[3], 4);
}
// The 4 sorted positions of a combination index.
function combFromIndex(idx, out) {
  let rem = idx;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (p + 1 <= 12 && Cnk(p + 1, k) <= rem) p++;
    out[k - 1] = p;
    rem -= Cnk(p, k);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Coordinates. Each coordinate is a small integer naming one aspect of the
// cube; together they name the whole cube, and each has a move table.
// ---------------------------------------------------------------------------

// Corner twist: base-3 digits of co[0..6] (co[7] is determined). 0..2186.
function encodeTwist(co) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
function decodeTwist(t, co) {
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = t % 3;
    t = (t / 3) | 0;
    sum += co[i];
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
// Edge flip: bits of eo[0..10] (eo[11] is determined). 0..2047.
function encodeFlip(eo) {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + eo[i];
  return f;
}
function decodeFlip(f, eo) {
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = f & 1;
    f >>= 1;
    sum += eo[i];
  }
  eo[11] = sum & 1;
  return eo;
}
// FRtoBR: the slice coordinate, 0..11879 = combination (0..494) * 24 +
// permutation of the four slice edges (0..23). The slice part alone is
// the combination: which 4 of the 12 edge slots hold the slice edges.
function encodeFRtoBR(ep) {
  const pos = [];
  for (let s = 0; s < 12; s++) if (ep[s] >= 8) pos.push(s);
  const comb = combIndex(pos);
  const seq = pos.map((s) => ep[s] - 8);
  return comb * 24 + permIndex(seq);
}
function decodeFRtoBR(fr, slotOf) {
  // slotOf: slots of the slice edges FR FL BL BR (edges 8..11), in order.
  const comb = (fr / 24) | 0;
  const perm = fr % 24;
  const pos = combFromIndex(comb, [0, 0, 0, 0]);
  const ord = permFromIndex(perm, 4, [0, 0, 0, 0]);
  for (let i = 0; i < 4; i++) slotOf[ord[i]] = pos[i];
  return slotOf;
}
// Corner permutation, Lehmer index. 0..40319.
function encodeCornerPerm(cp) {
  return permIndex(cp);
}
// Permutation of the eight non-slice edges over the eight non-slice slots
// (slots 0..7), Lehmer index over the edge list 0..7. 0..40319.
function encodeEdgePerm8(ep) {
  const seq = [];
  for (let s = 0; s < 8; s++) seq.push(ep[s]);
  return permIndex(seq);
}
// coordA: slots of the edges UR UF UL UB (0..3), in that order. 0..11879.
// coordB: slots of the edges DR DF DL (4..6), in that order. 0..1319.
function encodeCoordA(ep) {
  const s = [];
  for (let e = 0; e < 4; e++) s.push(ep.indexOf(e));
  return slots4Index(s);
}
function encodeCoordB(ep) {
  const s = [];
  for (let e = 4; e < 7; e++) s.push(ep.indexOf(e));
  return slots3Index(s);
}

// All coordinates of a cubie cube at once.
function encodeAll(cube) {
  return {
    twist: encodeTwist(cube.co),
    flip: encodeFlip(cube.eo),
    fr: encodeFRtoBR(cube.ep),
    cornerPerm: encodeCornerPerm(cube.cp),
    edgePerm: encodeEdgePerm8(cube.ep),
    coordA: encodeCoordA(cube.ep),
    coordB: encodeCoordB(cube.ep),
    parity: permParity(cube.cp),
  };
}
// The edge permutation (of the eight non-slice edges) rebuilt from coordA,
// coordB and the slice combination: coordA names the slots of UR UF UL UB,
// coordB the slots of DR DF DL, and DB sits in the last free non-slice
// slot. Used once per G1 state, when phase 2 starts.
function edgePermFromAB(a, b, sliceComb) {
  const slotsA = slotsFromIndex(a, 4, [0, 0, 0, 0]);
  const slotsB = slotsFromIndex(b, 3, [0, 0, 0, 0]);
  const slicePos = combFromIndex(sliceComb, [0, 0, 0, 0]);
  const edgeAt = new Array(12).fill(-1);
  for (let i = 0; i < 4; i++) edgeAt[slotsA[i]] = i;
  for (let i = 0; i < 3; i++) edgeAt[slotsB[i]] = 4 + i;
  const isSlice = new Array(12).fill(false);
  for (const s of slicePos) isSlice[s] = true;
  let freeSlot = -1;
  for (let s = 0; s < 8; s++) if (!isSlice[s] && edgeAt[s] === -1) freeSlot = s;
  edgeAt[freeSlot] = 7; // DB, the one non-slice edge neither coordinate names
  const seq = [];
  for (let s = 0; s < 8; s++) seq.push(edgeAt[s]);
  return permIndex(seq);
}

// ---------------------------------------------------------------------------
// Move tables. Every table is built at run time by decoding a coordinate,
// applying a face turn, and re-encoding — nothing is shipped as data.
// ---------------------------------------------------------------------------

// destE[f][s]: the slot an edge at slot s moves to under a clockwise
// quarter turn of face f. destC likewise for corners.
const destE = [];
const destC = [];
for (let f = 0; f < 6; f++) {
  const de = new Array(12);
  const dc = new Array(8);
  for (let to = 0; to < 12; to++) de[TURNS[f].ep[to]] = to;
  for (let to = 0; to < 8; to++) dc[TURNS[f].cp[to]] = to;
  destE.push(de);
  destC.push(dc);
}

// One quarter turn of a face applied to a fragment (returns a new array).
function turnedCo(co, face) {
  const t = TURNS[face];
  const out = new Array(8);
  for (let to = 0; to < 8; to++) out[to] = (co[t.cp[to]] + t.co[to]) % 3;
  return out;
}
function turnedEo(eo, face) {
  const t = TURNS[face];
  const out = new Array(12);
  for (let to = 0; to < 12; to++) out[to] = (eo[t.ep[to]] + t.eo[to]) % 2;
  return out;
}
function turnedCp(cp, face) {
  const t = TURNS[face];
  const out = new Array(8);
  for (let to = 0; to < 8; to++) out[to] = cp[t.cp[to]];
  return out;
}
// The FRtoBR value of a slice-edge slot assignment (slots of FR FL BL BR).
function encodeSlots(slotOf) {
  const order = [0, 1, 2, 3].sort((x, y) => slotOf[x] - slotOf[y]);
  const pos = order.map((e) => slotOf[e]);
  return combIndex(pos) * 24 + permIndex(order);
}

const twistMove = new Int32Array(2187 * 18);
const flipMove = new Int32Array(2048 * 18);
const frMove = new Int32Array(11880 * 18);
const cpMove = new Int32Array(40320 * 18);
const coordAMove = new Int32Array(11880 * 18);
const coordBMove = new Int32Array(1320 * 18);
const cpMove2 = new Int32Array(40320 * 10);
const epMove2 = new Int32Array(40320 * 10);
const spMove2 = new Int32Array(24 * 10);
const sliceMove = new Int32Array(495 * 18);
// odd2[mi]: 1 when phase-2 move mi is a quarter turn (odd permutation).
const odd2 = new Int8Array(10);

// The ep table of a whole move (a face turned power+1 quarter turns),
// composed first: epC[to] is the slot whose edge ends up at slot `to`.
// Applying the quarter turns one at a time would pass through states
// outside G1, where the slice partition does not hold.
function composedEp(face, times) {
  const t = TURNS[face];
  let epC = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  for (let k = 0; k < times; k++) {
    const next = new Array(12);
    for (let to = 0; to < 12; to++) next[to] = epC[t.ep[to]];
    epC = next;
  }
  return epC;
}

function buildMoveTables() {
  for (let t = 0; t < 2187; t++) {
    const co = decodeTwist(t, new Array(8));
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      let cur = co;
      for (let k = 0; k <= m % 3; k++) cur = turnedCo(cur, face);
      twistMove[t * 18 + m] = encodeTwist(cur);
    }
  }
  for (let f = 0; f < 2048; f++) {
    const eo = decodeFlip(f, new Array(12));
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      let cur = eo;
      for (let k = 0; k <= m % 3; k++) cur = turnedEo(cur, face);
      flipMove[f * 18 + m] = encodeFlip(cur);
    }
  }
  for (let fr = 0; fr < 11880; fr++) {
    const slotOf = decodeFRtoBR(fr, [0, 0, 0, 0]);
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      let cur = slotOf;
      for (let k = 0; k <= m % 3; k++) {
        const de = destE[face];
        cur = [de[cur[0]], de[cur[1]], de[cur[2]], de[cur[3]]];
      }
      frMove[fr * 18 + m] = encodeSlots(cur);
    }
  }
  for (let p = 0; p < 40320; p++) {
    const cp = permFromIndex(p, 8, new Array(8));
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      let cur = cp;
      for (let k = 0; k <= m % 3; k++) cur = turnedCp(cur, face);
      cpMove[p * 18 + m] = permIndex(cur);
    }
  }
  for (let a = 0; a < 11880; a++) {
    const slots = slotsFromIndex(a, 4, [0, 0, 0, 0]);
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      let cur = slots;
      for (let k = 0; k <= m % 3; k++) {
        const de = destE[face];
        cur = [de[cur[0]], de[cur[1]], de[cur[2]], de[cur[3]]];
      }
      coordAMove[a * 18 + m] = slots4Index(cur);
    }
  }
  for (let b = 0; b < 1320; b++) {
    const slots = slotsFromIndex(b, 3, [0, 0, 0, 0]);
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      let cur = slots;
      for (let k = 0; k <= m % 3; k++) {
        const de = destE[face];
        cur = [de[cur[0]], de[cur[1]], de[cur[2]]];
      }
      coordBMove[b * 18 + m] = slots3Index(cur);
    }
  }
  // Phase-2 tables: the corner table is the phase-1 table restricted to
  // the ten G1 moves (corners have no slice partition, so quarter turns
  // compose cleanly). The edge and slice tables cannot be built by applying
  // quarter turns one at a time: an intermediate quarter turn of R, L, F or
  // B leaves G1 (a slice edge lands in a non-slice slot), so the tables are
  // built from each whole move, composed first.
  for (let p = 0; p < 40320; p++) {
    for (let mi = 0; mi < 10; mi++) cpMove2[p * 10 + mi] = cpMove[p * 18 + P2_MOVES[mi]];
  }
  const p2Ep = P2_MOVES.map((m) => composedEp((m / 3) | 0, (m % 3) + 1));
  for (let e = 0; e < 40320; e++) {
    const ep8 = permFromIndex(e, 8, new Array(8));
    for (let mi = 0; mi < 10; mi++) {
      const epC = p2Ep[mi];
      const next = new Array(8);
      for (let to = 0; to < 8; to++) next[to] = ep8[epC[to]];
      epMove2[e * 10 + mi] = permIndex(next);
    }
  }
  for (let sp = 0; sp < 24; sp++) {
    const ord = permFromIndex(sp, 4, [0, 0, 0, 0]);
    for (let mi = 0; mi < 10; mi++) {
      const epC = p2Ep[mi];
      const next = new Array(4);
      for (let i = 0; i < 4; i++) next[i] = ord[SLICE_EDGES.indexOf(epC[SLICE_EDGES[i]])];
      spMove2[sp * 10 + mi] = permIndex(next);
    }
  }
  for (let s = 0; s < 495; s++) {
    for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = (frMove[s * 24 * 18 + m] / 24) | 0;
  }
  for (let mi = 0; mi < 10; mi++) odd2[mi] = (P2_MOVES[mi] % 3 !== 1) ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Pruning tables. BFS from the solved coordinate over the allowed moves;
// a table entry is the exact distance in the projected graph, hence an
// admissible lower bound for the real search. 255 means unvisited.
// ---------------------------------------------------------------------------

const pruneSliceTwist = new Uint8Array(495 * 2187);
const pruneSliceFlip = new Uint8Array(495 * 2048);
const pruneCorner2 = new Uint8Array(24 * 40320 * 2);
const pruneEdge2 = new Uint8Array(24 * 40320 * 2);

// The slice combination of the solved cube: the slice edges sit in slots
// 8..11, and combIndex([8, 9, 10, 11]) = 8 + 36 + 120 + 330 = 494. G1 is
// the set of states with twist 0, flip 0 and slice combination 494 (the
// slice permutation may be anything). The solved FRtoBR value is 494*24.
const SOLVED_SLICE = 494;
const SOLVED_FR = SOLVED_SLICE * 24;

function bfsPhase1(out, coordSize, coordMove) {
  out.fill(255);
  const queue = new Int32Array(out.length);
  let head = 0;
  let tail = 0;
  // BFS starts at the solved state, so each entry is the distance to G1
  // in the projected graph — an admissible heuristic for phase 1.
  const start = SOLVED_SLICE * coordSize;
  out[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const d = out[cur];
    const s = (cur / coordSize) | 0;
    const t = cur % coordSize;
    const sBase = s * 18;
    const tBase = t * 18;
    for (let m = 0; m < 18; m++) {
      const ni = sliceMove[sBase + m] * coordSize + coordMove[tBase + m];
      if (out[ni] === 255) {
        out[ni] = d + 1;
        queue[tail++] = ni;
      }
    }
  }
}

function bfsPhase2(out, permMove) {
  out.fill(255);
  const queue = new Int32Array(out.length);
  let head = 0;
  let tail = 0;
  out[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const d = out[cur];
    const par = cur & 1;
    const tmp = cur >> 1;
    const perm = tmp % 40320;
    const sp = (tmp / 40320) | 0;
    const spBase = sp * 10;
    const permBase = perm * 10;
    for (let mi = 0; mi < 10; mi++) {
      const ni = (spMove2[spBase + mi] * 40320 + permMove[permBase + mi]) * 2 + (par ^ odd2[mi]);
      if (out[ni] === 255) {
        out[ni] = d + 1;
        queue[tail++] = ni;
      }
    }
  }
}

function buildPruneTables() {
  bfsPhase1(pruneSliceTwist, 2187, twistMove);
  bfsPhase1(pruneSliceFlip, 2048, flipMove);
  bfsPhase2(pruneCorner2, cpMove2);
  bfsPhase2(pruneEdge2, epMove2);
}

// TwistFlip (tier 2): the combined twist x flip distance table, 2187 x
// 2048 = 4,478,976 bytes as a Uint8Array, BFS-built at run time over the
// 18 moves. It is the third phase-1 bound: the phase-1 heuristic becomes
// max(sliceTwist, sliceFlip, twistFlip). Built only when enabled.
const pruneTwistFlip = new Uint8Array(2187 * 2048);
function buildTwistFlip() {
  pruneTwistFlip.fill(255);
  const queue = new Int32Array(2187 * 2048);
  let head = 0;
  let tail = 0;
  pruneTwistFlip[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const d = pruneTwistFlip[cur];
    const tw = (cur / 2048) | 0;
    const fl = cur % 2048;
    const twBase = tw * 18;
    const flBase = fl * 18;
    for (let m = 0; m < 18; m++) {
      const ni = twistMove[twBase + m] * 2048 + flipMove[flBase + m];
      if (pruneTwistFlip[ni] === 255) {
        pruneTwistFlip[ni] = d + 1;
        queue[tail++] = ni;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Search. Deterministic two-phase IDA*: a fixed node budget per cube, never
// a wall-clock cutoff. The search improves the best solution found while
// nodes remain (first:false semantics); a sentinel exception unwinds the
// recursion when the budget is spent.
// ---------------------------------------------------------------------------

const BUDGET_EXCEEDED = Symbol('budget-exceeded');

// Adopted tier-2 configuration (measured, see README.md):
//   TwistFlip third phase-1 bound + inverse-cube search, 8M nodes per
//   search. Practice 692,912 (was 658,015 tier-1); generated sets mean
//   703,613 (was 660,832); worst whole-set wall 15.5 s of the 60 s cap.
// The flags below only exist so the experiments stay re-runnable; with no
// such variables set, the entry runs exactly the adopted configuration.
const CFG = {
  budget: Number(process.env.RBK_BUDGET || 8000000),
  invBudget: Number(process.env.RBK_INV_BUDGET || process.env.RBK_BUDGET || 8000000),
  inverse: process.env.RBK_INVERSE !== '0',
  twistFlip: process.env.RBK_TWISTFLIP !== '0',
};

// Multi-axis experiment config (off by default: exactly the adopted E8).
// mode: off | equal | long | all
//   equal: every orientation (6, or 3 when rots=1) gets `budget` nodes per
//     search (forward and inverse alike) — the total is split evenly.
//   long: E8 first (forward + inverse on the identity orientation), then
//     the rotated orientations only for cubes whose E8 answer is at least
//     `threshold` moves long, each rotated search capped at the best length.
//   all: E8 first, then the rotated orientations for every cube.
const AXIS_CFG = {
  mode: process.env.RBK_AXIS_MODE || 'all',
  budget: Number(process.env.RBK_AXIS_BUDGET || 2000000),
  threshold: Number(process.env.RBK_AXIS_THRESHOLD || 20),
  rots: Number(process.env.RBK_AXIS_ROTS || 0), // 0 = auto (equal: 2, long/all: 1)
};

// The inverse of a cubie cube: the cubie at position i moves back to
// position cp[i] (resp. ep[i]); a corner's twist negates, an edge's flip
// is its own inverse.
function invertCube(cube) {
  const inv = solvedCube();
  for (let i = 0; i < 8; i++) {
    inv.cp[cube.cp[i]] = i;
    inv.co[cube.cp[i]] = (3 - cube.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[cube.ep[i]] = i;
    inv.eo[cube.ep[i]] = cube.eo[i];
  }
  return inv;
}
// The inverse of a move sequence: reverse the order, invert each move
// (a quarter turn flips direction, a half turn is its own inverse).
function invertMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    out[i] = ((m / 3) | 0) * 3 + (m % 3 === 1 ? 1 : 2 - (m % 3));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Whole-cube rotations (multi-axis experiment). A rotation is a 3x3 matrix
// over {0, +/-1} with determinant +1, acting on 3D coordinates
// (x: R=+1, y: U=+1, z: F=+1). The rotation as a cubie cube is built by
// permuting the solved cube's facelets by the matrix and reading the result
// back through fromFacelets; applying it to a cube uses the same multiply
// convention as a face turn (the kit's own Cube.cornerMultiply does the
// same). A move in the rotated frame maps back to the original frame by
// the inverse face map: the face that the rotation sends to U is the face
// whose turn the rotated U-turn is.
// ---------------------------------------------------------------------------

// Geometry of one face: its outward normal, and the "up" and "right"
// directions of the face as seen from outside (the code's facelet
// numbering is row-major in that view, top row first).
const FACE_GEOM = {
  U: { n: [0, 1, 0], up: [0, 0, -1], right: [1, 0, 0] },
  R: { n: [1, 0, 0], up: [0, 1, 0], right: [0, 0, -1] },
  F: { n: [0, 0, 1], up: [0, 1, 0], right: [1, 0, 0] },
  D: { n: [0, -1, 0], up: [0, 0, 1], right: [1, 0, 0] },
  L: { n: [-1, 0, 0], up: [0, 1, 0], right: [0, 0, 1] },
  B: { n: [0, 0, -1], up: [0, 1, 0], right: [-1, 0, 0] },
};

// Position vector of facelet (face, n 1..9), scaled by 3.
function faceletVec(face, n) {
  const g = FACE_GEOM[face];
  const row = ((n - 1) / 3) | 0;
  const col = (n - 1) % 3;
  return [
    3 * g.n[0] + (col - 1) * g.right[0] + (1 - row) * g.up[0],
    3 * g.n[1] + (col - 1) * g.right[1] + (1 - row) * g.up[1],
    3 * g.n[2] + (col - 1) * g.right[2] + (1 - row) * g.up[2],
  ];
}
const FACELET_BY_POS = new Map();
for (let fi = 0; fi < 6; fi++) {
  for (let n = 1; n <= 9; n++) {
    FACELET_BY_POS.set(faceletVec(FACES[fi], n).join(','), fi * 9 + n - 1);
  }
}
function applyMat(mat, v) {
  return [
    mat[0][0] * v[0] + mat[0][1] * v[1] + mat[0][2] * v[2],
    mat[1][0] * v[0] + mat[1][1] * v[1] + mat[1][2] * v[2],
    mat[2][0] * v[0] + mat[2][1] * v[1] + mat[2][2] * v[2],
  ];
}

// The rotation as a cubie cube, plus its face map (face index -> face
// index under the rotation) and the inverse face map. Built directly from
// the geometry: a rigid rotation permutes the corner/edge positions and
// adds a fixed orientation change to each. (It cannot go through
// fromFacelets: a rotated solved cube has the "wrong" colours on the
// centres, because the centres move with the rotation while a cube state
// keeps them fixed.)
function rotationFromMatrix(mat) {
  // 3D coordinates of the corner/edge positions, in the code's order.
  const cornerPos = [[1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1], [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1]];
  const edgePos = [[1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1], [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1], [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1]];
  const cornerAt = new Map(cornerPos.map((p, i) => [p.join(','), i]));
  const edgeAt = new Map(edgePos.map((p, i) => [p.join(','), i]));
  // Where each facelet ends up: the facelet at position v moves to M*v.
  const faceletPos = [];
  for (let fi = 0; fi < 6; fi++) {
    for (let n = 1; n <= 9; n++) faceletPos[fi * 9 + n - 1] = faceletVec(FACES[fi], n);
  }
  const movedFacelet = faceletPos.map((v) => {
    const j = FACELET_BY_POS.get(applyMat(mat, v).join(','));
    if (j === undefined) throw new Error('rotation maps a facelet off the cube');
    return j;
  });
  const state = solvedCube();
  for (let p = 0; p < 8; p++) {
    const q = cornerAt.get(applyMat(mat, cornerPos[p]).join(','));
    if (q === undefined) throw new Error('rotation maps a corner off the cube');
    state.cp[q] = p;
    // The orientation change: the corner's U/D-coloured facelet is
    // CORNER_FACELET[p][0] (orientation 0); after the rotation it sits at
    // movedFacelet[...], and its index in CORNER_FACELET[q] is the twist.
    state.co[q] = CORNER_FACELET[q].indexOf(movedFacelet[CORNER_FACELET[p][0]]);
  }
  for (let p = 0; p < 12; p++) {
    const q = edgeAt.get(applyMat(mat, edgePos[p]).join(','));
    if (q === undefined) throw new Error('rotation maps an edge off the cube');
    state.ep[q] = p;
    state.eo[q] = EDGE_FACELET[q].indexOf(movedFacelet[EDGE_FACELET[p][0]]);
  }
  // Face map: the face whose normal is n goes to the face whose normal is M*n.
  const faceMap = new Array(6);
  for (let fi = 0; fi < 6; fi++) {
    const w = applyMat(mat, FACE_GEOM[FACES[fi]].n);
    faceMap[fi] = FACES.indexOf(
      Object.keys(FACE_GEOM).find((f) => FACE_GEOM[f].n.join(',') === w.join(',')),
    );
  }
  const invFaceMap = new Array(6);
  for (let fi = 0; fi < 6; fi++) invFaceMap[faceMap[fi]] = fi;
  return { state, faceMap, invFaceMap };
}

// The six orientations: 3 axes x 2 rotations. Index 0 is the identity
// (the U/D axis as-is); index 1 is the same axis rotated 180 degrees
// about U (same G1, different search order and coordinate labelling);
// indices 2/3 put R/L on top (the R/L axis), 4/5 put F/B on top.
const ROTATION_MATS = [
  [[1, 0, 0], [0, 1, 0], [0, 0, 1]],     // identity — U/D axis
  [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],   // 180° about U — U/D axis, flipped
  [[0, -1, 0], [1, 0, 0], [0, 0, 1]],    // R on top — R/L axis
  [[0, 1, 0], [-1, 0, 0], [0, 0, 1]],    // L on top — R/L axis
  [[1, 0, 0], [0, 0, 1], [0, -1, 0]],    // F on top — F/B axis
  [[1, 0, 0], [0, 0, -1], [0, 1, 0]],    // B on top — F/B axis
];
let ROTATIONS = null;
function getRotations() {
  if (ROTATIONS !== null) return ROTATIONS;
  ROTATIONS = ROTATION_MATS.map((m) => rotationFromMatrix(m));
  return ROTATIONS;
}

// The product X ∘ Y of two cubie cubes (Y applied first, as a function):
// the cubie now at `to` is the one Y brings there, taken from X. This is
// the same multiply the face turns use (turnFace), generalised to any
// cubie cube — including whole-cube rotations, which are not face turns.
function multiplyCube(x, y) {
  const out = solvedCube();
  for (let to = 0; to < 8; to++) {
    out.cp[to] = x.cp[y.cp[to]];
    out.co[to] = (x.co[y.cp[to]] + y.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    out.ep[to] = x.ep[y.ep[to]];
    out.eo[to] = (x.eo[y.ep[to]] + y.eo[to]) % 2;
  }
  return out;
}

// The cube viewed from a rotated frame: C* = P ∘ C ∘ P⁻¹, where P is the
// rotation as a cubie cube. Conjugation is a group automorphism, so C* is
// a reachable cube whenever C is, and it maps the rotation's axis onto
// the standard U/D axis: the standard two-phase search on C* explores
// the G1 subgroup of that axis. (A plain right multiplication C ∘ P does
// NOT do this — it is not even a reachable cube for the 90° rotations,
// whose corner/edge parities disagree — and its solutions do not map
// back. Conjugation is the correct transformation.)
function conjugateCube(cube, rot) {
  return multiplyCube(multiplyCube(rot.state, cube), invertCube(rot.state));
}

// A move sequence from the rotated frame back to the original frame: a
// turn of face f in the rotated frame is the turn of the face the inverse
// rotation sends f to, same power.
function mapMovesBack(moves, invFaceMap) {
  return moves.map((m) => invFaceMap[(m / 3) | 0] * 3 + (m % 3));
}
// The forward map (original frame -> rotated frame), for the equivariance
// test: a turn of face f is the turn of the face the rotation sends f to.
function mapMovesFwd(moves, faceMap) {
  return moves.map((m) => faceMap[(m / 3) | 0] * 3 + (m % 3));
}

// Mutable search state, reset per cube by solveCube.
let nodeCount = 0;
let nodeLimit = 20000000;
let best = null; // array of move numbers
let bestLen = 23;
// Path arrays, reused across the recursion.
const p1Path = new Int8Array(23);
const p2Path = new Int8Array(23);

function countNode() {
  nodeCount++;
  if (nodeCount > nodeLimit) throw BUDGET_EXCEEDED;
}

function phase2Dfs(depth, target, cp, ep, sp, par, lastFace) {
  countNode();
  if (cp === 0 && ep === 0 && sp === 0 && par === 0) return true;
  if (depth === target) return false;
  const h = Math.max(
    pruneCorner2[(sp * 40320 + cp) * 2 + par],
    pruneEdge2[(sp * 40320 + ep) * 2 + par],
  );
  if (depth + h > target) return false;
  const cpBase = cp * 10;
  const epBase = ep * 10;
  const spBase = sp * 10;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2_MOVES[mi];
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    // In phase 2, opposite faces are U and D only, and U must come first.
    if (lastFace === 0 && face === 3) continue;
    p2Path[depth] = m;
    if (phase2Dfs(
      depth + 1, target,
      cpMove2[cpBase + mi], epMove2[epBase + mi], spMove2[spBase + mi],
      par ^ odd2[mi], face,
    )) return true;
  }
  return false;
}

// Called when the phase-1 position is in G1 (twist, flip and slice all 0):
// find the shortest phase-2 completion and, if it improves the best total
// length, record it.
function runPhase2(d1, cp, edgePerm, sp, par, lastFace) {
  const d2max = bestLen - 1 - d1;
  if (d2max < 0) return;
  const h2 = Math.max(
    pruneCorner2[(sp * 40320 + cp) * 2 + par],
    pruneEdge2[(sp * 40320 + edgePerm) * 2 + par],
  );
  if (h2 > d2max) return;
  for (let d2 = h2; d2 <= d2max; d2++) {
    if (phase2Dfs(0, d2, cp, edgePerm, sp, par, lastFace)) {
      best = new Array(d1 + d2);
      for (let i = 0; i < d1; i++) best[i] = p1Path[i];
      for (let i = 0; i < d2; i++) best[d1 + i] = p2Path[i];
      bestLen = d1 + d2;
      return;
    }
  }
}

function phase1Dfs(depth, target, twist, flip, fr, cp, a, b, par, lastFace) {
  countNode();
  const slice = (fr / 24) | 0;
  let h = Math.max(pruneSliceTwist[slice * 2187 + twist], pruneSliceFlip[slice * 2048 + flip]);
  if (CFG.twistFlip) h = Math.max(h, pruneTwistFlip[twist * 2048 + flip]);
  if (depth + h > target) return;
  if (h === 0) {
    // In G1: twist 0, flip 0, slice combination 494 (slice edges home).
    // The slice permutation itself may be anything.
    const sp = fr % 24;
    const edgePerm = edgePermFromAB(a, b, slice);
    runPhase2(depth, cp, edgePerm, sp, par, lastFace);
    return;
  }
  const twBase = twist * 18;
  const flBase = flip * 18;
  const frBase = fr * 18;
  const cpBase = cp * 18;
  const aBase = a * 18;
  const bBase = b * 18;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    // Opposite faces only in the canonical order (lower face first).
    if (lastFace !== -1 && face === (lastFace + 3) % 6 && face < lastFace) continue;
    p1Path[depth] = m;
    phase1Dfs(
      depth + 1, target,
      twistMove[twBase + m], flipMove[flBase + m], frMove[frBase + m],
      cpMove[cpBase + m], coordAMove[aBase + m], coordBMove[bBase + m],
      par ^ ((m % 3) !== 1 ? 1 : 0), face,
    );
  }
}

// The phase-1 lower bound for an encoded cube.
function phase1Heuristic(c) {
  const slice = (c.fr / 24) | 0;
  let h = Math.max(
    pruneSliceTwist[slice * 2187 + c.twist],
    pruneSliceFlip[slice * 2048 + c.flip],
  );
  if (CFG.twistFlip) h = Math.max(h, pruneTwistFlip[c.twist * 2048 + c.flip]);
  return h;
}

// Run the two-phase search on one encoded cube with a fixed node budget.
// Returns the best solution found (an array of move numbers) or null.
// maxLen caps the accepted length (a solution must be strictly shorter);
// stopAtFirst stops at the first solution found (the fallback's behaviour).
function runSearch(c, limit, stopAtFirst, maxLen) {
  nodeCount = 0;
  nodeLimit = limit;
  best = null;
  bestLen = maxLen === undefined ? 23 : maxLen;
  const h0 = phase1Heuristic(c);
  try {
    for (let d1 = h0; d1 < bestLen; d1++) {
      phase1Dfs(0, d1, c.twist, c.flip, c.fr, c.cornerPerm, c.coordA, c.coordB, c.parity, -1);
      if (stopAtFirst && best !== null) break;
    }
  } catch (e) {
    if (e !== BUDGET_EXCEEDED) throw e;
  }
  return best;
}

// Solve one orientation (one rotated view of the cube): forward search,
// then the inverse search, both capped so only a solution strictly shorter
// than `cap` can win. Returns the best solution in the ORIGINAL frame,
// or null when neither search found one.
function solveOrientation(cube, rot, fwdBudget, invBudget, cap) {
  const rc = conjugateCube(cube, rot);
  const c = encodeAll(rc);
  const fwd = runSearch(c, fwdBudget, false, cap);
  let best = fwd;
  if (!CFG.inverse) return best === null ? null : mapMovesFwd(best, rot.faceMap);
  const bestLen = fwd !== null ? fwd.length : cap;
  const ci = encodeAll(invertCube(rc));
  const inv = runSearch(ci, invBudget, false, bestLen);
  if (inv !== null) {
    const back = invertMoves(inv);
    if (best === null || back.length < best.length) best = back;
  }
  if (best === null) return null;
  // Map the solution back: S = P⁻¹ ∘ S* ∘ P, so each move of S* maps
  // through P⁻¹'s face map, which is the rotation's (forward) face map.
  return mapMovesFwd(best, rot.faceMap);
}

// Solve one cube. Returns an array of move numbers, always non-null.
function solveCube(facelets) {
  const cube = fromFacelets(facelets);
  const c = encodeAll(cube);
  if (c.twist === 0 && c.flip === 0 && c.fr === SOLVED_FR && c.cornerPerm === 0 && c.edgePerm === 0 && c.parity === 0) {
    return [];
  }
  const mode = AXIS_CFG.mode;
  const rots = getRotations();
  if (mode === 'equal') {
    // Every orientation gets the same per-search budget; the cap tightens
    // as better solutions are found, so later orientations only spend
    // nodes looking for something strictly shorter.
    const list = AXIS_CFG.rots === 1 ? [rots[0], rots[2], rots[4]] : rots;
    let bestSol = null;
    let cap = 23;
    for (const rot of list) {
      const sol = solveOrientation(cube, rot, AXIS_CFG.budget, AXIS_CFG.budget, cap);
      if (sol !== null && (bestSol === null || sol.length < bestSol.length)) {
        bestSol = sol;
        cap = sol.length;
      }
    }
    if (bestSol !== null) return bestSol;
  } else {
    // E8: forward + inverse on the identity orientation.
    let bestSol = solveOrientation(cube, rots[0], CFG.budget, CFG.invBudget, 23);
    if (mode === 'long' || mode === 'all') {
      const needAxes = mode === 'all' || bestSol === null || bestSol.length >= AXIS_CFG.threshold;
      if (needAxes) {
        const list = AXIS_CFG.rots === 2
          ? [rots[2], rots[3], rots[4], rots[5]]
          : [rots[2], rots[4]];
        let cap = bestSol !== null ? bestSol.length : 23;
        for (const rot of list) {
          const sol = solveOrientation(cube, rot, AXIS_CFG.budget, AXIS_CFG.budget, cap);
          if (sol !== null && (bestSol === null || sol.length < bestSol.length)) {
            bestSol = sol;
            cap = sol.length;
          }
        }
      }
    }
    if (bestSol !== null) return bestSol;
  }
  // Fallback: a fresh first-solution search with a larger fixed budget.
  const fb = runSearch(c, 50000000, true);
  if (fb !== null) return fb;
  // Last resort: an empty move list keeps the output file well-formed.
  return [];
}

// ---------------------------------------------------------------------------
// Entry point. Reads one cube per input directory, writes one solution per
// output directory. Environment overrides follow the kit baseline's names.
// ---------------------------------------------------------------------------

function main() {
  const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  buildMoveTables();
  buildPruneTables();
  if (CFG.twistFlip) buildTwistFlip();
  const ids = readdirSync(inputDir).sort();
  for (const id of ids) {
    const cubePath = join(inputDir, id, 'cube.txt');
    let solution = [];
    try {
      const facelets = readFileSync(cubePath, 'utf8').trim();
      solution = solveCube(facelets);
    } catch (e) {
      console.error(`cube ${id}: ${e instanceof Error ? e.message : e}`);
      solution = [];
    }
    const outDir = join(outputDir, id);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'solution.txt'), solution.map(moveName).join(' ') + '\n');
  }
}

export {
  buildMoveTables, buildPruneTables, buildTwistFlip, solveCube, runSearch, main,
  invertCube, invertMoves, phase1Heuristic, solveOrientation,
  getRotations, multiplyCube, conjugateCube, mapMovesBack, mapMovesFwd, ROTATION_MATS,
  encodeAll, encodeTwist, decodeTwist, encodeFlip, decodeFlip,
  encodeFRtoBR, decodeFRtoBR, encodeCornerPerm, encodeEdgePerm8,
  encodeCoordA, encodeCoordB, edgePermFromAB, permIndex, permFromIndex,
  permParity, combIndex, combFromIndex, slots4Index, slots3Index, slotsFromIndex,
  twistMove, flipMove, frMove, cpMove, coordAMove, coordBMove,
  cpMove2, epMove2, spMove2, sliceMove,
  pruneSliceTwist, pruneSliceFlip, pruneTwistFlip, pruneCorner2, pruneEdge2,
  fromFacelets, toFacelets, applyMove, applyMoves, isSolved, solvedCube, moveName,
};

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
