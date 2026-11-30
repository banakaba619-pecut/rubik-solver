# Rubik's Cube Solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/banakaba619-pecut/rubik-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/banakaba619-pecut/rubik-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A clean-room Kociemba two-phase solver for the 3×3×3 cube, written for the
[make.fun bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129):
one program, `main.ts` (Node 22, standard library only, no dependencies, no
network), answers 10 scrambled cubes in a single run.

## How it works

- **Cubie model** — 8 corners + 12 edges, face turns as tables, facelet
  strings in Kociemba order (U R F D L B).
- **Coordinates** — twist (2,187), flip (2,048), FRtoBR (11,880), corner
  permutation (40,320), edge permutation (40,320), slice permutation (24)
  and parity (2), plus the edge-position coordinates that rebuild the
  phase-2 edge permutation without replaying the phase-1 path.
- **Pruning tables, all computed at run time by BFS** — slice×twist,
  slice×flip, and the two phase-2 tables (corner / edge × slice × parity).
  Nothing is shipped as data.
- **Two-phase IDA\*** — phase 1 searches into G1 = ⟨U, D, R², F², L², B²⟩,
  phase 2 finishes inside it. The search keeps improving the best solution
  found while nodes remain (`first: false` semantics), with a **fixed
  8,000,000-node budget per search** and a 50,000,000-node first-solution
  fallback, so a cube is never left unanswered.
- **Tier-2 improvements** — the phase-1 heuristic is the max of three
  admissible bounds: slice×twist, slice×flip, and a third **TwistFlip**
  table (twist × flip, 2,187 × 2,048 = 4,478,976 bytes, BFS-built at run
  time in ~0.7 s). Every cube is also solved from its **inverse** (same
  search, same budget, capped at the forward length so only a strictly
  shorter answer can win) and the shorter of the two answers is kept.
- **Deterministic by construction** — fixed node budgets only. No wall-clock
  cutoffs, no `Math.random()`: the two grading runs write byte-identical
  outputs.

## Verified results (local, kit's own scorer and checker)

| Set | Score / 1,000,000 | Lengths | Mean |
| --- | --- | --- | --- |
| Practice (kit) | **692,912** | 16, 17, 18, 21, 19, 19, 20, 19, 20, 20 | 18.9 |
| Generated set A | 740,351 | 19, 20, 17, 18, 19, 19, 17, 16, 19, 20 | 18.4 |
| Generated set B | 730,095 | 20, 20, 19, 15, 20, 18, 16, 20, 19, 17 | 18.4 |
| Generated set C | 701,480 | 20, 20, 19, 17, 20, 20, 19, 19, 20, 17 | 19.1 |
| Generated set D | 642,525 | 19, 19, 19, 20, 20, 20, 21, 18, 20, 21 | 19.7 |

Mean over the four generated sets: **703,613**. Every cube answered (50/50),
whole-set wall time ≈ 14–16 s (limit 60 s), and two full runs produce
byte-identical `solution.txt` files.

### What tier-2 bought (tier-1 numbers kept for comparison)

Tier 1 (single search, 20M nodes, two bounds) scored 658,015 on practice
(mean 19.6) and 660,832 across the generated sets (mean 19.78). Each
tier-2 piece was measured separately on practice + the same 40 generated
cubes: inverse search alone (10M+10M) 671,393 / 695,733; TwistFlip alone
(20M) 670,078 / 667,042; both at 10M+10M 692,912 / 705,020. The adopted
8M+8M configuration matches the 10M+10M practice score exactly (692,912)
at ~25% less wall time (worst set 15.5 s vs 20.3 s); 7M+7M drops to
686,184 / 701,352. A 20M+20M variant scores 696,556 on practice but takes
33.0 s — over the 30 s self-imposed whole-set target — so it was dropped.
Multi-axis G1 and total-length iteration were not attempted: at a fixed
total node budget they would weaken each search below the proven 8M level,
and the adopted configuration already meets every adoption criterion
(mean length down ≥ 0.3, zero nulls, whole-set time < 30 s).

## Run it

```sh
MAKEFUN_INPUT_DIR=./practice/input MAKEFUN_OUTPUT_DIR=./out node main.ts
```

It reads `/input/<id>/cube.txt` (or `MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `MAKEFUN_OUTPUT_DIR`), creating each output
directory, moves space-separated with a trailing newline.

<sub>Entered on [make.fun](https://make.fun/?ref=7w8kwxfd&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
