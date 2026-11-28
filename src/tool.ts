import type { PluginAgentKind, PluginTools } from "learnharness-plugin-api";
import { evaluateMathRequest, type MathMode, type MathRequest, type MathResult } from "./ast-engine.ts";
import {
	MAX_INPUT_LENGTH,
	MAX_INTEGRATE_STEPS,
	MAX_SOLVE_ITERATIONS,
	MAX_SOLVE_TOLERANCE,
	MAX_VARS,
	MIN_INTEGRATE_STEPS,
	MIN_SOLVE_TOLERANCE,
} from "./constants.ts";

export const MATH_AGENT_KINDS: readonly PluginAgentKind[] = ["teacher", "practice"];

export const MATH_INSTRUCTIONS = [
	"Numerikus számítások, képletek, hatványok, logaritmusok, mértékegység-átszámítások, gyökök és integrálok eredményét és mintamegoldását mindig ellenőrizd a math_calculate eszközzel — ne számolj fejből.",
	"Ha adott konstanshoz közelítő értéket használsz (pl. c = 3e8 vagy g0 = 9.81), add át explicit a vars paraméterben, különben a pontos SI alapállandók érvényesülnek.",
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
			enum: ["eval", "solve_root", "integrate"],
			description:
				"Számítási mód: 'eval' — alapértelmezett, 'solve_root' — 1D bisection f(x)=0, 'integrate' — összetett Simpson.",
		},
		vars: {
			type: "object",
			additionalProperties: { type: "number" },
			maxProperties: MAX_VARS,
			description: "Változó-értékek vagy SI állandók explicit felülírása (pl. { x: 2, c: 3e8 }).",
		},
		variable: {
			type: "string",
			maxLength: 64,
			description: "Független változó neve solve_root és integrate módban (alapértelmezett: 'x').",
		},
		lower: {
			type: "number",
			description: "Alsó intervallumhatár solve_root és integrate módban.",
		},
		upper: {
			type: "number",
			description: "Felső intervallumhatár solve_root és integrate módban.",
		},
		tolerance: {
			type: "number",
			minimum: MIN_SOLVE_TOLERANCE,
			maximum: MAX_SOLVE_TOLERANCE,
			description: "Konvergencia-tolerancia solve_root módban (alapértelmezett: 1e-12).",
		},
		steps: {
			type: "integer",
			minimum: MIN_INTEGRATE_STEPS,
			maximum: MAX_INTEGRATE_STEPS,
			description: "Páros lépésszám integrate módban (2..200, alapértelmezett: 100).",
		},
		maxIterations: {
			type: "integer",
			minimum: 1,
			maximum: MAX_SOLVE_ITERATIONS,
			description: "Maximális bisection iterációszám solve_root módban (1..80, alapértelmezett: 80).",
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
	if (obj.mode !== undefined && obj.mode !== "eval" && obj.mode !== "solve_root" && obj.mode !== "integrate") {
		throw new Error(`Érvénytelen mode: "${String(obj.mode)}".`);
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
	};
}

function formatResultText(res: MathResult): string {
	const parts: string[] = [];
	if (res.mode === "solve_root") {
		parts.push(
			`gyök (${res.variable} ∈ [${res.lower}, ${res.upper}]): ${res.expression} = 0 => ${res.variable} = ${res.formatted.decimal} (${res.formatted.scientific})`,
		);
		parts.push(
			`iteráció: ${res.iterations}, maradék: ${res.residual}, konvergált: ${res.converged ? "igen" : "nem"}`,
		);
	} else if (res.mode === "integrate") {
		parts.push(
			`∫[${res.lower}, ${res.upper}] (${res.expression}) d${res.variable} = ${res.formatted.decimal} (${res.formatted.scientific})`,
		);
		parts.push(`Simpson lépésszám: ${res.steps}`);
	} else {
		parts.push(`${res.expression} = ${res.formatted.decimal} (${res.formatted.scientific})`);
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
			"Biztonságos, determinisztikus AST matematikai számoló (eval, solve_root, integrate) 26 függvénnyel és 13 SI alapállandóval (pi, e, c, h, hbar, k_B, N_A, R, e_q, F, g0, eps0, mu0).",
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
