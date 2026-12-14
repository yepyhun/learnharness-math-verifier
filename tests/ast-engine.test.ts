import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateMathRequest, parseExpression } from "../src/ast-engine.ts";
import {
	BUILTIN_CONSTANTS,
	formatCompactNumber,
	formatNumberPair,
	formatScientificSuffix,
	shouldShowScientificSuffix,
} from "../src/constants.ts";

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

		assert.equal(Object.keys(BUILTIN_CONSTANTS).length, 21);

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

describe("EARS-FIX-01..05: v1.1.0 numerikus megbízhatósági és audit-regressziós tesztek", () => {
	it("EARS-FIX-01: solve_root skála-invariáns SI kis skálán (h*(x-1), h*(x-1.3)) és elutasítja a gyöktelen állandókat", () => {
		const resExact = evaluateMathRequest({
			mode: "solve_root",
			expression: "h * (x - 1)",
			lower: 0,
			upper: 2,
		});
		assert.equal(resExact.converged, true);
		assert.equal(resExact.value, 1);
		assert.equal(resExact.residual, 0);

		const resNonExact = evaluateMathRequest({
			mode: "solve_root",
			expression: "h * (x - 1.3)",
			lower: 0,
			upper: 2,
		});
		assert.equal(resNonExact.converged, true);
		assertApprox(resNonExact.value, 1.3, 1e-11, "h * (x - 1.3)");

		assert.throws(
			() => evaluateMathRequest({ mode: "solve_root", expression: "1e-13", lower: 0, upper: 2 }),
			/előjelváltás/i,
		);
		assert.throws(
			() => evaluateMathRequest({ mode: "solve_root", expression: "h * (x^2 + 1)", lower: -1, upper: 1 }),
			/előjelváltás/i,
		);
	});

	it("EARS-FIX-02: solve_root elutasítja a szakadásokat, szirt+ugrást és pólusokat, de konvergál folytonos határeseteknél", () => {
		const nonConvergingCases: Array<[string, number, number]> = [
			["floor(x) - 0.5", 0, 2],
			["floor(x) - 1e-14", 0, 2],
			["(floor(x) - 0.5) + 1e15 * max(0, x - 1 - 1e-12)", 0, 2.3],
			["1 / (x^2 - 2)", 0, 2],
			["tan(x)", 1, 2],
		];

		for (const [expression, lower, upper] of nonConvergingCases) {
			const res = evaluateMathRequest({ mode: "solve_root", expression, lower, upper });
			assert.equal(res.converged, false, `Nem szabad konvergáltként hitelesíteni: ${expression}`);
			assert.ok(typeof res.warning === "string" && res.warning.length > 0, `Kötelező warning mező: ${expression}`);
		}

		// Pontos nullával osztás felezőpontnál -> Error
		assert.throws(() =>
			evaluateMathRequest({ mode: "solve_root", expression: "1 / (x - 1)", lower: 0, upper: 2 }),
		);

		// Folytonos határesetek (többszörös gyök, nagy skála maxIterations: 80, extrém tartományok, meredek/lapos gyök)
		const tripleRoot = evaluateMathRequest({
			mode: "solve_root",
			expression: "x^3 - 3*sqrt(2)*x^2 + 6*x - 2*sqrt(2)",
			lower: 0,
			upper: 2,
		});
		assert.equal(tripleRoot.converged, true, "kibontott hármas gyöknek konvergálnia kell");
		assertApprox(tripleRoot.value, Math.SQRT2, 1e-4, "triple root sqrt(2)");

		const hugeScale = evaluateMathRequest({
			mode: "solve_root",
			expression: "1e10 * (x - sqrt(2))",
			lower: 0,
			upper: 1e10,
			maxIterations: 80,
		});
		assert.equal(hugeScale.converged, true, "1e10*(x-sqrt(2)) maxIterations:80 mellett konvergáljon");
		assertApprox(hugeScale.value, Math.SQRT2, 1e-11, "1e10*(x-sqrt(2))");

		const hugeDomain = evaluateMathRequest({
			mode: "solve_root",
			expression: "x - 3e307",
			lower: 0,
			upper: 1e308,
		});
		assert.equal(hugeDomain.converged, true);
		assertApprox(hugeDomain.value, 3e307, 3e307 * 1e-11, "x - 3e307");

		const tinyDomain = evaluateMathRequest({
			mode: "solve_root",
			expression: "x - 1e-20",
			lower: 0,
			upper: 1e-18,
		});
		assert.equal(tinyDomain.converged, true);
		assertApprox(tinyDomain.value, 1e-20, 1e-29, "x - 1e-20");

		const cbrtRoot = evaluateMathRequest({
			mode: "solve_root",
			expression: "cbrt(x - sqrt(2))",
			lower: 0,
			upper: 2,
		});
		assert.equal(cbrtRoot.converged, true);
		assertApprox(cbrtRoot.value, Math.SQRT2, 1e-11, "cbrt(x - sqrt(2))");

		const steepRoot = evaluateMathRequest({
			mode: "solve_root",
			expression: "exp(50 * x) - 2",
			lower: 0,
			upper: 1,
		});
		assert.equal(steepRoot.converged, true);
		assertApprox(steepRoot.value, Math.LN2 / 50, 1e-11, "exp(50*x) - 2");
	});

	it("EARS-FIX-03: adaptív G7-K15 integrálás jelzi az aliasing/oszcillációs nem-konvergenciát, pontos sima és extrém eseteknél, validál tolerance-t és lower===upper-t", () => {
		const nonConvergedCases: Array<[string, number, number, number]> = [
			["cos(400 * pi * x)", 0, 1, 100],
			["cos(400 * pi * x)", 0, 1, 200],
			["exp(-x^2) * cos(400 * pi * x)", 0, 1, 200],
			["cos(512 * pi * x)", 0, 1, 100],
			["h * cos(400 * pi * x)", 0, 1, 100],
		];

		for (const [expression, lower, upper, steps] of nonConvergedCases) {
			const res = evaluateMathRequest({ mode: "integrate", expression, lower, upper, steps });
			assert.equal(res.converged, false, `Oszcilláló integrál nem konvergálhat: ${expression} (steps=${steps})`);
			assert.ok(
				typeof res.errorEstimate === "number" && Number.isFinite(res.errorEstimate) && res.errorEstimate > 0,
				`Kötelező véges errorEstimate > 0: ${expression}`,
			);
			assert.ok(
				typeof res.warning === "string" && res.warning.length > 0,
				`Kötelező warning mező: ${expression}`,
			);
		}

		// Konvergált integrálok <= 1e-8 * scale pontossággal
		const hVal = BUILTIN_CONSTANTS.h!.value;
		const convergedCases: Array<[string, number, number, number, number, number?]> = [
			["sin(x)", 0, Math.PI, 2, 2, 100],
			["exp(-x^2 / 2) / sqrt(2 * pi)", -1, 1, 0.6826894921370859, 1, 200],
			["sqrt(1 - x^2)", 0, 1, Math.PI / 4, 1, 100],
			["cos(40 * pi * x)", 0, 1, 0, 1, 100],
			["h * sin(x)", 0, Math.PI, 2 * hVal, 2 * hVal, 100],
			["x^22", -1, 1, 2 / 23, 1, 100],
			["0", -1e308, 1e308, 0, 1, 100],
		];

		for (const [expression, lower, upper, exact, scale, steps] of convergedCases) {
			const res = evaluateMathRequest({ mode: "integrate", expression, lower, upper, steps });
			assert.equal(res.converged, true, `Konvergálnia kell: ${expression}`);
			assertApprox(res.value, exact, 1e-8 * scale, expression);
		}

		// Érvénytelen integrate tolerance elutasítása
		for (const badTol of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -1, 1e-20, 1]) {
			assert.throws(
				() =>
					evaluateMathRequest({
						mode: "integrate",
						expression: "sin(x)",
						lower: 0,
						upper: 1,
						tolerance: badTol,
					}),
				`Érvénytelen integrate tolerance elutasítása: ${String(badTol)}`,
			);
		}

		// Egyenlő határok szemantikai validációja (W2)
		assert.throws(() =>
			evaluateMathRequest({ mode: "integrate", expression: "unknownFn(x)", lower: 1, upper: 1 }),
		);
		assert.throws(() =>
			evaluateMathRequest({ mode: "integrate", expression: "1 / x", lower: 0, upper: 0 }),
		);
		const eqValid = evaluateMathRequest({ mode: "integrate", expression: "sin(x)", lower: 1.5, upper: 1.5 });
		assert.equal(eqValid.value, 0);
		assert.equal(eqValid.converged, true);
		assert.equal(eqValid.errorEstimate, 0);
		assert.equal(eqValid.panels, 0);
	});

	it("EARS-FIX-04: formatNumberPair veszteségmentes oda-vissza, formatScientificSuffix pontosan jelöli a kerekítést és kezeli a -0/nem véges értékeket", () => {
		const bigRoot = evaluateMathRequest({
			mode: "solve_root",
			expression: "x - 1000000000001",
			lower: 0,
			upper: 2000000000003,
		});
		assert.equal(bigRoot.converged, true);
		assert.equal(bigRoot.value, 1000000000001);
		assert.equal(bigRoot.formatted.decimal, "1000000000001");
		assert.equal(Number(bigRoot.formatted.decimal), bigRoot.value);

		for (const v of [1000000000001, 1000000000000.125, 9007199254740991, BUILTIN_CONSTANTS.R!.value, Math.SQRT2]) {
			const pair = formatNumberPair(v);
			assert.equal(Number(pair.decimal), v, `Oda-vissza egyezés szükséges: ${v}`);
		}

		assert.equal(formatScientificSuffix(1000000000001, formatNumberPair(1000000000001)), "(≈ 1.000000e+12)");
		assert.equal(formatScientificSuffix(2, formatNumberPair(2)), "(2.000000e+0)");
		assert.equal(formatScientificSuffix(-0, formatNumberPair(-0)), "(0.000000e+0)");
		assert.equal(
			formatScientificSuffix(Number.POSITIVE_INFINITY, formatNumberPair(Number.POSITIVE_INFINITY)),
			"(Infinity)",
		);
		assert.equal(formatScientificSuffix(Number.NaN, formatNumberPair(Number.NaN)), "(NaN)");

		// v1.2.1: formatCompactNumber és shouldShowScientificSuffix határesetek
		assert.equal(formatCompactNumber(0), "0");
		assert.equal(formatCompactNumber(-0), "0");
		assert.equal(formatCompactNumber(20), "20");
		assert.equal(formatCompactNumber(310.15), "310.15");
		assert.equal(formatCompactNumber(9.80665), "9.80665");
		assert.equal(formatCompactNumber(0.1 + 0.2), "0.3");
		assert.equal(formatCompactNumber(2.0000000000000004), "2");
		assert.equal(formatCompactNumber(1 / 3), "0.333333");
		assert.equal(formatCompactNumber(Math.PI), "3.14159");
		assert.equal(formatCompactNumber(5e-7), "5e-7");
		assert.equal(formatCompactNumber(299792458), "299792458");
		assert.equal(formatCompactNumber(1000000000001), "1000000000001");
		assert.equal(formatCompactNumber(Number.MAX_VALUE), "1.79769e+308");
		assert.equal(formatCompactNumber(Number.NaN), "NaN");
		assert.equal(formatCompactNumber(Number.POSITIVE_INFINITY), "Infinity");

		assert.equal(shouldShowScientificSuffix(0), false);
		assert.equal(shouldShowScientificSuffix(-0), false);
		assert.equal(shouldShowScientificSuffix(0.001), false);
		assert.equal(shouldShowScientificSuffix(20), false);
		assert.equal(shouldShowScientificSuffix(99999), false);
		assert.equal(shouldShowScientificSuffix(-99999), false);
		assert.equal(shouldShowScientificSuffix(0.000999), true);
		assert.equal(shouldShowScientificSuffix(-5e-7), true);
		assert.equal(shouldShowScientificSuffix(100000), true);
		assert.equal(shouldShowScientificSuffix(-1e5), true);
		assert.equal(shouldShowScientificSuffix(6.62607015e-34), true);
		assert.equal(shouldShowScientificSuffix(Number.NaN), false);
		assert.equal(shouldShowScientificSuffix(Number.POSITIVE_INFINITY), false);
	});

	it("EARS-FIX-05 (engine): deg2rad(1e308)/rad2deg(1e306) overflow-mentes és tokenize elutasítja a nem-zérus alulcsordulást", () => {
		const d2r = evaluateMathRequest({ expression: "deg2rad(1e308)" });
		assert.equal(Number.isFinite(d2r.value), true);
		assertApprox(d2r.value, (1e308 / 180) * Math.PI, 1e295, "deg2rad(1e308)");

		const r2d = evaluateMathRequest({ expression: "rad2deg(1e306)" });
		assert.equal(Number.isFinite(r2d.value), true);
		assertApprox(r2d.value, (1e306 / Math.PI) * 180, 1e295, "rad2deg(1e306)");

		// Nem-zérus mantisszás alulcsordulás -> Error
		assert.throws(() => evaluateMathRequest({ expression: "1e-400" }), /alulcsordul|underflow/i);
		assert.throws(() => evaluateMathRequest({ expression: "5e-325" }), /alulcsordul|underflow/i);

		// Valódi nulla tudományos jelöléssel -> 0
		assert.equal(evaluateMathRequest({ expression: "0e-400" }).value, 0);
		assert.equal(evaluateMathRequest({ expression: "0.0e-400" }).value, 0);
		assert.equal(evaluateMathRequest({ expression: ".0e-400" }).value, 0);
	});
});

describe("EARS-UNIT-06/07: arcsin/arccos/arctan aliasok, 8 új CODATA 2022 állandó és 5 variadic statisztikai függvény", () => {
	it("arcsin/arccos/arctan aliasok pontosak és betartják a [-1, 1] tartományt", () => {
		assertApprox(evaluateMathRequest({ expression: "arcsin(0.5)" }).value, Math.PI / 6, 1e-15, "arcsin(0.5)");
		assertApprox(evaluateMathRequest({ expression: "arccos(0.5)" }).value, Math.PI / 3, 1e-15, "arccos(0.5)");
		assertApprox(evaluateMathRequest({ expression: "arctan(1)" }).value, Math.PI / 4, 1e-15, "arctan(1)");
		assert.throws(() => evaluateMathRequest({ expression: "arccos(2)" }), /tartomány/i);
		assert.throws(() => evaluateMathRequest({ expression: "arcsin(-1.5)" }), /tartomány/i);
	});

	it("8 új CODATA 2022 alapállandó pontos, szerepel constantsUsed-ban és vars-szal felülírható", () => {
		const newConstants: Record<string, number> = {
			sigma_SB: 5.670374419e-8,
			b_Wien: 2.897771955e-3,
			m_e: 9.1093837139e-31,
			m_p: 1.67262192595e-27,
			m_n: 1.67492750056e-27,
			u_amu: 1.66053906892e-27,
			k_C: 1 / (4 * Math.PI * 8.8541878188e-12),
			mu_N: 5.0507837393e-27,
		};

		assert.equal(Object.keys(BUILTIN_CONSTANTS).length, 21);

		for (const [name, expected] of Object.entries(newConstants)) {
			const res = evaluateMathRequest({ expression: name });
			assertApprox(res.value, expected, Math.abs(expected) * 1e-14 + 1e-40, name);
			assert.ok(res.constantsUsed[name], `constantsUsed tartalmazza: ${name}`);
			assert.equal(res.constantsUsed[name]!.value, expected);
			assert.ok(res.constantsUsed[name]!.unit.length > 0);
		}

		// vars felülírás ellenőrzés
		const overridden = evaluateMathRequest({
			expression: "sigma_SB + k_C",
			vars: { sigma_SB: 5.67e-8, k_C: 9e9 },
		});
		assertApprox(overridden.value, 9e9 + 5.67e-8, 1e-10);
		assert.equal(overridden.varsUsed.sigma_SB?.overridesConstant, true);
		assert.equal(overridden.varsUsed.k_C?.overridesConstant, true);
		assert.equal(overridden.constantsUsed.sigma_SB, undefined);
		assert.equal(overridden.constantsUsed.k_C, undefined);
	});

	it("sum/mean/var/stdev/pstdev pontosak, törlődés-, NaN- és túlcsordulás-védettek, és betartják az aritás-/64-arg korlátokat", () => {
		assert.equal(evaluateMathRequest({ expression: "sum(1, 2, 3, 4)" }).value, 10);
		assert.equal(evaluateMathRequest({ expression: "sum(42)" }).value, 42);
		assert.equal(evaluateMathRequest({ expression: "mean(2, 4, 6, 8)" }).value, 5);
		assert.equal(evaluateMathRequest({ expression: "mean(1e308, -1e308)" }).value, 0);
		assert.equal(evaluateMathRequest({ expression: "mean(1e308, 1e308)" }).value, 1e308);
		assertApprox(evaluateMathRequest({ expression: "var(2, 4, 4, 4, 5, 5, 7, 9)" }).value, 32 / 7, 1e-14, "var");
		assert.equal(evaluateMathRequest({ expression: "var(1e308, 1e308)" }).value, 0);
		assertApprox(
			evaluateMathRequest({ expression: "stdev(2, 4, 4, 4, 5, 5, 7, 9)" }).value,
			Math.sqrt(32 / 7),
			1e-14,
			"stdev",
		);
		assert.equal(evaluateMathRequest({ expression: "stdev(5, 5)" }).value, 0);
		assert.equal(evaluateMathRequest({ expression: "pstdev(2, 4, 4, 4, 5, 5, 7, 9)" }).value, 2);
		assert.equal(evaluateMathRequest({ expression: "pstdev(42)" }).value, 0);

		// Nagy eltolás (katasztrofális törlődés elleni védelem)
		assert.equal(evaluateMathRequest({ expression: "stdev(1e9 + 1, 1e9 + 2, 1e9 + 3)" }).value, 1);

		// Extrém skála overflow- és underflow-védelem
		const huge2 = evaluateMathRequest({ expression: "stdev(1e200, -1e200)" }).value;
		assertApprox(huge2, Math.SQRT2 * 1e200, 1e186, "stdev(1e200, -1e200)");

		const huge3 = evaluateMathRequest({ expression: "stdev(1.5e308, 1.5e308, -1.5e308)" }).value;
		assert.equal(Number.isFinite(huge3), true);
		assertApprox(huge3, Math.sqrt(3) * 1e308, 1e294, "stdev(1.5e308, 1.5e308, -1.5e308)");

		const tiny2 = evaluateMathRequest({ expression: "stdev(1e-200, -1e-200)" }).value;
		assertApprox(tiny2, Math.SQRT2 * 1e-200, 1e-214, "stdev(1e-200, -1e-200)");

		// sum(1e308, 1e308) -> tiszta Infinity túlcsordulás (nem NaN!)
		assert.throws(
			() => evaluateMathRequest({ expression: "sum(1e308, 1e308)" }),
			(err: unknown) => err instanceof Error && /Infinity/i.test(err.message) && !/NaN/i.test(err.message),
		);

		// Arity és 64-arg korlátok
		for (const bad of ["sum()", "mean()", "pstdev()", "var()", "var(5)", "stdev()", "stdev(5)"]) {
			assert.throws(() => evaluateMathRequest({ expression: bad }), `Arity hiba szükséges: ${bad}`);
		}

		const args64 = Array(64).fill("1").join(",");
		assert.equal(evaluateMathRequest({ expression: `sum(${args64})` }).value, 64);

		const args65 = Array(65).fill("1").join(",");
		for (const fn of ["sum", "mean", "var", "stdev", "pstdev"]) {
			assert.throws(
				() => evaluateMathRequest({ expression: `${fn}(${args65})` }),
				`65 argumentumot el kell utasítani: ${fn}`,
			);
		}
	});
});
