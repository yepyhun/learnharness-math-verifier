# math-verifier v1.0.0

0-függőséges Pure AST matematikai ellenőrző közösségi plugin a LearnHarness v0.7.0+ alkalmazáshoz.

## Főbb képességek
- **Tiszta, determinisztikus AST motor (`0` külső runtime dep, `0` Node builtin, `0` dinamikus kódfuttatás):** karakter-alapú O(n) lexer + rekurzív leszállásos parser + lépéskorlátos kiértékelő.
- **26 beépített függvény:** `sqrt`, `cbrt`, `abs`, `exp`, `ln`, `log10`, `log2`, `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `sinh`, `cosh`, `tanh`, `floor`, `ceil`, `round`, `deg2rad`, `rad2deg`, `log(x, base)`, `pow(x, y)`, `atan2(y, x)`, `min(...)`, `max(...)`.
- **13 SI alapállandó (CODATA 2022):** `pi`, `e`, `c`, `h`, `hbar`, `k_B`, `N_A`, `R`, `e_q`, `F`, `g0`, `eps0`, `mu0` — opcionális `vars` felülírással.
- **3 mód a `math_calculate` eszközben (`teacher` és `practice` ágenseknek):**
  - `eval`: numerikus kifejezés-kiértékelés.
  - `solve_root`: 1D bisection egyenletgyök-keresés `[lower, upper]` intervallumon.
  - `integrate`: összetett Simpson-szabály határozott integrálásra `[lower, upper]` intervallumon.
- **Kompakt 1-soros inline chat-kártya:** 0 `innerHTML`, per-render `AbortController` életciklus-takarítással.

## Fejlesztői parancsok
```bash
npm run typecheck
npm run build
npm test
```
