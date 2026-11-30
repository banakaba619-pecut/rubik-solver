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
  2,000,000-node budget per search** and a 50,000,000-node first-solution
  fallback, so a cube is never left unanswered.
- **Tier-2 improvements** — the phase-1 heuristic is the max of three
  admissible bounds: slice×twist, slice×flip, and a third **TwistFlip**
  table (twist × flip, 2,187 × 2,048 = 4,478,976 bytes, BFS-built at run
  time in ~0.7 s). Every cube is also solved from its **inverse** (same
  search, same budget, capped at the forward length so only a strictly
  shorter answer can win) and the shorter of the two answers is kept.
- **Multi-axis G1** — every cube is solved from three whole-cube
  orientations (identity, R-on-top, F-on-top): the input cube is conjugated
  by the rotation (C\* = P ∘ C ∘ P⁻¹, a group automorphism, so the
  re-rooted cube is always reachable), searched with the unchanged
  axis-relative tables, and the solution mapped back through the rotation's
  face map. The shortest of the six searches (3 orientations ×
  forward/inverse) wins. The three "flipped" labelings of the same axes were
  measured and add nothing, so they are not run. (A naive right-multiplied
  rotation is wrong — it moves the centres and produces unreachable cubes;
  conjugation is the correct transform, verified on 300 random scrambles × 5
  rotations with the kit's own checker, 150/150 mapped solutions valid.)
- **Deterministic by construction** — fixed node budgets only. No wall-clock
  cutoffs, no `Math.random()`: the two grading runs write byte-identical
  outputs.

## Verified results (local, kit's own scorer and checker)

| Set | Score / 1,000,000 | Lengths | Mean |
| --- | --- | --- | --- |
| Practice (kit) | **727,974** | 16, 17, 18, 20, 17, 19, 20, 19, 20, 17 | 18.3 |
| Generated set A | 803,627 | 19, 18, 17, 18, 18, 15, 15, 16, 19, 20 | 17.5 |
| Generated set B | 758,522 | 20, 20, 19, 15, 18, 17, 16, 19, 18, 17 | 17.9 |
| Generated set C | 715,537 | 19, 20, 19, 17, 19, 20, 18, 19, 20, 17 | 18.8 |
| Generated set D | 674,176 | 19, 19, 19, 19, 20, 18, 19, 18, 19, 20 | 19.0 |
| Generated set E | 774,272 | 18, 20, 16, 20, 17, 18, 19, 19, 14, 18 | 17.9 |
| Generated set F | 682,749 | 19, 20, 18, 19, 19, 19, 20, 18, 19, 18 | 18.9 |
| Generated set G | 731,212 | 19, 19, 16, 20, 19, 18, 18, 20, 18, 19 | 18.6 |
| Generated set H | 746,861 | 19, 17, 19, 19, 17, 18, 19, 17, 18, 20 | 18.3 |
| Generated set I | 689,424 | 19, 20, 19, 18, 19, 19, 20, 19, 20, 19 | 19.2 |
| Generated set J | 754,721 | 14, 18, 19, 17, 18, 19, 20, 18, 19, 18 | 18.0 |

Mean over the ten generated sets: **733,111** (mean length 18.32). Every cube
answered (110/110), whole-set wall time ≈ 21–27 s (limit 60 s), and two full
runs produce byte-identical `solution.txt` files.

### What tier-2 bought (E8 numbers kept for comparison)

Tier 1 (single search, 20M nodes, two bounds) scored 658,015 on practice
(mean 19.6) and 660,832 across the generated sets (mean 19.78). Each
tier-2 piece was measured separately on practice + the same 40 generated
cubes: inverse search alone (10M+10M) 671,393 / 695,733; TwistFlip alone
(20M) 670,078 / 667,042; both at 10M+10M 692,912 / 705,020. The adopted
8M+8M configuration ("E8", the first submission) matches the 10M+10M
practice score exactly (692,912) at ~25% less wall time (worst set 15.5 s
vs 20.3 s); 7M+7M drops to 686,184 / 701,352. A 20M+20M variant scores
696,556 on practice but takes 33.0 s — over the 30 s self-imposed
whole-set target — so it was dropped.

Multi-axis G1 was then measured on practice + 100 generated cubes (sets
A–J, fresh seeds from the kit's own generator), four budget splits:

| Split | Practice | 10-set mean | Mean length (gen) | Worst wall |
| --- | --- | --- | --- | --- |
| E8 (1 orientation, 8M+8M) | 692,912 | 703,870 | 18.92 | 17.8 s |
| Equal, 12 searches × 1.33M | 715,552 | 728,898 | 18.50 | 17.1 s |
| Equal, 6 searches × 2.67M | 715,552 | — (a–d only: 738,306) | 18.30 (a–d) | 17.9 s |
| E8 + rotated for long cubes only, 2M | 713,840 | — (a–d only: 721,020) | 18.55 (a–d) | 21.3 s |
| **Adopted: 3 orientations × 2M (all cubes)** | **727,974** | **733,111** | **18.32** | **27.1 s** |
| Adopted variant, 3 orientations × 1M | 727,974 | 732,267 | 18.44 | 21.6 s |

The adopted split beats E8 by 35,062 on practice and 29,241 on the
10-set mean (mean length down 0.60 moves — twice the ≥ 0.3 adoption
threshold), with zero nulls and worst-set wall 27.1 s, inside the 30 s
target. The 1M variant matches it on practice but loses 844 on the
10-set mean, so the 2M version stands. Total-length iteration was not
attempted. One honest caveat: the adopted split's wall time (21–27 s,
vs E8's 14–18 s) leaves a ~2.2× margin to the 60 s hard limit on this
machine, and wall times vary ±3 s run to run under shared-CPU load — the
score gain was judged worth it.

## Run it

```sh
MAKEFUN_INPUT_DIR=./practice/input MAKEFUN_OUTPUT_DIR=./out node main.ts
```

It reads `/input/<id>/cube.txt` (or `MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `MAKEFUN_OUTPUT_DIR`), creating each output
directory, moves space-separated with a trailing newline.

<sub>Entered on [make.fun](https://make.fun/?ref=7w8kwxfd&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
