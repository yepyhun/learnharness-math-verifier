import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { describe, it } from "node:test";
import { evaluateAst, evaluateMathRequest, parseExpression } from "../src/ast-engine.ts";
import {
	MAX_AST_DEPTH,
	MAX_AST_NODES,
	MAX_DIM_EXPONENT,
	MAX_EVAL_STEPS,
	MAX_INPUT_LENGTH,
	MAX_TOTAL_STEPS,
	MAX_UNIT_DEPTH,
	MAX_UNIT_EXPONENT,
	MAX_UNIT_LENGTH,
	MAX_UNIT_TOKENS,
	MAX_VARS,
} from "../src/constants.ts";

describe("EARS-04: Biztonsági injekció, DoS korlátok, variable tiltólista és < 5 ms SLA", () => {
	it("elutasítja a MAX_INPUT_LENGTH (2000) feletti kifejezéseket", () => {
		const tooLong = "1+".repeat(1001) + "1";
		assert.ok(tooLong.length > MAX_INPUT_LENGTH);
		assert.throws(() => evaluateMathRequest({ expression: tooLong }), /hossz|korlát|2000/i);
	});

	it("elutasítja a MAX_AST_DEPTH (40) feletti zárójel-, unáris-, függvényhívás- és hatványláncokat", () => {
		// 40-es mélység még elfogadott
		const okParens = "(".repeat(MAX_AST_DEPTH) + "1" + ")".repeat(MAX_AST_DEPTH);
		assert.equal(evaluateMathRequest({ expression: okParens }).value, 1);

		// 41-es mélység minden ágon elutasítva
		const deepParens = "(".repeat(MAX_AST_DEPTH + 1) + "1" + ")".repeat(MAX_AST_DEPTH + 1);
		const deepUnary = "-".repeat(MAX_AST_DEPTH + 1) + "1";
		const deepCalls = "abs(".repeat(MAX_AST_DEPTH + 1) + "1" + ")".repeat(MAX_AST_DEPTH + 1);
		const deepPow = Array(MAX_AST_DEPTH + 2).fill("1").join("^");

		for (const expr of [deepParens, deepUnary, deepCalls, deepPow]) {
			assert.throws(() => evaluateMathRequest({ expression: expr }), /mélység|korlát|40/i);
		}
	});

	it("elutasítja a MAX_AST_NODES (1000) feletti csomópontszámú kifejezéseket", () => {
		// 501 szám + 500 összeadás = 1001 node (hossz: 1001 <= 2000)
		const tooManyNodes = Array(501).fill("1").join("+");
		assert.ok(tooManyNodes.length <= MAX_INPUT_LENGTH);
		assert.equal(MAX_AST_NODES, 1000);
		assert.throws(() => parseExpression(tooManyNodes), /csomópont|korlát|1000/i);
	});

	it("betartja a MAX_EVAL_STEPS (2000) és MAX_TOTAL_STEPS (25_000) DoS korlátokat", () => {
		assert.equal(MAX_EVAL_STEPS, 2000);
		assert.equal(MAX_TOTAL_STEPS, 25_000);

		// Közvetlen StepBudget teszt MAX_EVAL_STEPS / szűk keret ellenőrzésére
		const mediumAst = parseExpression(Array(100).fill("1").join("+"));
		assert.throws(
			() => evaluateAst(mediumAst, Object.create(null), { steps: 0, limit: 50 }),
			/lépés|korlát/i,
		);

		// integrate (oszcilláló nehéz integrandus: 150 művelet * adaptív G7-K15 > 25_000 lépés) -> DoS elutasítás
		const heavyIntegrand = "cos(400*pi*x)+" + Array(150).fill("0").join("+");
		assert.throws(
			() =>
				evaluateMathRequest({
					mode: "integrate",
					expression: heavyIntegrand,
					lower: 0,
					upper: 1,
					steps: 200,
				}),
			/lépés|korlát|25000|25 000/i,
		);

		// solve_root (maxIterations: 80, tol: 1e-15, [0, 1e6]) * 488 művelet (~34_000 lépés > 25_000) -> DoS elutasítás
		const heavyRoot = "x^2-0.5+" + Array(485).fill("0").join("+");
		assert.throws(
			() =>
				evaluateMathRequest({
					mode: "solve_root",
					expression: heavyRoot,
					lower: 0,
					upper: 1e6,
					tolerance: 1e-15,
					maxIterations: 80,
				}),
			/lépés|korlát|25000|25 000/i,
		);
	});

	it("elutasítja a > 32 változót, a nem véges számokat és a prototípus-szennyező kulcsokat (JSON.parse útján is)", () => {
		assert.equal(MAX_VARS, 32);

		const tooManyVars: Record<string, number> = {};
		for (let i = 0; i < MAX_VARS + 1; i++) tooManyVars[`v${i}`] = i;
		assert.throws(() => evaluateMathRequest({ expression: "v0", vars: tooManyVars }), /változó|32/i);

		for (const badVal of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
			assert.throws(() => evaluateMathRequest({ expression: "x", vars: { x: badVal } }), /véges|szám/i);
		}

		// JSON.parse saját "__proto__" kulcsot hoz létre!
		const parsedProtoVars = JSON.parse('{"__proto__": 1, "x": 2}') as Record<string, number>;
		assert.throws(
			() => evaluateMathRequest({ expression: "x", vars: parsedProtoVars }),
			/tiltott|érvénytelen/i,
		);

		for (const forbidden of ["constructor", "prototype", "toString", "valueOf", "hasOwnProperty"]) {
			const vars = JSON.parse(`{"${forbidden}": 1}`) as Record<string, number>;
			assert.throws(() => evaluateMathRequest({ expression: "1", vars }), /tiltott|érvénytelen/i);
		}
	});

	it("elutasítja a tiltólistás és érvénytelen variable paramétert solve_root és integrate módban", () => {
		const badVariables = [
			"__proto__",
			"constructor",
			"prototype",
			"toString",
			"valueOf",
			"hasOwnProperty",
			"",
			"1x",
			"x+1",
			"a b",
		];

		for (const variable of badVariables) {
			assert.throws(
				() => evaluateMathRequest({ mode: "solve_root", expression: "x", variable, lower: -1, upper: 1 }),
				`solve_root el kell utasítsa a variable értéket: ${JSON.stringify(variable)}`,
			);
			assert.throws(
				() => evaluateMathRequest({ mode: "integrate", expression: "x", variable, lower: 0, upper: 1, steps: 4 }),
				`integrate el kell utasítsa a variable értéket: ${JSON.stringify(variable)}`,
			);
		}
	});

	it("elutasítja a kifejezésbe írt injekciós kísérleteket és tiszteletben tartja az AbortSignal-t", () => {
		for (const payload of ["__proto__", "constructor", "process.exit(1)", 'eval("1")', "this"]) {
			assert.throws(() => evaluateMathRequest({ expression: payload }), `El kell utasítani: ${payload}`);
		}

		const ac = new AbortController();
		ac.abort();
		assert.throws(() => evaluateMathRequest({ expression: "1 + 1" }, ac.signal), /megszakít|abort/i);
		assert.throws(
			() => evaluateMathRequest({ mode: "solve_root", expression: "x", lower: -1, upper: 1 }, ac.signal),
			/megszakít|abort/i,
		);
		assert.throws(
			() => evaluateMathRequest({ mode: "integrate", expression: "x", lower: 0, upper: 1, steps: 10 }, ac.signal),
			/megszakít|abort/i,
		);
	});

	it("bemelegítés után < 5 ms SLA-n belül futnak a reprezentatív és határeset hívások", () => {
		// 1 bemelegítő futás (JIT)
		evaluateMathRequest({ expression: "exp(-x^2 / 2) / sqrt(2 * pi)", mode: "integrate", lower: -1, upper: 1, steps: 200 });
		evaluateMathRequest({ expression: "x^2 - 2", mode: "solve_root", lower: 0, upper: 2 });

		const t0 = performance.now();
		evaluateMathRequest({ expression: "exp(-x^2 / 2) / sqrt(2 * pi)", mode: "integrate", lower: -1, upper: 1, steps: 200 });
		const t1 = performance.now();
		evaluateMathRequest({ expression: "x^2 - 2", mode: "solve_root", lower: 0, upper: 2, maxIterations: 80 });
		const t2 = performance.now();
		evaluateMathRequest({ expression: "6.022e23 * k_B * 298.15 / (F * ln(10))" });
		const t3 = performance.now();

		assert.ok(t1 - t0 < 5, `Gauss integrate(200) túl lassú: ${(t1 - t0).toFixed(2)} ms`);
		assert.ok(t2 - t1 < 5, `solve_root túl lassú: ${(t2 - t1).toFixed(2)} ms`);
		assert.ok(t3 - t2 < 5, `eval túl lassú: ${(t3 - t2).toFixed(2)} ms`);
	});

	it("EARS-UNIT-06: convert_unit DoS korlátok, prototípus-védelem, overflow/underflow, AbortSignal és < 5 ms SLA", () => {
		assert.equal(MAX_UNIT_LENGTH, 128);
		assert.equal(MAX_UNIT_DEPTH, 16);
		assert.equal(MAX_UNIT_TOKENS, 64);
		assert.equal(MAX_UNIT_EXPONENT, 12);
		assert.equal(MAX_DIM_EXPONENT, 24);

		// Hossz korlát (> 128)
		assert.throws(() =>
			evaluateMathRequest({
				mode: "convert_unit",
				expression: "1",
				fromUnit: "m" + "*1".repeat(65),
				toUnit: "m",
			}),
		);

		// Mélység korlát (17 mély zárójel > 16; 16 még OK)
		const okDepth = "(".repeat(MAX_UNIT_DEPTH) + "m" + ")".repeat(MAX_UNIT_DEPTH);
		assert.equal(
			evaluateMathRequest({ mode: "convert_unit", expression: "2", fromUnit: okDepth, toUnit: "m" }).value,
			2,
		);
		const deepUnit = "(".repeat(MAX_UNIT_DEPTH + 1) + "m" + ")".repeat(MAX_UNIT_DEPTH + 1);
		assert.throws(() =>
			evaluateMathRequest({ mode: "convert_unit", expression: "1", fromUnit: deepUnit, toUnit: "m" }),
		);

		// Token korlát (> 64)
		const manyTokens = Array(33).fill("1").join("*"); // 33 + 32 = 65 token (> 64), length = 65 <= 128
		assert.throws(() =>
			evaluateMathRequest({ mode: "convert_unit", expression: "1", fromUnit: manyTokens, toUnit: "1" }),
		);

		// Kitevő korlát (±12) és összegzett dimenzió-kitevő korlát (±24)
		for (const badExp of ["m^13", "m^-13", "m⁻", "m⁺", "(m^12)^3", "m^12*m^12*m"]) {
			assert.throws(
				() => evaluateMathRequest({ mode: "convert_unit", expression: "1", fromUnit: badExp, toUnit: "SI" }),
				/korlát|számjegy/i,
				`El kell utasítani: ${badExp}`,
			);
		}

		// Prototípus-szennyezés és implicit szorzás
		for (const badUnit of ["__proto__", "constructor", "toString", "valueOf", "hasOwnProperty", "m s"]) {
			assert.throws(
				() => evaluateMathRequest({ mode: "convert_unit", expression: "1", fromUnit: badUnit, toUnit: "m" }),
				`El kell utasítani: ${badUnit}`,
			);
		}

		// Túlcsordulás & alulcsordulás
		assert.throws(() =>
			evaluateMathRequest({ mode: "convert_unit", expression: "1e308", fromUnit: "km", toUnit: "m" }),
		);
		assert.throws(() =>
			evaluateMathRequest({ mode: "convert_unit", expression: "1e-322", fromUnit: "m", toUnit: "km" }),
		);
		assert.throws(() =>
			evaluateMathRequest({ mode: "convert_unit", expression: "1e-320", fromUnit: "m", toUnit: "Mm" }),
		);

		// Előre abortált AbortSignal
		const ac = new AbortController();
		ac.abort();
		assert.throws(
			() =>
				evaluateMathRequest(
					{ mode: "convert_unit", expression: "550", fromUnit: "nm", toUnit: "m" },
					ac.signal,
				),
			/megszakít|abort/i,
		);

		// Bemelegítés után < 5 ms SLA
		evaluateMathRequest({ mode: "convert_unit", expression: "120", fromUnit: "mmHg", toUnit: "SI" });
		evaluateMathRequest({ mode: "convert_unit", expression: "8.314e-3", fromUnit: "kJ/(mol*K)", toUnit: "J/(mol*K)" });

		const t0 = performance.now();
		evaluateMathRequest({ mode: "convert_unit", expression: "120", fromUnit: "mmHg", toUnit: "SI" });
		evaluateMathRequest({ mode: "convert_unit", expression: "8.314e-3", fromUnit: "kJ/(mol*K)", toUnit: "J/(mol*K)" });
		evaluateMathRequest({ mode: "convert_unit", expression: "37", fromUnit: "°C", toUnit: "K" });
		evaluateMathRequest({ mode: "convert_unit", expression: "60000", fromUnit: "rpm", toUnit: "rad/s" });
		const elapsed = performance.now() - t0;
		assert.ok(elapsed < 5, `convert_unit batch túl lassú: ${elapsed.toFixed(2)} ms`);
	});
});
