import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateMathRequest, parseExpression } from "../src/ast-engine.ts";
import { BUILTIN_CONSTANTS, formatNumberPair } from "../src/constants.ts";

function assertApprox(actual: number, expected: number, eps = 1e-9, label?: string): void {
	const diff = Math.abs(actual - expected);
	assert.ok(
		diff <= eps,
		`${label ?? "assertApprox"}: várt ≈ ${expected}, kapott ${actual} (eltérés ${diff} > ${eps})`,
	);
}

describe("EARS-01: AST nyelvtan, precedencia, tudományos jelölés és mind a 26 függvény", () => {
	it("helyesen kezeli a precedenciát, jobbra asszociatív hatványozást és unáris operátorokat", () => {
		assert.equal(evaluateMathRequest({ expression: "2 + 3 * 4" }).value, 14);
		assert.equal(evaluateMathRequest({ expression: "(2 + 3) * 4" }).value, 20);
		assert.equal(evaluateMathRequest({ expression: "2^3^2" }).value, 512);
		assert.equal(evaluateMathRequest({ expression: "-2^2" }).value, -4);
		assert.equal(evaluateMathRequest({ expression: "(-2)^2" }).value, 4);
		assert.equal(evaluateMathRequest({ expression: "2^-3" }).value, 0.125);
		assert.equal(evaluateMathRequest({ expression: "--5 + +3" }).value, 8);
		assertApprox(
			evaluateMathRequest({ expression: "exp(-x^2)", vars: { x: 2 } }).value,
			Math.exp(-4),
			1e-15,
			"exp(-x^2)",
		);
	});

	it("támogatja a tudományos jelölést és elutasítja az implicit szorzást / hibás szintaxist", () => {
		assertApprox(
			evaluateMathRequest({ expression: "6.022e23 * 1.38e-23" }).value,
			6.022e23 * 1.38e-23,
			1e-12,
		);
		assertApprox(evaluateMathRequest({ expression: ".5e-3 + 1.5E+2" }).value, 150.0005, 1e-12);

		for (const bad of ["", "   ", "2x", "2(3)", "(1+2)(3+4)", "1 +", "* 2", "(1 + 2", "1 + 2)", "1.2.3", "1e", "1e+", "2 @ 3"]) {
			assert.throws(() => parseExpression(bad), `Hibás szintaxist el kell utasítani: ${JSON.stringify(bad)}`);
		}
	});

	it("mind a 26 beépített függvényt pontosan kiértékeli", () => {
		const cases: Array<[string, number, number?]> = [
			["sqrt(9)", 3],
			["cbrt(-8)", -2],
			["abs(-4.5)", 4.5],
			["exp(1)", Math.E],
			["ln(e)", 1],
			["log10(1000)", 3],
			["log2(8)", 3],
			["sin(pi / 2)", 1],
			["cos(pi)", -1],
			["tan(0)", 0],
			["asin(1)", Math.PI / 2],
			["acos(0)", Math.PI / 2],
			["atan(1)", Math.PI / 4],
			["sinh(0)", 0],
			["cosh(0)", 1],
			["tanh(0)", 0],
			["floor(2.9)", 2],
			["ceil(2.1)", 3],
			["round(2.5)", 3],
			["deg2rad(180)", Math.PI],
			["rad2deg(pi)", 180],
			["log(8, 2)", 3],
			["pow(2, 10)", 1024],
			["atan2(1, 1)", Math.PI / 4],
			["min(5, -2, 3, 9)", -2],
			["max(5, -2, 3, 9)", 9],
		];

		assert.equal(cases.length, 26);
		for (const [expression, expected, tol] of cases) {
			const res = evaluateMathRequest({ expression });
			assertApprox(res.value, expected, tol ?? 1e-12, expression);
		}
		assert.equal(evaluateMathRequest({ expression: "min(42)" }).value, 42);
		assert.equal(evaluateMathRequest({ expression: "max(42)" }).value, 42);
	});

	it("tartományhibánál, 1-arg log(8)-nál, nullával osztásnál és nem véges eredménynél tiszta hibát dob", () => {
		const invalidCases = [
			"sqrt(-1)",
			"ln(0)",
			"ln(-2)",
			"log10(0)",
			"log2(-1)",
			"asin(2)",
			"acos(-1.5)",
			"1 / 0",
			"(-2)^0.5",
			"exp(1000)",
			"log(8, 1)",
			"log(8, -2)",
			"log(-8, 2)",
			"min()",
			"max()",
			"sqrt(1, 2)",
			"pow(2)",
			"unknownFn(1)",
		];
		for (const expr of invalidCases) {
			assert.throws(() => evaluateMathRequest({ expression: expr }), `Tartomány-/híváshibát kell dobni: ${expr}`);
		}

		assert.throws(
			() => evaluateMathRequest({ expression: "log(8)" }),
			(err: unknown) => err instanceof Error && /ln/i.test(err.message) && /log10/i.test(err.message),
			"1-arg log(8) hibájának javasolnia kell a ln / log10 függvényeket",
		);
	});

	it("-0 eredményt 0-ra normalizál a válaszban és formatNumberPair-ben", () => {
		const res = evaluateMathRequest({ expression: "-0" });
		assert.equal(Object.is(res.value, 0), true);
		assert.equal(res.formatted.decimal, "0");
		const pair = formatNumberPair(-0);
		assert.equal(pair.decimal, "0");
		assert.equal(pair.scientific, "0.000000e+0");
	});
});

describe("EARS-02: 13 SI alapállandó (CODATA 2022) & biztonságos vars felülírás", () => {
	it("mind a 13 SI alapállandót pontos értékkel adja vissza és rögzíti constantsUsed-ban", () => {
		const expectedConstants: Record<string, number> = {
			pi: Math.PI,
			e: Math.E,
			c: 299792458,
			h: 6.62607015e-34,
			hbar: 6.62607015e-34 / (2 * Math.PI),
			k_B: 1.380649e-23,
			N_A: 6.02214076e23,
			R: 8.31446261815324,
			e_q: 1.602176634e-19,
			F: 96485.33212331001,
			g0: 9.80665,
			eps0: 8.8541878188e-12,
			mu0: 1.25663706127e-6,
		};

		assert.equal(Object.keys(BUILTIN_CONSTANTS).length, 13);

		for (const [name, expected] of Object.entries(expectedConstants)) {
			const res = evaluateMathRequest({ expression: name });
			assertApprox(res.value, expected, Math.abs(expected) * 1e-14 + 1e-35, name);
			assert.ok(res.constantsUsed[name], `constantsUsed tartalmazza: ${name}`);
			assert.equal(res.constantsUsed[name]!.value, expected);
			assert.ok(res.constantsUsed[name]!.unit.length > 0);
			assert.deepEqual(res.varsUsed, {});
		}
	});

	it("vars felülírásnál a felhasználói értéket használja és varsUsed-ban jelöli", () => {
		const res = evaluateMathRequest({
			expression: "c * t + g0",
			vars: { c: 3e8, t: 2 },
		});
		assertApprox(res.value, 6e8 + 9.80665, 1e-6);
		assert.equal(res.varsUsed.c?.value, 3e8);
		assert.equal(res.varsUsed.c?.overridesConstant, true);
		assert.equal(res.varsUsed.t?.value, 2);
		assert.equal(res.varsUsed.t?.overridesConstant, undefined);
		assert.equal(res.constantsUsed.c, undefined);
		assert.equal(res.constantsUsed.g0?.value, 9.80665);
	});
});

describe("EARS-03: Numerikus solve_root és integrate módok", () => {
	it("solve_root bisectionnel pontos gyököt talál előjelváltó intervallumon", () => {
		const res = evaluateMathRequest({
			mode: "solve_root",
			expression: "x^2 - 2",
			lower: 0,
			upper: 2,
			tolerance: 1e-12,
		});
		assert.equal(res.mode, "solve_root");
		assert.equal(res.converged, true);
		assert.ok((res.iterations ?? 999) <= 80);
		assert.ok(Math.abs(res.residual ?? 1) <= 1e-12);
		assertApprox(res.value, Math.SQRT2, 1e-11);
	});

	it("solve_root végpont-gyököt 0 iterációval visszaad és overflow-mentes felezést használ [-1e308, 1e308]-on", () => {
		const endpointRes = evaluateMathRequest({
			mode: "solve_root",
			expression: "x - 2",
			lower: 0,
			upper: 2,
		});
		assert.equal(endpointRes.value, 2);
		assert.equal(endpointRes.iterations, 0);
		assert.equal(endpointRes.converged, true);

		const hugeSym = evaluateMathRequest({
			mode: "solve_root",
			expression: "x",
			lower: -1e308,
			upper: 1e308,
		});
		assert.equal(hugeSym.value, 0);
		assert.equal(hugeSym.converged, true);

		const hugePos = evaluateMathRequest({
			mode: "solve_root",
			expression: "x - 5e307",
			lower: 0,
			upper: 1e308,
		});
		assert.equal(hugePos.converged, true);
		assertApprox(hugePos.value, 5e307, 1e296);
	});

	it("solve_root hibát dob előjelváltás hiányánál és érvénytelen paramétereknél", () => {
		assert.throws(() =>
			evaluateMathRequest({ mode: "solve_root", expression: "x^2 + 1", lower: -2, upper: 2 }),
		);
		assert.throws(() =>
			evaluateMathRequest({ mode: "solve_root", expression: "x", lower: 2, upper: 2 }),
		);
		assert.throws(() =>
			evaluateMathRequest({ mode: "solve_root", expression: "x", lower: -1, upper: 1, maxIterations: 81 }),
		);
		assert.throws(() =>
			evaluateMathRequest({ mode: "solve_root", expression: "x", lower: -1, upper: 1, tolerance: 1e-20 }),
		);
	});

	it("integrate pontosan integrál sin(x), Gauss-sűrűségfüggvény (steps: 200) és sqrt(1 - x^2) [0, 1] végpontokkal", () => {
		const sinRes = evaluateMathRequest({
			mode: "integrate",
			expression: "sin(x)",
			lower: 0,
			upper: Math.PI,
			steps: 100,
		});
		assert.equal(sinRes.mode, "integrate");
		assert.equal(sinRes.steps, 100);
		assertApprox(sinRes.value, 2, 1e-7, "sin(x) [0, pi]");

		// Plan Arbiter kötelező teszt: Gauss-sűrűségfüggvény steps: 200 -> PASS (<= 25_000 step)
		const gaussRes = evaluateMathRequest({
			mode: "integrate",
			expression: "exp(-x^2 / 2) / sqrt(2 * pi)",
			lower: -1,
			upper: 1,
			steps: 200,
		});
		assert.equal(gaussRes.steps, 200);
		assertApprox(gaussRes.value, 0.6826894921370859, 1e-8, "Gauss PDF [-1, 1] steps: 200");

		// Plan Arbiter kötelező teszt: explicit f(lower)/f(upper) végpont, 0 float-drift NaN
		const semiCircle = evaluateMathRequest({
			mode: "integrate",
			expression: "sqrt(1 - x^2)",
			lower: 0,
			upper: 1,
			steps: 200,
		});
		assertApprox(semiCircle.value, Math.PI / 4, 1e-3, "sqrt(1 - x^2) [0, 1]");
	});

	it("integrate lower === upper esetén 0-t ad, de előbb validálja az AST-t és a paramétereket; hibás steps-nél hibát dob", () => {
		const zeroRes = evaluateMathRequest({
			mode: "integrate",
			expression: "sin(x)",
			lower: 1.5,
			upper: 1.5,
			steps: 10,
		});
		assert.equal(zeroRes.value, 0);

		assert.throws(() =>
			evaluateMathRequest({ mode: "integrate", expression: "sin(", lower: 1, upper: 1, steps: 10 }),
		);
		assert.throws(() =>
			evaluateMathRequest({ mode: "integrate", expression: "x", lower: 0, upper: 1, steps: 99 }),
		);
		assert.throws(() =>
			evaluateMathRequest({ mode: "integrate", expression: "x", lower: 0, upper: 1, steps: 0 }),
		);
		assert.throws(() =>
			evaluateMathRequest({ mode: "integrate", expression: "x", lower: 0, upper: 1, steps: 202 }),
		);
		assert.throws(() =>
			evaluateMathRequest({ mode: "integrate", expression: "x", lower: 2, upper: 1, steps: 10 }),
		);
	});
});
