# Math Verifier for LearnHarness

Zero-dependency pure AST mathematical verification plugin for LearnHarness v0.7.0+ teacher and practice agents — deterministic arithmetic, 26 math functions, 13 CODATA 2022 SI constants, 1D root finding, and composite Simpson integration.

> [!IMPORTANT]
> **Language notice:** The plugin's UI labels and agent instructions are currently written in **Hungarian** by default. If you want to use it in English (or another language), ask your coding agent to translate the UI/prompt strings in `src/` and rebuild with `npm run build` before installing.

## Features

- **Pure Deterministic AST Engine:** Zero external runtime dependencies, zero Node.js built-ins, and zero dynamic code execution (`eval` / `Function`). Built from a character-level O(n) lexer, recursive-descent parser, and step-budgeted evaluator (`MAX_INPUT_LENGTH=2000`, `MAX_AST_DEPTH=40`, `MAX_AST_NODES=1000`, `MAX_EVAL_STEPS=2000`, `MAX_TOTAL_STEPS=25000`, prototype-pollution identifier guards, and `AbortSignal` cancellation).
- **`math_calculate` Agent Tool (`teacher` & `practice`):** Parallel-safe, replay-safe tool with three calculation modes:
  - `eval`: Exact numeric expression evaluation returning both decimal (12 significant digits) and scientific notation.
  - `solve_root`: 1D bisection root finder for `f(x) = 0` on `[lower, upper]` with configurable `variable`, `tolerance` (`1e-15` to `1e-1`, default `1e-12`), and `maxIterations` (`1` to `80`, default `80`).
  - `integrate`: Definite numerical integration on `[lower, upper]` via the composite Simpson rule with configurable even `steps` (`2` to `200`, default `100`).
- **26 Built-in Math Functions:** `sqrt`, `cbrt`, `abs`, `exp`, `ln`, `log10`, `log2`, `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `sinh`, `cosh`, `tanh`, `floor`, `ceil`, `round`, `deg2rad`, `rad2deg`, `log(x, base)`, `pow(x, y)`, `atan2(y, x)`, `min(...)`, `max(...)`.
- **13 SI / CODATA 2022 Constants (with `vars` Overrides):** `pi`, `e`, `c`, `h`, `hbar`, `k_B`, `N_A`, `R`, `e_q`, `F`, `g0`, `eps0`, `mu0`. Any constant can be overridden explicitly via `vars` (for example `{ c: 3e8, g0: 9.81 }`), and the result reports every constant and override used.
- **Compact Inline Chat Card:** Single-line result indicator with expandable metadata (constants, variable overrides, solver iterations/residual, or integration step count), zero `innerHTML`, and per-render `AbortController` cleanup.

## Compatibility

- **LearnHarness:** `v0.7.0+` (Plugin API `v1`)
- **Plugin version:** `1.0.0`
- **Runtime dependencies:** `0` (verified at build time: `0` external dependencies, `0` Node.js built-ins)

## Installation

1. Clone this repository and build the distributable bundle:
   ```bash
   npm install
   npm run build
   ```
2. Copy the generated `dist/` folder into your LearnHarness plugins directory as `math-verifier/dist/` (or install via LearnHarness's local plugin installer).
3. Enable **Math Verifier** in LearnHarness settings.

## Development

```bash
npm install
npm run typecheck
npm run build
LEARNHARNESS_HOST_ROOT=/path/to/learnharness npm test
```

> Note: `tests/compat.test.ts` validates `manifest.json` and `dist/manifest.json` against the host LearnHarness `parsePluginManifest` contract, so `LEARNHARNESS_HOST_ROOT` must point to your local LearnHarness checkout when running the full test suite.

## License

MPL-2.0 (`LICENSE`).
