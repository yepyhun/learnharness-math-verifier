import type { PluginAgentKind, PluginTools } from "learnharness-plugin-api";
import { evaluateMathRequest, type MathMode, type MathRequest, type MathResult } from "./ast-engine.ts";
import {
	formatNumberPair,
	formatScientificSuffix,
	MAX_INPUT_LENGTH,
	MAX_INTEGRATE_STEPS,
	MAX_SOLVE_ITERATIONS,
	MAX_SOLVE_TOLERANCE,
	MAX_UNIT_LENGTH,
	MAX_VARS,
	MIN_INTEGRATE_STEPS,
	MIN_SOLVE_TOLERANCE,
} from "./constants.ts";

export const MATH_AGENT_KINDS: readonly PluginAgentKind[] = ["teacher", "practice"];

export const MATH_INSTRUCTIONS = [
	"Numerikus számítások, képletek, hatványok, logaritmusok, mértékegység-átszámítások, gyökök és integrálok eredményét és mintamegoldását mindig ellenőrizd a math_calculate eszközzel — ne számolj fejből.",
	"Nem kvantitatív témákban ne hívd a math_calculate eszközt triviális hétköznapi fejszámolásra vagy nyilvánvaló idő-/darabszám-tényekre (pl. 1/3 óra = 20 perc, egyszerű darabszámok).",
	"Ha adott konstanshoz közelítő értéket használsz (pl. c = 3e8 vagy g0 = 9.81), add át explicit a vars paraméterben, különben a pontos SI alapállandók érvényesülnek.",
	"Vegyes vagy nem-SI mértékegységek (pl. nm, Å, eV, mmHg, cP, °C, L, Ci, Gy, Sv, M, rpm, arcmin) esetén számítás előtt váltsd át az adatokat SI-re a math_calculate (mode: 'convert_unit', fromUnit, toUnit — vagy toUnit: 'SI') móddal; ΔT-hez K-t, Celsius/Fahrenheithez °C/°F vagy degC/degF-et használj (C = coulomb, rad = radián).",
	"Ha a convert_unit dimenzióhibával utasít el két mennyiséget (pl. nm vs eV, eV vs kJ/mol vagy Hz vs rad/s), ne kényszeríts átszámítást, hanem alkalmazd a megfelelő fizikai összefüggést (pl. E = h*c/λ, N_A, ω = 2*pi*f).",
].join("\n");

export const MATH_CALCULATE_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["expression"],
	properties: {
		expression: {
			type: "string",
			minLength: 1,
			maxLength: MAX_INPUT_LENGTH,
			description:
				"Kiértékelendő matematikai kifejezés (pl. '2^3^2', 'exp(-x^2 / 2) / sqrt(2 * pi)', 'h * c / (500e-9)'). Implicit szorzás nem támogatott; használj '*' jelet.",
		},
		mode: {
			type: "string",
			enum: ["eval", "solve_root", "integrate", "convert_unit"],
			description:
				"Számítási mód: 'eval' — alapértelmezett, 'solve_root' — 1D bisection f(x)=0, 'integrate' — adaptív Gauss–Kronrod (G7–K15) numerikus integrálás, 'convert_unit' — determinisztikus SI mértékegység-átváltás.",
		},
		vars: {
			type: "object",
			additionalProperties: { type: "number" },
			maxProperties: MAX_VARS,
			description: "Változó-értékek vagy SI állandók explicit felülírása (pl. { x: 2, c: 3e8 }).",
		},
		variable: {
			type: "string",
			minLength: 1,
			maxLength: 64,
			pattern: "^[A-Za-z_][A-Za-z0-9_]*$",
			description: "Független változó neve solve_root és integrate módban (alapértelmezett: 'x').",
		},
		lower: {
			type: "number",
			description: "Alsó intervallumhatár (solve_root és integrate módban kötelező; futásidő validálja).",
		},
		upper: {
			type: "number",
			description: "Felső intervallumhatár (solve_root és integrate módban kötelező; futásidő validálja).",
		},
		tolerance: {
			type: "number",
			minimum: MIN_SOLVE_TOLERANCE,
			maximum: MAX_SOLVE_TOLERANCE,
			description:
				"Relatív konvergencia-tolerancia solve_root (alapértelmezett: 1e-12) és opcionálisan integrate (alapértelmezett: 1e-8) módban (1e-15..1e-1).",
		},
		steps: {
			type: "integer",
			minimum: MIN_INTEGRATE_STEPS,
			maximum: MAX_INTEGRATE_STEPS,
			multipleOf: 2,
			description:
				"Páros egész panel-keret integrate módban (2..200, alapértelmezett: 100; max. max(3, steps/2) adaptív G7–K15 panel).",
		},
		maxIterations: {
			type: "integer",
			minimum: 1,
			maximum: MAX_SOLVE_ITERATIONS,
			description: "Maximális bisection iterációszám solve_root módban (1..80, alapértelmezett: 80).",
		},
		fromUnit: {
			type: "string",
			minLength: 1,
			maxLength: MAX_UNIT_LENGTH,
			description:
				"Forrás mértékegység convert_unit módban (pl. 'nm', 'mmHg', 'cP', '°C', 'kJ/(mol*K)', 'mM', 'rpm').",
		},
		toUnit: {
			type: "string",
			minLength: 1,
			maxLength: MAX_UNIT_LENGTH,
			description:
				"Cél mértékegység convert_unit módban (pl. 'm', 'kPa', 'K', 'rad/s'), vagy 'SI' (kis-/nagybetű független) az automatikus koherens SI alapegységre normáláshoz.",
		},
	},
} as const;

type NativeTool = ReturnType<PluginTools["create"]>[number];

const ALLOWED_PARAM_KEYS = new Set([
	"expression",
	"mode",
	"vars",
	"variable",
	"lower",
	"upper",
	"tolerance",
	"steps",
	"maxIterations",
	"fromUnit",
	"toUnit",
]);

function parseToolParams(rawParams: unknown): MathRequest {
	if (rawParams === null || typeof rawParams !== "object" || Array.isArray(rawParams)) {
		throw new Error("A math_calculate paraméterének objektumnak kell lennie.");
	}
	const keys = Object.getOwnPropertyNames(rawParams);
	for (const key of keys) {
		if (!ALLOWED_PARAM_KEYS.has(key)) {
			throw new Error(`Ismeretlen math_calculate paraméter: "${key}".`);
		}
	}
	const obj = rawParams as Record<string, unknown>;
	if (typeof obj.expression !== "string") {
		throw new Error("Hiányzó vagy érvénytelen expression paraméter.");
	}
	if (
		obj.mode !== undefined &&
		obj.mode !== "eval" &&
		obj.mode !== "solve_root" &&
		obj.mode !== "integrate" &&
		obj.mode !== "convert_unit"
	) {
		throw new Error(`Érvénytelen mode: "${String(obj.mode)}".`);
	}
	if (obj.fromUnit !== undefined && typeof obj.fromUnit !== "string") {
		throw new Error("Érvénytelen fromUnit paraméter (szöveg szükséges).");
	}
	if (obj.toUnit !== undefined && typeof obj.toUnit !== "string") {
		throw new Error("Érvénytelen toUnit paraméter (szöveg szükséges).");
	}

	return {
		expression: obj.expression,
		mode: obj.mode as MathMode | undefined,
		vars: obj.vars as Record<string, number> | undefined,
		variable: obj.variable as string | undefined,
		lower: obj.lower as number | undefined,
		upper: obj.upper as number | undefined,
		tolerance: obj.tolerance as number | undefined,
		steps: obj.steps as number | undefined,
		maxIterations: obj.maxIterations as number | undefined,
		fromUnit: obj.fromUnit as string | undefined,
		toUnit: obj.toUnit as string | undefined,
	};
}

function formatResultText(res: MathResult): string {
	const parts: string[] = [];
	const sciSuffix = formatScientificSuffix(res.value, res.formatted);

	if (res.mode === "solve_root") {
		if (res.converged === false) {
			parts.push(
				`FIGYELEM — nem konvergált gyökkeresés (${res.variable} ∈ [${res.lower}, ${res.upper}]): ${res.expression} = 0`,
			);
			parts.push(`közelítés (NEM hitelesített): ${res.variable} ≈ ${res.formatted.decimal} ${sciSuffix}`);
			parts.push(`iteráció: ${res.iterations}, maradék: ${res.residual}, konvergált: nem`);
			if (res.warning) {
				parts.push(`ok: ${res.warning}`);
			}
		} else {
			parts.push(
				`gyök (${res.variable} ∈ [${res.lower}, ${res.upper}]): ${res.expression} = 0 => ${res.variable} = ${res.formatted.decimal} ${sciSuffix}`,
			);
			parts.push(`iteráció: ${res.iterations}, maradék: ${res.residual}, konvergált: igen`);
		}
	} else if (res.mode === "integrate") {
		const errSci = formatNumberPair(res.errorEstimate ?? 0).scientific;
		if (res.converged === false) {
			parts.push(
				`FIGYELEM — nem konvergált integrálás ∫[${res.lower}, ${res.upper}] (${res.expression}) d${res.variable}`,
			);
			parts.push(`közelítés (NEM hitelesített): ≈ ${res.formatted.decimal} ${sciSuffix}`);
			parts.push(
				`adaptív G7-K15 (${res.panels ?? 0} panel, lépéskeret: ${res.steps}, becsült hiba ≤ ${errSci})`,
			);
			parts.push("konvergált: nem");
			if (res.warning) {
				parts.push(`ok: ${res.warning}`);
			}
		} else {
			parts.push(
				`∫[${res.lower}, ${res.upper}] (${res.expression}) d${res.variable} = ${res.formatted.decimal} ${sciSuffix}`,
			);
			parts.push(
				`adaptív G7-K15 (${res.panels ?? 0} panel, lépéskeret: ${res.steps}, becsült hiba ≤ ${errSci})`,
			);
		}
	} else if (res.mode === "convert_unit") {
		const fromLabel = res.fromUnit ?? "";
		const toLabel = res.toUnit ?? "";
		const inDec = res.inputFormatted?.decimal ?? formatNumberPair(res.inputValue ?? 0).decimal;
		const lhs =
			res.expression.trim() !== inDec ? `${res.expression} (= ${inDec}) ${fromLabel}` : `${inDec} ${fromLabel}`;
		parts.push(`${lhs} = ${res.formatted.decimal} ${toLabel} ${sciSuffix}`);
		if (res.dimension) {
			parts.push(`dimenzió: ${res.dimension}`);
		}
		if (res.isAffine) {
			parts.push("affin átváltás");
		} else if (
			typeof res.conversionFactor === "number" &&
			Number.isFinite(res.conversionFactor) &&
			res.conversionFactor > 0
		) {
			parts.push(`szorzó: ×${formatNumberPair(res.conversionFactor).decimal}`);
		}
	} else {
		parts.push(`${res.expression} = ${res.formatted.decimal} ${sciSuffix}`);
	}

	const constEntries = Object.entries(res.constantsUsed);
	if (constEntries.length > 0) {
		parts.push(
			`SI állandók: ${constEntries.map(([k, v]) => `${k}=${v.value} ${v.unit}`).join(", ")}`,
		);
	}
	const varEntries = Object.entries(res.varsUsed);
	if (varEntries.length > 0) {
		parts.push(
			`változók: ${varEntries
				.map(([k, v]) => `${k}=${v.value}${v.overridesConstant ? " (felülírva)" : ""}`)
				.join(", ")}`,
		);
	}
	return parts.join(" | ");
}

export function createMathCalculateTool(): NativeTool {
	return {
		name: "math_calculate",
		label: "Matematikai ellenőrző",
		description:
			"Biztonságos, determinisztikus AST matematikai számoló és SI mértékegység-átváltó (eval, solve_root, integrate, convert_unit + toUnit: 'SI') 34 függvénnyel (beleértve arcsin/arccos/arctan és sum/mean/var/stdev/pstdev) és 21 CODATA 2022 SI alapállandóval.",
		parameters: MATH_CALCULATE_SCHEMA as unknown as NativeTool["parameters"],
		executionMode: "parallel",
		replay: "safe",
		async execute(_toolCallId: string, rawParams: unknown, signal?: AbortSignal) {
			const request = parseToolParams(rawParams);
			const result = evaluateMathRequest(request, signal);
			return {
				content: [{ type: "text", text: formatResultText(result) }],
				details: result,
			};
		},
	};
}
