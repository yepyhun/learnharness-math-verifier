# Math Verifier for LearnHarness — Zero-Dependency Pure AST Math & Physics Verification Engine

**Eliminate LLM arithmetic, calculus, statistics, and unit-conversion hallucinations in STEM tutoring — without `eval()`, Python sandboxes, or runtime dependencies.**

[![Version](https://img.shields.io/badge/version-1.2.0-blue.svg)](./manifest.json)
[![Tests](https://img.shields.io/badge/tests-50%20passing-brightgreen.svg)](#development--verification)
[![Runtime Dependencies](https://img.shields.io/badge/runtime%20deps-0-success.svg)](./package.json)
[![LearnHarness](https://img.shields.io/badge/LearnHarness-v0.7.0%2B-purple.svg)](https://github.com/yepyhun/learnharness-math-verifier)
[![License: MPL-2.0](https://img.shields.io/badge/license-MPL--2.0-orange.svg)](./LICENSE)

Math Verifier equips LearnHarness `teacher` and `practice` AI agents with a deterministic **`math_calculate`** tool built from a hand-written recursive-descent AST engine, a 9-dimensional SI + angle dimensional unit converter (`toUnit: "SI"`), 21 CODATA 2022 physical constants, 34 built-in math & statistics functions, scale-invariant 1D root finding, and adaptive Gauss-Kronrod (G7-K15) numerical integration.

> [!NOTE]
> **Language Notice:** The plugin's UI card labels, error messages, and agent prompt instructions currently ship in **Hungarian** by default (`manifest.json` and `src/`). Because the codebase is compact and dependency-free, you can localize it to English (or any other language) in a single pass by asking your coding agent to translate the user-facing strings in `src/` and `manifest.json`, then rebuilding with `npm run build`.

---

## Why Math Verifier?

Large language models excel at explaining derivations and pedagogy, yet routinely slip on multi-step arithmetic, sign errors, unit conversions (`mmHg` to `Pa`, `rpm` to `rad/s`, `°C` to `K`), inverse trig, or numerical integrals. Heavy Python sandboxes add startup latency and security surface; naive JavaScript `eval()` is unsafe.

**Math Verifier acts as a deterministic hallucination firewall for STEM tutoring:**
- Every numerical check runs in-process in microseconds via a pure TypeScript recursive-descent AST evaluator with **zero `eval()`**, **zero `new Function()`**, **zero regexes in lexers**, and **zero runtime dependencies**.
- Agents are instructed to verify calculations, convert non-SI inputs before computing, respect dimensional mismatches instead of forcing invalid conversions, and pass explicit `vars` overrides whenever an exercise uses rounded textbook constants (e.g., `c = 3e8`, `g0 = 9.81`).
- Students see a compact, XSS-safe inline chat card with an expandable audit trail (constants used, overrides, SI dimension vector, conversion factor, solver residual, or quadrature error bound) — and an unmistakable amber warning banner if a solver or integral does not converge.

---

## At a Glance

| Capability | Specification (`v1.2.0`) |
| --- | --- |
| **Agent Tool** | `math_calculate` (parallel-safe, replay-safe; registered for `teacher` & `practice` agents) |
| **Calculation Modes** | `eval`, `convert_unit` (with `toUnit: "SI"`), `solve_root` (1D bisection), `integrate` (adaptive G7-K15) |
| **Math & Statistics Functions** | **34** built-ins: trig, `arcsin`/`arccos`/`arctan`, hyperbolic, log/exp, rounding, and variadic `sum`/`mean`/`var`/`stdev`/`pstdev` (up to 64 args) |
| **Physical Constants** | **21** SI & CODATA 2022 constants (`c`, `h`, `hbar`, `k_B`, `N_A`, `R`, `e_q`, `F`, `g0`, `eps0`, `mu0`, `sigma_SB`, `b_Wien`, `m_e`, `m_p`, `m_n`, `u_amu`, `k_C`, `mu_N`, `pi`, `e`) with `vars` override tracking |
| **Dimensional Unit Engine** | **9D SI + angle** vector (`[m, kg, s, A, K, mol, cd, rad, sr]`), 16 SI prefixes (`a`..`E`), 45 prefixable + 40 exact + 4 affine temperature units |
| **Precision & Formatting** | IEEE-754 double precision (`±(2^53 - 1)` exact integers), lossless round-trip decimal + 6-digit scientific summary (rounded summaries marked `≈`) |
| **Security & DoS Guards** | Zero `eval`/`Function`, zero regexes, prototype-pollution guards, strict AST/step/unit budgets, `< 5 ms` `AbortSignal` checks, zero `innerHTML` |
| **Runtime Footprint** | **0** npm runtime dependencies, **0** Node.js built-ins (verified automatically by `scripts/build.mjs`) |
| **Compatibility & License** | LearnHarness `v0.7.0+` (Plugin API `v1`) · `MPL-2.0` |

---

## Architecture

```mermaid
flowchart LR
    Agent["LearnHarness Agent (teacher / practice)"] --> Tool["math_calculate Tool (src/tool.ts)"]
    Tool --> Validate["Strict Schema & Guard Layer (prototype + budget checks)"]
    Validate --> AST["Pure Recursive-Descent AST Engine (src/ast-engine.ts)"]
    AST --> Eval["eval (34 functions + 21 CODATA 2022 constants)"]
    AST --> Units["convert_unit (9D SI + angle, src/unit-engine.ts)"]
    AST --> Root["solve_root (scale-invariant bisection + continuity check)"]
    AST --> Quad["integrate (adaptive Gauss-Kronrod G7-K15)"]
    Eval --> Card["Inline Chat Tool Card (src/tool-card.ts, zero innerHTML)"]
    Units --> Card
    Root --> Card
    Quad --> Card
```

---

## Detailed Feature Breakdown (`v1.2.0`)

### 1. Deterministic AST Expression Evaluator (`mode: "eval"`)
- Character-level `O(n)` lexer (0 regexes) + recursive-descent parser with right-associative exponentiation (`^`) and explicit multiplication (`*`).
- Returns both a lossless IEEE-754 round-trip decimal string and a 6-digit scientific notation summary (prefixed with `≈` whenever scientific rounding differs from the exact IEEE-754 double).
- Rejects numeric literal overflow/underflow, non-finite results, and prototype-pollution identifiers.

**Example — Photon Energy with CODATA 2022 Constants vs. Textbook Override:**
```json
// Exact SI / CODATA 2022 constants (h, c)
{ "mode": "eval", "expression": "h * c / (500e-9)" }
// -> 3.972891714297857e-19 (3.972892e-19) | constantsUsed: h, c

// Explicit textbook rounding override via vars
{ "mode": "eval", "expression": "h * c / (500e-9)", "vars": { "c": 3e8 } }
// -> 3.9756420899999997e-19 (≈ 3.975642e-19) | constantsUsed: h | varsUsed: c=300000000 (override)
```

### 2. 9D SI + Angle Dimensional Analysis & Unit Conversion (`mode: "convert_unit"`)
- Models every unit as an exact 9-dimensional vector `[m, kg, s, A, K, mol, cd, rad, sr]` paired with `{ scale, exp10 }` factor arithmetic to prevent cascading floating-point drift across SI prefixes.
- Supports **16 SI prefixes** (`a`, `f`, `p`, `n`, `u`/`µ`/`μ`, `m`, `c`, `d`, `da`, `h`, `k`, `M`, `G`, `T`, `P`, `E`), **45 prefixable units** (SI base/derived plus `L`, `eV`, `bar`, `cal`, `Wh`, `Ci`, `M`, `Osm`, `eq`, `Da`, `erg`, `dyn`, `P`, `rem`, etc.), **40 exact units** (`kg`, `t`, `u`/`amu`, `Å`/`Angstrom`, `mmHg`, `cmH2O`, `Torr`, `atm`, `psi`, `rpm`, `deg`, `arcmin`, `arcsec`, `AU`, `ppm`, `ppb`, etc.), and compound expressions (`*`, `·`, `⋅`, `/`, `^`, Unicode superscripts).
- **`toUnit: "SI"` canonical normalization** converts any expression directly into coherent SI base units and annotates recognized derived aliases (e.g., `Pa`, `J`, `W`, `N`).
- **Affine temperature support** (`°C`/`degC`, `°F`/`degF` <-> `K`) while rejecting invalid compound affine expressions (use `K` for temperature differences `ΔT`).
- **Strict ambiguity guards:** `rad` is strictly radian (never radiation dose), `C` is strictly coulomb (never Celsius), and `rpm` is angular velocity (`[rad·T⁻¹]`), never conflated with frequency `Hz` (`[T⁻¹]`).

**Examples — SI Normalization, Affine Temperature & Angular Velocity:**
```json
// Canonical SI normalization with derived alias
{ "mode": "convert_unit", "expression": "120", "fromUnit": "mmHg", "toUnit": "SI" }
// -> 15998.686489799999 kg·m⁻¹·s⁻² (Pa) | dim: [M·L⁻¹·T⁻²] | factor: ×133.322387415

// Affine temperature conversion
{ "mode": "convert_unit", "expression": "37", "fromUnit": "°C", "toUnit": "K" }
// -> 310.15 K (3.101500e+2) | dim: [Θ] | affine

// Angular velocity (distinct from Hz in 9D SI+angle space)
{ "mode": "convert_unit", "expression": "1500", "fromUnit": "rpm", "toUnit": "rad/s" }
// -> 157.07963267948963 rad/s (≈ 1.570796e+2) | dim: [rad·T⁻¹]
```

### 3. 34 Built-in Math & Variadic Statistics Functions
- **Arithmetic & Powers (12):** `sqrt`, `cbrt`, `abs`, `exp`, `ln`, `log10`, `log2`, `log(x, base)`, `pow(x, y)`, `floor`, `ceil`, `round`
- **Trigonometry & Inverse Trig (12):** `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `arcsin`, `arccos`, `arctan`, `atan2(y, x)`, `deg2rad`, `rad2deg`
- **Hyperbolic (3):** `sinh`, `cosh`, `tanh`
- **Variadic Aggregation & Statistics (7, up to 64 arguments):** `min(...)`, `max(...)`, `sum(...)`, `mean(...)`, `var(...)`, `stdev(...)`, `pstdev(...)` — implemented with overflow- and cancellation-safe Neumaier compensated summation and pre-scaled two-pass variance/standard deviation.

**Examples — Inverse Trig & Variadic Statistics:**
```json
{ "mode": "eval", "expression": "rad2deg(arcsin(0.5))" }
// -> 30.000000000000004 (3.000000e+1)

{ "mode": "eval", "expression": "mean(10.2, 10.4, 9.8, 10.6, 10.0)" }
// -> 10.2 (1.020000e+1)

{ "mode": "eval", "expression": "stdev(10.2, 10.4, 9.8, 10.6, 10.0)" }
// -> 0.31622776601683766 (≈ 3.162278e-1)
```

### 4. 21 SI & CODATA 2022 Constants
`pi`, `e`, `c`, `h`, `hbar`, `k_B`, `N_A`, `R`, `e_q`, `F`, `g0`, `eps0`, `mu0`, `sigma_SB`, `b_Wien`, `m_e`, `m_p`, `m_n`, `u_amu`, `k_C`, `mu_N`.

Every evaluation records which built-in constants were referenced (`constantsUsed`) and flags any explicit `vars` overrides (`overridesConstant: true`) so both the agent and the student can inspect exact values.

### 5. Scale-Invariant 1D Root Finder (`mode: "solve_root"`)
- Solves `f(x) = 0` on `[lower, upper]` via scale-invariant bisection with exact endpoint/midpoint detection and dual-window continuity verification (automatically rejecting jump discontinuities and poles as non-converged rather than returning bogus roots).
- Configurable `variable` (default `"x"`), `tolerance` (`1e-15`..`1e-1`, default `1e-12`), and `maxIterations` (`1`..`80`, default `80`).

```json
{ "mode": "solve_root", "expression": "x^3 - 2*x - 5", "variable": "x", "lower": 2, "upper": 3 }
// -> x = 2.0945514815423394 (≈ 2.094551e+0) | iterations: 42 | residual: 1.421e-13 | converged: true
```

### 6. Adaptive Gauss-Kronrod (G7-K15) Integration (`mode: "integrate"`)
- Numerically integrates `f(x)` over `[lower, upper]` with overflow-safe interval splitting, scale-invariant error estimation, and explicit convergence reporting.
- Configurable even panel-budget `steps` (`2`..`200`, default `100`, up to `max(3, steps / 2)` adaptive panels) and optional relative `tolerance` (`1e-15`..`1e-1`, default `1e-8`).

```json
{ "mode": "integrate", "expression": "exp(-x^2 / 2) / sqrt(2 * pi)", "variable": "x", "lower": -1, "upper": 1 }
// -> 0.682689492137086 (≈ 6.826895e-1) | panels: 3 | errorEstimate: 7.401e-17 | converged: true
```

### 7. Compact Inline Chat Tool Card
- Single-line result summary with a unit-conversion badge (`⇄`), visible amber warning banner on non-converged `solve_root`/`integrate` calls (no expansion required), and an expandable details panel showing dimensions, conversion factors, constants, overrides, residuals, or error bounds.
- Built exclusively with safe DOM APIs (zero `innerHTML`) and per-render `AbortController` listener cleanup.

---

## 30-Second Quick Start

```bash
# 1. Clone the repository
git clone https://github.com/yepyhun/learnharness-math-verifier.git
cd learnharness-math-verifier

# 2. Install dev dependencies & build the zero-dep bundle into dist/
npm install
npm run build
```

3. Copy the generated `dist/` folder into your LearnHarness plugins directory as `math-verifier/dist/` (or install it via LearnHarness's local plugin installer).
4. Enable **Math Verifier** in LearnHarness Settings.

---

## Development & Verification

```bash
npm install
npm run typecheck
npm run build
LEARNHARNESS_HOST_ROOT=/path/to/learnharness npm test
```

- `npm run build` runs `scripts/build.mjs`, which bundles `dist/main.js` and `dist/backend.cjs` and **fails the build** if any external npm package or Node.js built-in module is imported at runtime.
- `npm test` runs all **50 tests across 13 suites** (`tests/ast-engine.test.ts`, `tests/unit-engine.test.ts`, `tests/security-dos.test.ts`, `tests/tool-and-card.test.ts`, and `tests/compat.test.ts`).
- `tests/compat.test.ts` validates both `manifest.json` and `dist/manifest.json` against the host LearnHarness `parsePluginManifest` contract, so set `LEARNHARNESS_HOST_ROOT` to your local LearnHarness checkout when running the full test suite.

---

## Engineering & Security Guarantees

| Guarantee | Implementation |
| --- | --- |
| **No Dynamic Code Execution** | Zero `eval()`, zero `new Function()`, zero `vm` — pure recursive-descent AST evaluation |
| **Zero Runtime Dependencies** | `dependencies: {}` and 0 Node.js built-ins enforced by esbuild metafile checks in `scripts/build.mjs` |
| **Bounded Compute (DoS Safe)** | `MAX_INPUT_LENGTH=2000`, `MAX_AST_DEPTH=40`, `MAX_AST_NODES=1000`, `MAX_EVAL_STEPS=2000`, `MAX_TOTAL_STEPS=25000`, `MAX_VARS=32`, `MAX_STATS_ARGS=64` |
| **Bounded Unit Parsing** | Zero-regex lexer with `MAX_UNIT_LENGTH=128`, `MAX_UNIT_DEPTH=16`, `MAX_UNIT_TOKENS=64`, `MAX_UNIT_EXPONENT=12`, `MAX_DIM_EXPONENT=24` |
| **Prototype-Pollution Safe** | Blocks `__proto__`, `constructor`, `prototype`, `toString`, `valueOf`, `hasOwnProperty`; uses null-prototype dictionaries |
| **Responsive Cancellation** | Synchronous `< 5 ms` `AbortSignal` checks at entry and per-iteration/panel boundaries |
| **XSS-Safe UI** | Zero `innerHTML` in `src/tool-card.ts` + per-render `AbortController` teardown |

---

## LearnHarness Community Plugin Suite

| Plugin | What It Adds to LearnHarness |
| --- | --- |
| [Exam Planner](https://github.com/yepyhun/learnharness-exam-planner) | Adaptive FSRS-6 multi-exam planner, interleaved mock exam studio, live focus ring, study clips flipbook & AI strategist |
| [Hover Glossary](https://github.com/yepyhun/learnharness-hover-glossary) | Language-agnostic inline concept highlights, hover definitions, detail drawers & side-chat jump |
| [Image Occlusion](https://github.com/yepyhun/learnharness-image-occlusion) | FSRS-6 SVG image occlusion decks for diagrams, anatomy & visual recall |
| **Math Verifier** *(this repo)* | Zero-dependency pure AST math & physics verifier with 9D SI/angle unit conversion & CODATA 2022 constants |

---

## License

Licensed under the [Mozilla Public License 2.0 (MPL-2.0)](./LICENSE).
