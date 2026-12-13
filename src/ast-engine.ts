import {
	BUILTIN_CONSTANTS,
	DEFAULT_INTEGRATE_STEPS,
	DEFAULT_INTEGRATE_TOLERANCE,
	DEFAULT_SOLVE_TOLERANCE,
	FORBIDDEN_IDENTIFIERS,
	formatNumberPair,
	hasBuiltinConstant,
	MAX_AST_DEPTH,
	MAX_AST_NODES,
	MAX_EVAL_STEPS,
	MAX_INPUT_LENGTH,
	MAX_INTEGRATE_STEPS,
	MAX_SOLVE_ITERATIONS,
	MAX_SOLVE_TOLERANCE,
	MAX_STATS_ARGS,
	MAX_TOTAL_STEPS,
	MAX_VARS,
	MIN_INTEGRATE_STEPS,
	MIN_SOLVE_TOLERANCE,
	normalizeZero,
	VARIABLE_NAME_PATTERN,
	type FormattedNumberPair,
} from "./constants.ts";
import { convertUnitValue, type DimVec } from "./unit-engine.ts";

export type MathMode = "eval" | "solve_root" | "integrate" | "convert_unit";

export interface MathRequest {
	expression: string;
	mode?: MathMode;
	vars?: Record<string, number>;
	variable?: string;
	lower?: number;
	upper?: number;
	tolerance?: number;
	steps?: number;
	maxIterations?: number;
	fromUnit?: string;
	toUnit?: string;
}

export interface UsedConstant {
	value: number;
	unit: string;
}

export interface UsedVar {
	value: number;
	overridesConstant?: boolean;
}

export interface MathResult {
	mode: MathMode;
	expression: string;
	value: number;
	formatted: FormattedNumberPair;
	constantsUsed: Record<string, UsedConstant>;
	varsUsed: Record<string, UsedVar>;
	variable?: string;
	lower?: number;
	upper?: number;
	residual?: number;
	iterations?: number;
	bracketWidth?: number;
	converged?: boolean;
	steps?: number;
	panels?: number;
	errorEstimate?: number;
	warning?: string;
	inputValue?: number;
	inputFormatted?: FormattedNumberPair;
	fromUnit?: string;
	toUnit?: string;
	siCanonical?: string;
	dimension?: string;
	dimensionVector?: DimVec;
	conversionFactor?: number;
	isAffine?: boolean;
}

export interface StepBudget {
	steps: number;
	limit: number;
}

export type AstNode =
	| { kind: "number"; value: number }
	| { kind: "ident"; name: string }
	| { kind: "unary"; op: "+" | "-"; operand: AstNode }
	| { kind: "binary"; op: "+" | "-" | "*" | "/" | "^"; left: AstNode; right: AstNode }
	| { kind: "call"; name: string; args: AstNode[] };

type TokenKind =
	| "number"
	| "ident"
	| "plus"
	| "minus"
	| "star"
	| "slash"
	| "caret"
	| "lparen"
	| "rparen"
	| "comma"
	| "eof";

interface Token {
	kind: TokenKind;
	pos: number;
	text: string;
	value?: number;
}

function isDigit(code: number): boolean {
	return code >= 48 && code <= 57;
}

function isIdentStart(code: number): boolean {
	return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

function isIdentPart(code: number): boolean {
	return isIdentStart(code) || isDigit(code);
}

function isWhitespace(code: number): boolean {
	return code === 32 || code === 9 || code === 10 || code === 13;
}

function tokenize(input: string): Token[] {
	const tokens: Token[] = [];
	const len = input.length;
	let i = 0;

	while (i < len) {
		const code = input.charCodeAt(i);
		if (isWhitespace(code)) {
			i += 1;
			continue;
		}

		const start = i;

		if (isDigit(code) || (code === 46 && i + 1 < len && isDigit(input.charCodeAt(i + 1)))) {
			let hasDot = false;
			let hasNonZeroMantissaDigit = false;
			while (i < len && isDigit(input.charCodeAt(i))) {
				if (input.charCodeAt(i) !== 48) hasNonZeroMantissaDigit = true;
				i += 1;
			}
			if (i < len && input.charCodeAt(i) === 46) {
				hasDot = true;
				i += 1;
				while (i < len && isDigit(input.charCodeAt(i))) {
					if (input.charCodeAt(i) !== 48) hasNonZeroMantissaDigit = true;
					i += 1;
				}
			}
			if (i < len && input.charCodeAt(i) === 46) {
				throw new Error(`Érvénytelen számformátum (több tizedespont) a(z) ${i + 1}. pozíción.`);
			}
			if (i < len && (input.charCodeAt(i) === 101 || input.charCodeAt(i) === 69)) {
				i += 1;
				if (i < len && (input.charCodeAt(i) === 43 || input.charCodeAt(i) === 45)) {
					i += 1;
				}
				const expDigitsStart = i;
				while (i < len && isDigit(input.charCodeAt(i))) i += 1;
				if (i === expDigitsStart) {
					throw new Error(`Hiányzó kitevő a tudományos jelölésben a(z) ${start + 1}. pozíción.`);
				}
				if (i < len && input.charCodeAt(i) === 46) {
					throw new Error(`Érvénytelen tizedespont a kitevőben a(z) ${i + 1}. pozíción.`);
				}
			}
			const raw = input.slice(start, i);
			if (hasDot && raw === ".") {
				throw new Error(`Érvénytelen szám a(z) ${start + 1}. pozíción.`);
			}
			const value = Number(raw);
			if (!Number.isFinite(value)) {
				throw new Error(`A számliterál túlcsordul (nem véges): "${raw}" a(z) ${start + 1}. pozíción.`);
			}
			if (value === 0 && hasNonZeroMantissaDigit) {
				throw new Error(
					`A számliterál alulcsordul (IEEE-754 0-ra kerekítődött): "${raw}" a(z) ${start + 1}. pozíción.`,
				);
			}
			tokens.push({ kind: "number", pos: start, text: raw, value });
			continue;
		}

		if (isIdentStart(code)) {
			i += 1;
			while (i < len && isIdentPart(input.charCodeAt(i))) i += 1;
			const text = input.slice(start, i);
			tokens.push({ kind: "ident", pos: start, text });
			continue;
		}

		switch (code) {
			case 43:
				tokens.push({ kind: "plus", pos: start, text: "+" });
				i += 1;
				break;
			case 45:
				tokens.push({ kind: "minus", pos: start, text: "-" });
				i += 1;
				break;
			case 42:
				tokens.push({ kind: "star", pos: start, text: "*" });
				i += 1;
				break;
			case 47:
				tokens.push({ kind: "slash", pos: start, text: "/" });
				i += 1;
				break;
			case 94:
				tokens.push({ kind: "caret", pos: start, text: "^" });
				i += 1;
				break;
			case 40:
				tokens.push({ kind: "lparen", pos: start, text: "(" });
				i += 1;
				break;
			case 41:
				tokens.push({ kind: "rparen", pos: start, text: ")" });
				i += 1;
				break;
			case 44:
				tokens.push({ kind: "comma", pos: start, text: "," });
				i += 1;
				break;
			default:
				throw new Error(`Váratlan karakter "${input[i]}" a(z) ${start + 1}. pozíción.`);
		}
	}

	tokens.push({ kind: "eof", pos: len, text: "" });
	return tokens;
}

export function parseExpression(input: string): AstNode {
	if (typeof input !== "string") {
		throw new Error("A kifejezésnek szövegnek (string) kell lennie.");
	}
	if (input.length > MAX_INPUT_LENGTH) {
		throw new Error(`A kifejezés hossza (${input.length}) meghaladja a megengedett korlátot (${MAX_INPUT_LENGTH}).`);
	}
	if (input.trim().length === 0) {
		throw new Error("A kifejezés nem lehet üres.");
	}

	const tokens = tokenize(input);
	let cursor = 0;
	let depth = 0;
	let nodeCount = 0;

	const peek = (): Token => tokens[cursor]!;
	const consume = (): Token => {
		const tok = tokens[cursor]!;
		cursor += 1;
		return tok;
	};

	const trackNode = <T extends AstNode>(node: T): T => {
		nodeCount += 1;
		if (nodeCount > MAX_AST_NODES) {
			throw new Error(`A kifejezés csomópontszáma meghaladja a megengedett korlátot (${MAX_AST_NODES}).`);
		}
		return node;
	};

	const enterDepth = (): void => {
		depth += 1;
		if (depth > MAX_AST_DEPTH) {
			throw new Error(`A kifejezés beágyazási mélysége meghaladja a megengedett korlátot (${MAX_AST_DEPTH}).`);
		}
	};

	const leaveDepth = (): void => {
		depth -= 1;
	};

	const parseExpr = (): AstNode => parseAddSub();

	const parseAddSub = (): AstNode => {
		let left = parseMulDiv();
		while (peek().kind === "plus" || peek().kind === "minus") {
			const opTok = consume();
			const right = parseMulDiv();
			left = trackNode({
				kind: "binary",
				op: opTok.kind === "plus" ? "+" : "-",
				left,
				right,
			});
		}
		return left;
	};

	const parseMulDiv = (): AstNode => {
		let left = parseUnary();
		while (peek().kind === "star" || peek().kind === "slash") {
			const opTok = consume();
			const right = parseUnary();
			left = trackNode({
				kind: "binary",
				op: opTok.kind === "star" ? "*" : "/",
				left,
				right,
			});
		}
		return left;
	};

	const parseUnary = (): AstNode => {
		if (peek().kind === "plus" || peek().kind === "minus") {
			const opTok = consume();
			enterDepth();
			try {
				const operand = parseUnary();
				return trackNode({
					kind: "unary",
					op: opTok.kind === "plus" ? "+" : "-",
					operand,
				});
			} finally {
				leaveDepth();
			}
		}
		return parsePower();
	};

	const parsePower = (): AstNode => {
		const base = parsePrimary();
		if (peek().kind === "caret") {
			consume();
			enterDepth();
			try {
				const exponent = parseUnary();
				return trackNode({
					kind: "binary",
					op: "^",
					left: base,
					right: exponent,
				});
			} finally {
				leaveDepth();
			}
		}
		return base;
	};

	const parsePrimary = (): AstNode => {
		const tok = peek();
		if (tok.kind === "number") {
			consume();
			return trackNode({ kind: "number", value: tok.value! });
		}

		if (tok.kind === "ident") {
			consume();
			if (peek().kind === "lparen") {
				consume();
				enterDepth();
				try {
					const args: AstNode[] = [];
					if (peek().kind !== "rparen") {
						args.push(parseExpr());
						while (peek().kind === "comma") {
							consume();
							args.push(parseExpr());
						}
					}
					if (peek().kind !== "rparen") {
						throw new Error(`Hiányzó záró zárójel ")" a(z) "${tok.text}" hívásban a(z) ${peek().pos + 1}. pozíción.`);
					}
					consume();
					return trackNode({ kind: "call", name: tok.text, args });
				} finally {
					leaveDepth();
				}
			}
			return trackNode({ kind: "ident", name: tok.text });
		}

		if (tok.kind === "lparen") {
			consume();
			enterDepth();
			try {
				const inner = parseExpr();
				if (peek().kind !== "rparen") {
					throw new Error(`Hiányzó záró zárójel ")" a(z) ${peek().pos + 1}. pozíción.`);
				}
				consume();
				return inner;
			} finally {
				leaveDepth();
			}
		}

		if (tok.kind === "eof") {
			throw new Error(`Váratlan kifejezés-vég a(z) ${tok.pos + 1}. pozíción.`);
		}
		throw new Error(`Váratlan token "${tok.text}" a(z) ${tok.pos + 1}. pozíción.`);
	};

	const ast = parseExpr();
	const trailing = peek();
	if (trailing.kind !== "eof") {
		if (trailing.kind === "ident" || trailing.kind === "lparen" || trailing.kind === "number") {
			throw new Error(
				`Váratlan token "${trailing.text}" a(z) ${trailing.pos + 1}. pozíción (implicit szorzás nem támogatott, használj "*" jelet).`,
			);
		}
		throw new Error(`Váratlan token "${trailing.text}" a(z) ${trailing.pos + 1}. pozíción.`);
	}

	return ast;
}

type BuiltinFn = (args: number[]) => number;

function requireArity(name: string, args: number[], expected: number): void {
	if (args.length !== expected) {
		throw new Error(`A(z) ${name}() függvény pontosan ${expected} argumentumot vár (${args.length} kapott).`);
	}
}

function assertFinite(value: number, context: string): number {
	if (!Number.isFinite(value)) {
		throw new Error(`Nem véges eredmény (${String(value)}): ${context}.`);
	}
	return value;
}

function requireStatsArity(name: string, args: number[], minArgs: number): void {
	if (args.length < minArgs) {
		throw new Error(`A(z) ${name}() függvény legalább ${minArgs} argumentumot vár (${args.length} kapott).`);
	}
	if (args.length > MAX_STATS_ARGS) {
		throw new Error(
			`A(z) ${name}() függvény legfeljebb ${MAX_STATS_ARGS} argumentumot fogad el (${args.length} kapott).`,
		);
	}
}

function neumaierSum(values: readonly number[], context: string): number {
	let sum = 0;
	let comp = 0;
	for (let i = 0; i < values.length; i += 1) {
		const x = values[i]!;
		const t = sum + x;
		if (!Number.isFinite(t)) {
			throw new Error(`Nem véges eredmény (${String(t)}): ${context}.`);
		}
		if (Math.abs(sum) >= Math.abs(x)) {
			comp += sum - t + x;
		} else {
			comp += x - t + sum;
		}
		sum = t;
	}
	return assertFinite(sum + comp, context);
}

function computeMaxAbs(values: readonly number[]): number {
	let m = 0;
	for (let i = 0; i < values.length; i += 1) {
		const a = Math.abs(values[i]!);
		if (a > m) m = a;
	}
	return m;
}

function computeMean(args: readonly number[]): number {
	const maxAbs = computeMaxAbs(args);
	if (maxAbs === 0) return 0;
	if (maxAbs > 1e150 || maxAbs < 1e-150) {
		const scaled = new Array<number>(args.length);
		for (let i = 0; i < args.length; i += 1) {
			scaled[i] = args[i]! / maxAbs;
		}
		return assertFinite((neumaierSum(scaled, "mean()") / args.length) * maxAbs, "mean()");
	}
	return assertFinite(neumaierSum(args, "mean()") / args.length, "mean()");
}

function computeSpread(args: readonly number[], sample: boolean, wantStd: boolean, name: string): number {
	if (!sample && args.length === 1) return 0;
	const maxAbs = computeMaxAbs(args);
	if (maxAbs === 0) return 0;

	const usePreScale = maxAbs > 1e150 || maxAbs < 1e-150;
	const preScale = usePreScale ? maxAbs : 1;
	const xs = usePreScale ? args.map((v) => v / preScale) : args;
	const mean = neumaierSum(xs, `${name}()`) / xs.length;

	const diffs = new Array<number>(xs.length);
	let diffScale = 0;
	for (let i = 0; i < xs.length; i += 1) {
		const d = xs[i]! - mean;
		diffs[i] = d;
		const ad = Math.abs(d);
		if (ad > diffScale) diffScale = ad;
	}
	if (diffScale === 0) return 0;

	const sq = new Array<number>(xs.length);
	for (let i = 0; i < xs.length; i += 1) {
		const nd = diffs[i]! / diffScale;
		sq[i] = nd * nd;
	}
	const sumSq = neumaierSum(sq, `${name}()`);
	const denom = sample ? xs.length - 1 : xs.length;
	const meanSq = sumSq / denom;

	if (wantStd) {
		const scaledStd = diffScale * Math.sqrt(meanSq);
		return assertFinite(usePreScale ? scaledStd * preScale : scaledStd, `${name}()`);
	}
	const scaledVar = diffScale * meanSq * diffScale;
	if (scaledVar === 0) return 0;
	return assertFinite(usePreScale ? scaledVar * preScale * preScale : scaledVar, `${name}()`);
}

const VARIADIC_BUDGET_FUNCTIONS: ReadonlySet<string> = new Set([
	"min",
	"max",
	"sum",
	"mean",
	"var",
	"stdev",
	"pstdev",
]);

const BUILTIN_FUNCTIONS = new Map<string, BuiltinFn>([
	[
		"sqrt",
		(args) => {
			requireArity("sqrt", args, 1);
			const x = args[0]!;
			if (x < 0) throw new Error(`Tartományhiba: sqrt(${x}) negatív számon nem értelmezett.`);
			return Math.sqrt(x);
		},
	],
	[
		"cbrt",
		(args) => {
			requireArity("cbrt", args, 1);
			return Math.cbrt(args[0]!);
		},
	],
	[
		"abs",
		(args) => {
			requireArity("abs", args, 1);
			return Math.abs(args[0]!);
		},
	],
	[
		"exp",
		(args) => {
			requireArity("exp", args, 1);
			return assertFinite(Math.exp(args[0]!), `exp(${args[0]})`);
		},
	],
	[
		"ln",
		(args) => {
			requireArity("ln", args, 1);
			const x = args[0]!;
			if (x <= 0) throw new Error(`Tartományhiba: ln(${x}) csak pozitív számra értelmezett.`);
			return Math.log(x);
		},
	],
	[
		"log10",
		(args) => {
			requireArity("log10", args, 1);
			const x = args[0]!;
			if (x <= 0) throw new Error(`Tartományhiba: log10(${x}) csak pozitív számra értelmezett.`);
			return Math.log10(x);
		},
	],
	[
		"log2",
		(args) => {
			requireArity("log2", args, 1);
			const x = args[0]!;
			if (x <= 0) throw new Error(`Tartományhiba: log2(${x}) csak pozitív számra értelmezett.`);
			return Math.log2(x);
		},
	],
	[
		"sin",
		(args) => {
			requireArity("sin", args, 1);
			return Math.sin(args[0]!);
		},
	],
	[
		"cos",
		(args) => {
			requireArity("cos", args, 1);
			return Math.cos(args[0]!);
		},
	],
	[
		"tan",
		(args) => {
			requireArity("tan", args, 1);
			return assertFinite(Math.tan(args[0]!), `tan(${args[0]})`);
		},
	],
	[
		"asin",
		(args) => {
			requireArity("asin", args, 1);
			const x = args[0]!;
			if (x < -1 || x > 1) throw new Error(`Tartományhiba: asin(${x}) csak [-1, 1] intervallumon értelmezett.`);
			return Math.asin(x);
		},
	],
	[
		"acos",
		(args) => {
			requireArity("acos", args, 1);
			const x = args[0]!;
			if (x < -1 || x > 1) throw new Error(`Tartományhiba: acos(${x}) csak [-1, 1] intervallumon értelmezett.`);
			return Math.acos(x);
		},
	],
	[
		"atan",
		(args) => {
			requireArity("atan", args, 1);
			return Math.atan(args[0]!);
		},
	],
	[
		"arcsin",
		(args) => {
			requireArity("arcsin", args, 1);
			const x = args[0]!;
			if (x < -1 || x > 1) throw new Error(`Tartományhiba: arcsin(${x}) csak [-1, 1] intervallumon értelmezett.`);
			return Math.asin(x);
		},
	],
	[
		"arccos",
		(args) => {
			requireArity("arccos", args, 1);
			const x = args[0]!;
			if (x < -1 || x > 1) throw new Error(`Tartományhiba: arccos(${x}) csak [-1, 1] intervallumon értelmezett.`);
			return Math.acos(x);
		},
	],
	[
		"arctan",
		(args) => {
			requireArity("arctan", args, 1);
			return Math.atan(args[0]!);
		},
	],
	[
		"sinh",
		(args) => {
			requireArity("sinh", args, 1);
			return assertFinite(Math.sinh(args[0]!), `sinh(${args[0]})`);
		},
	],
	[
		"cosh",
		(args) => {
			requireArity("cosh", args, 1);
			return assertFinite(Math.cosh(args[0]!), `cosh(${args[0]})`);
		},
	],
	[
		"tanh",
		(args) => {
			requireArity("tanh", args, 1);
			return Math.tanh(args[0]!);
		},
	],
	[
		"floor",
		(args) => {
			requireArity("floor", args, 1);
			return Math.floor(args[0]!);
		},
	],
	[
		"ceil",
		(args) => {
			requireArity("ceil", args, 1);
			return Math.ceil(args[0]!);
		},
	],
	[
		"round",
		(args) => {
			requireArity("round", args, 1);
			return Math.round(args[0]!);
		},
	],
	[
		"deg2rad",
		(args) => {
			requireArity("deg2rad", args, 1);
			const x = args[0]!;
			return Math.abs(x) > 1e300 ? (x / 180) * Math.PI : (x * Math.PI) / 180;
		},
	],
	[
		"rad2deg",
		(args) => {
			requireArity("rad2deg", args, 1);
			const x = args[0]!;
			return Math.abs(x) > 1e300 ? (x / Math.PI) * 180 : (x * 180) / Math.PI;
		},
	],
	[
		"log",
		(args) => {
			if (args.length === 1) {
				throw new Error(
					"A log(x, base) szigorúan 2 argumentumot vár (1 argumentum helyett használd a ln(x) vagy log10(x) függvényt).",
				);
			}
			requireArity("log", args, 2);
			const x = args[0]!;
			const base = args[1]!;
			if (x <= 0) throw new Error(`Tartományhiba: log(${x}, ${base}) értéknek pozitívnak kell lennie.`);
			if (base <= 0 || base === 1) {
				throw new Error(`Tartományhiba: log(${x}, ${base}) alapnak pozitívnak és 1-től különbözőnek kell lennie.`);
			}
			return assertFinite(Math.log(x) / Math.log(base), `log(${x}, ${base})`);
		},
	],
	[
		"pow",
		(args) => {
			requireArity("pow", args, 2);
			return assertFinite(Math.pow(args[0]!, args[1]!), `pow(${args[0]}, ${args[1]})`);
		},
	],
	[
		"atan2",
		(args) => {
			requireArity("atan2", args, 2);
			return Math.atan2(args[0]!, args[1]!);
		},
	],
	[
		"min",
		(args) => {
			if (args.length < 1) throw new Error("A min() függvény legalább 1 argumentumot vár.");
			let best = args[0]!;
			for (let i = 1; i < args.length; i += 1) {
				if (args[i]! < best) best = args[i]!;
			}
			return best;
		},
	],
	[
		"max",
		(args) => {
			if (args.length < 1) throw new Error("A max() függvény legalább 1 argumentumot vár.");
			let best = args[0]!;
			for (let i = 1; i < args.length; i += 1) {
				if (args[i]! > best) best = args[i]!;
			}
			return best;
		},
	],
	[
		"sum",
		(args) => {
			requireStatsArity("sum", args, 1);
			return neumaierSum(args, "sum()");
		},
	],
	[
		"mean",
		(args) => {
			requireStatsArity("mean", args, 1);
			return computeMean(args);
		},
	],
	[
		"var",
		(args) => {
			requireStatsArity("var", args, 2);
			return computeSpread(args, true, false, "var");
		},
	],
	[
		"stdev",
		(args) => {
			requireStatsArity("stdev", args, 2);
			return computeSpread(args, true, true, "stdev");
		},
	],
	[
		"pstdev",
		(args) => {
			requireStatsArity("pstdev", args, 1);
			return computeSpread(args, false, true, "pstdev");
		},
	],
]);

export function validateIdentifierName(name: unknown, label: string): string {
	if (typeof name !== "string" || name.length === 0 || name.length > 64) {
		throw new Error(`Érvénytelen ${label}: 1–64 karakteres azonosító szükséges.`);
	}
	if (FORBIDDEN_IDENTIFIERS.has(name)) {
		throw new Error(`Tiltott ${label}: "${name}".`);
	}
	if (!VARIABLE_NAME_PATTERN.test(name)) {
		throw new Error(`Érvénytelen ${label}: "${name}" (csak betű, számjegy és "_" engedélyezett, nem kezdődhet számmal).`);
	}
	return name;
}

function buildUserVars(rawVars: unknown): Record<string, number> {
	const scope = Object.create(null) as Record<string, number>;
	if (rawVars === undefined) return scope;
	if (rawVars === null || typeof rawVars !== "object" || Array.isArray(rawVars)) {
		throw new Error("A vars paraméternek sima objektumnak kell lennie.");
	}

	const keys = Object.getOwnPropertyNames(rawVars);
	if (keys.length > MAX_VARS) {
		throw new Error(`Túl sok változó (${keys.length}); a megengedett korlát ${MAX_VARS}.`);
	}

	const record = rawVars as Record<string, unknown>;
	for (const key of keys) {
		validateIdentifierName(key, "változónév");
		const val = record[key];
		if (typeof val !== "number" || !Number.isFinite(val)) {
			throw new Error(`A(z) "${key}" változó értékének véges számnak kell lennie.`);
		}
		scope[key] = val;
	}
	return scope;
}

export interface EvalTracker {
	constantsUsed: Record<string, UsedConstant>;
	varsUsed: Record<string, UsedVar>;
	boundVarName?: string;
	boundVarValue?: number;
}

function consumeStep(budget: StepBudget, evalStartSteps: number): void {
	budget.steps += 1;
	if (budget.steps > budget.limit) {
		throw new Error(`A számítási lépésszám meghaladja a megengedett korlátot (${budget.limit}).`);
	}
	if (budget.steps - evalStartSteps > MAX_EVAL_STEPS) {
		throw new Error(`Egyetlen kiértékelés lépésszáma meghaladja a megengedett korlátot (${MAX_EVAL_STEPS}).`);
	}
}

export function evaluateAst(
	ast: AstNode,
	userVars: Record<string, number>,
	budget: StepBudget,
	tracker?: EvalTracker,
): number {
	const evalStartSteps = budget.steps;
	consumeStep(budget, evalStartSteps);

	const evalNode = (node: AstNode): number => {
		switch (node.kind) {
			case "number":
				return node.value;
			case "ident": {
				if (FORBIDDEN_IDENTIFIERS.has(node.name)) {
					throw new Error(`Tiltott azonosító a kifejezésben: "${node.name}".`);
				}
				if (tracker?.boundVarName !== undefined && node.name === tracker.boundVarName) {
					return tracker.boundVarValue!;
				}
				if (Object.prototype.hasOwnProperty.call(userVars, node.name)) {
					const val = userVars[node.name]!;
					if (tracker) {
						tracker.varsUsed[node.name] = hasBuiltinConstant(node.name)
							? { value: val, overridesConstant: true }
							: { value: val };
					}
					return val;
				}
				if (hasBuiltinConstant(node.name)) {
					const entry = BUILTIN_CONSTANTS[node.name]!;
					if (tracker) {
						tracker.constantsUsed[node.name] = { value: entry.value, unit: entry.unit };
					}
					return entry.value;
				}
				throw new Error(`Ismeretlen változó vagy állandó: "${node.name}".`);
			}
			case "unary": {
				consumeStep(budget, evalStartSteps);
				const v = evalNode(node.operand);
				const res = node.op === "-" ? -v : +v;
				return assertFinite(res, `unáris ${node.op}`);
			}
			case "binary": {
				consumeStep(budget, evalStartSteps);
				const left = evalNode(node.left);
				const right = evalNode(node.right);
				let res: number;
				switch (node.op) {
					case "+":
						res = left + right;
						break;
					case "-":
						res = left - right;
						break;
					case "*":
						res = left * right;
						break;
					case "/":
						if (right === 0) {
							throw new Error("Nullával való osztás nem értelmezett.");
						}
						res = left / right;
						break;
					case "^":
						res = Math.pow(left, right);
						break;
				}
				return assertFinite(res, `bináris ${node.op}`);
			}
			case "call": {
				consumeStep(budget, evalStartSteps);
				const fn = BUILTIN_FUNCTIONS.get(node.name);
				if (!fn) {
					throw new Error(`Ismeretlen függvény: "${node.name}".`);
				}
				if (VARIADIC_BUDGET_FUNCTIONS.has(node.name) && node.args.length > 1) {
					for (let i = 1; i < node.args.length; i += 1) {
						consumeStep(budget, evalStartSteps);
					}
				}
				const evaluatedArgs: number[] = [];
				for (let i = 0; i < node.args.length; i += 1) {
					evaluatedArgs.push(evalNode(node.args[i]!));
				}
				const res = fn(evaluatedArgs);
				return assertFinite(res, `${node.name}()`);
			}
		}
	};

	return assertFinite(evalNode(ast), "kiértékelés");
}

function assertNotAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		throw new Error("A számítás megszakítva (aborted).");
	}
}

function requireFiniteBound(value: unknown, name: string): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		throw new Error(`A(z) "${name}" határnak véges számnak kell lennie.`);
	}
	return value;
}

function validateTolerance(value: unknown, fallback: number): number {
	const tolerance = value ?? fallback;
	if (
		typeof tolerance !== "number" ||
		!Number.isFinite(tolerance) ||
		tolerance < MIN_SOLVE_TOLERANCE ||
		tolerance > MAX_SOLVE_TOLERANCE
	) {
		throw new Error(
			`A tolerance ${MIN_SOLVE_TOLERANCE} és ${MAX_SOLVE_TOLERANCE} közötti véges szám legyen.`,
		);
	}
	return tolerance;
}

function safeWidth(lo: number, hi: number): number {
	const w = hi - lo;
	return Number.isFinite(w) ? w : Number.MAX_VALUE;
}

function safeSpan(fa: number, fb: number): number {
	const s = Math.abs(fa) + Math.abs(fb);
	return Number.isFinite(s) ? s : Number.MAX_VALUE;
}

function safeMidpoint(lo: number, hi: number): number {
	return (lo < 0) !== (hi < 0) ? (lo + hi) / 2 : lo + (hi - lo) / 2;
}

function hasContinuousShrink(
	spanHistory: readonly number[],
	currentSpan: number,
	fTol: number,
	fInitScale: number,
): boolean {
	const noiseFloor = Math.min(fTol, 128 * Number.EPSILON * fInitScale);
	if (currentSpan <= noiseFloor) {
		return true;
	}
	const n = spanHistory.length;
	if (n <= 1) {
		return false;
	}
	const checkWindow = (k: number): boolean => {
		const anchor = spanHistory[n - 1 - k]!;
		if (anchor === 0) return currentSpan === 0;
		return currentSpan <= anchor * Math.pow(0.5, k / 6);
	};
	const kShort = Math.min(8, n - 1);
	const kLong = Math.min(20, n - 1);
	return checkWindow(kShort) && checkWindow(kLong);
}

// QUADPACK dqk15 Gauss-Kronrod G7-K15 abscissae and weights on [-1, 1]
const GK_XGK: readonly number[] = [
	0.99145537112081264,
	0.94910791234275852,
	0.86486442335976907,
	0.74153118559939444,
	0.58608723546769113,
	0.40584515137739717,
	0.20778495500789847,
	0.0,
];

const GK_WGK: readonly number[] = [
	0.022935322010529225,
	0.063092092629978553,
	0.10479001032225018,
	0.14065325971552592,
	0.16900472663926790,
	0.19035057806478541,
	0.20443294007529889,
	0.20948214108472783,
];

const GK_WG: readonly number[] = [
	0.12948496616886969,
	0.27970539148927667,
	0.38183005050511894,
	0.41795918367346939,
];

interface GkPanel {
	lo: number;
	hi: number;
	val: number;
	absVal: number;
	err: number;
}

export function evaluateMathRequest(request: MathRequest, signal?: AbortSignal): MathResult {
	assertNotAborted(signal);
	if (!request || typeof request !== "object") {
		throw new Error("Érvénytelen számítási kérés.");
	}

	const mode: MathMode = request.mode ?? "eval";
	if (mode !== "eval" && mode !== "solve_root" && mode !== "integrate" && mode !== "convert_unit") {
		throw new Error(`Ismeretlen számítási mód: "${String(mode)}".`);
	}

	if (mode !== "convert_unit" && (request.fromUnit !== undefined || request.toUnit !== undefined)) {
		throw new Error("A fromUnit és toUnit paraméterek csak mode: 'convert_unit' módban használhatók.");
	}

	const ast = parseExpression(request.expression);
	const userVars = buildUserVars(request.vars);
	const constantsUsed: Record<string, UsedConstant> = {};
	const varsUsed: Record<string, UsedVar> = {};

	if (mode === "eval") {
		const budget: StepBudget = { steps: 0, limit: MAX_EVAL_STEPS };
		const tracker: EvalTracker = { constantsUsed, varsUsed };
		const rawValue = evaluateAst(ast, userVars, budget, tracker);
		const value = normalizeZero(rawValue);
		return {
			mode: "eval",
			expression: request.expression,
			value,
			formatted: formatNumberPair(value),
			constantsUsed,
			varsUsed,
		};
	}

	if (mode === "convert_unit") {
		if (typeof request.fromUnit !== "string" || request.fromUnit.trim().length === 0) {
			throw new Error("A convert_unit módhoz kötelező nem üres fromUnit paraméter.");
		}
		if (typeof request.toUnit !== "string" || request.toUnit.trim().length === 0) {
			throw new Error("A convert_unit módhoz kötelező nem üres toUnit paraméter.");
		}
		const budget: StepBudget = { steps: 0, limit: MAX_EVAL_STEPS };
		const tracker: EvalTracker = { constantsUsed, varsUsed };
		const rawInput = evaluateAst(ast, userVars, budget, tracker);
		const inputValue = normalizeZero(rawInput);
		const conv = convertUnitValue(inputValue, request.fromUnit, request.toUnit);
		return {
			mode: "convert_unit",
			expression: request.expression,
			value: conv.value,
			formatted: formatNumberPair(conv.value),
			constantsUsed,
			varsUsed,
			inputValue,
			inputFormatted: formatNumberPair(inputValue),
			fromUnit: conv.fromUnit,
			toUnit: conv.toUnit,
			siCanonical: conv.siCanonical,
			dimension: conv.dimension,
			dimensionVector: conv.dimensionVector,
			...(conv.conversionFactor !== undefined ? { conversionFactor: conv.conversionFactor } : {}),
			...(conv.isAffine ? { isAffine: true } : {}),
		};
	}

	const variable = validateIdentifierName(request.variable ?? "x", "változónév (variable)");
	const lower = requireFiniteBound(request.lower, "lower");
	const upper = requireFiniteBound(request.upper, "upper");

	const budget: StepBudget = { steps: 0, limit: MAX_TOTAL_STEPS };
	const tracker: EvalTracker = { constantsUsed, varsUsed, boundVarName: variable, boundVarValue: lower };

	const evalAt = (x: number): number => {
		assertNotAborted(signal);
		tracker.boundVarValue = x;
		return evaluateAst(ast, userVars, budget, tracker);
	};

	if (mode === "solve_root") {
		if (!(lower < upper)) {
			throw new Error("A solve_root módhoz lower < upper feltétel szükséges.");
		}
		const maxIterations = request.maxIterations ?? MAX_SOLVE_ITERATIONS;
		if (!Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > MAX_SOLVE_ITERATIONS) {
			throw new Error(`A maxIterations 1 és ${MAX_SOLVE_ITERATIONS} közötti egész szám legyen.`);
		}
		const tolerance = validateTolerance(request.tolerance, DEFAULT_SOLVE_TOLERANCE);

		let a = lower;
		let b = upper;
		let fa = evalAt(a);
		let fb = evalAt(b);

		if (fa === 0) {
			const val = normalizeZero(a);
			return {
				mode: "solve_root",
				expression: request.expression,
				value: val,
				formatted: formatNumberPair(val),
				constantsUsed,
				varsUsed,
				variable,
				lower,
				upper,
				residual: 0,
				iterations: 0,
				bracketWidth: safeWidth(a, b),
				converged: true,
			};
		}
		if (fb === 0) {
			const val = normalizeZero(b);
			return {
				mode: "solve_root",
				expression: request.expression,
				value: val,
				formatted: formatNumberPair(val),
				constantsUsed,
				varsUsed,
				variable,
				lower,
				upper,
				residual: 0,
				iterations: 0,
				bracketWidth: safeWidth(a, b),
				converged: true,
			};
		}

		if ((fa > 0) === (fb > 0)) {
			throw new Error("Nincs előjelváltás az intervallum végpontjai között (f(lower) és f(upper) azonos előjelű).");
		}

		const initialWidth = safeWidth(a, b);
		const fInitScale = Math.max(Math.abs(fa), Math.abs(fb));
		const xTol = (x: number): number => 0.5 * tolerance * Math.max(Math.abs(x), Math.min(1, initialWidth));
		const fTol = tolerance * Math.min(fInitScale, 1);
		const scaleResidTol = Math.max(fTol, 64 * Number.EPSILON * fInitScale, tolerance * fInitScale);
		const spanHistory: number[] = [safeSpan(fa, fb)];

		let mid = a;
		let fm = fa;
		let iterations = 0;

		for (let iter = 1; iter <= maxIterations; iter += 1) {
			assertNotAborted(signal);
			iterations = iter;
			mid = safeMidpoint(a, b);

			if (mid === a || mid === b) {
				const pickA = Math.abs(fa) <= Math.abs(fb);
				const bestX = normalizeZero(pickA ? a : b);
				const bestF = normalizeZero(pickA ? fa : fb);
				const width = safeWidth(a, b);
				const currentSpan = safeSpan(fa, fb);
				const converged =
					hasContinuousShrink(spanHistory, currentSpan, fTol, fInitScale) && Math.abs(bestF) <= scaleResidTol;
				return {
					mode: "solve_root",
					expression: request.expression,
					value: bestX,
					formatted: formatNumberPair(bestX),
					constantsUsed,
					varsUsed,
					variable,
					lower,
					upper,
					residual: bestF,
					iterations,
					bracketWidth: width,
					converged,
					...(converged
						? {}
						: {
								warning:
									"Szakadás, pólus vagy lebegőpontos stagnálás gyanúja: a maradék nem tart nullához az intervallum zsugorodásával.",
							}),
				};
			}

			fm = evalAt(mid);
			if (fm === 0) {
				const val = normalizeZero(mid);
				return {
					mode: "solve_root",
					expression: request.expression,
					value: val,
					formatted: formatNumberPair(val),
					constantsUsed,
					varsUsed,
					variable,
					lower,
					upper,
					residual: 0,
					iterations,
					bracketWidth: safeWidth(a, b),
					converged: true,
				};
			}

			if ((fa > 0) === (fm > 0)) {
				a = mid;
				fa = fm;
			} else {
				b = mid;
				fb = fm;
			}

			const currentSpan = safeSpan(fa, fb);
			spanHistory.push(currentSpan);
			const width = safeWidth(a, b);

			if (
				width <= xTol(mid) &&
				Math.abs(fm) <= fTol &&
				hasContinuousShrink(spanHistory, currentSpan, fTol, fInitScale)
			) {
				const val = normalizeZero(mid);
				return {
					mode: "solve_root",
					expression: request.expression,
					value: val,
					formatted: formatNumberPair(val),
					constantsUsed,
					varsUsed,
					variable,
					lower,
					upper,
					residual: normalizeZero(fm),
					iterations,
					bracketWidth: width,
					converged: true,
				};
			}
		}

		let bestRawX = mid;
		let bestRawF = fm;
		if (Math.abs(fa) < Math.abs(bestRawF)) {
			bestRawX = a;
			bestRawF = fa;
		}
		if (Math.abs(fb) < Math.abs(bestRawF)) {
			bestRawX = b;
			bestRawF = fb;
		}
		const bestX = normalizeZero(bestRawX);
		const bestF = normalizeZero(bestRawF);
		const width = safeWidth(a, b);
		const currentSpan = safeSpan(fa, fb);
		const converged =
			width <= xTol(bestX) &&
			hasContinuousShrink(spanHistory, currentSpan, fTol, fInitScale) &&
			Math.abs(bestF) <= scaleResidTol;

		return {
			mode: "solve_root",
			expression: request.expression,
			value: bestX,
			formatted: formatNumberPair(bestX),
			constantsUsed,
			varsUsed,
			variable,
			lower,
			upper,
			residual: bestF,
			iterations,
			bracketWidth: width,
			converged,
			...(converged ? {} : { warning: "Elérte a maximális iterációszámot konvergencia nélkül." }),
		};
	}

	// integrate (adaptív Gauss-Kronrod G7-K15)
	if (lower > upper) {
		throw new Error("Az integrate módhoz lower <= upper feltétel szükséges.");
	}
	const steps = request.steps ?? DEFAULT_INTEGRATE_STEPS;
	if (!Number.isInteger(steps) || steps < MIN_INTEGRATE_STEPS || steps > MAX_INTEGRATE_STEPS || steps % 2 !== 0) {
		throw new Error(
			`Az integrate steps paraméterének ${MIN_INTEGRATE_STEPS} és ${MAX_INTEGRATE_STEPS} közötti páros egész számnak kell lennie.`,
		);
	}
	const relTol = validateTolerance(request.tolerance, DEFAULT_INTEGRATE_TOLERANCE);

	if (lower === upper) {
		assertNotAborted(signal);
		evalAt(lower);
		return {
			mode: "integrate",
			expression: request.expression,
			value: 0,
			formatted: formatNumberPair(0),
			constantsUsed,
			varsUsed,
			variable,
			lower,
			upper,
			steps,
			panels: 0,
			errorEstimate: 0,
			converged: true,
		};
	}

	const evalPanel = (lo: number, hi: number): GkPanel => {
		assertNotAborted(signal);
		const center = safeMidpoint(lo, hi);
		const halfLen = 0.5 * hi - 0.5 * lo;
		const absHalfLen = Math.abs(halfLen);

		const fc = evalAt(center);
		let resG7 = GK_WG[3]! * fc;
		let resK15 = GK_WGK[7]! * fc;
		let absK15 = GK_WGK[7]! * Math.abs(fc);

		for (let j = 0; j < 7; j += 1) {
			const absc = halfLen * GK_XGK[j]!;
			const f1 = evalAt(center - absc);
			const f2 = evalAt(center + absc);
			const fsum = f1 + f2;
			resK15 += GK_WGK[j]! * fsum;
			absK15 += GK_WGK[j]! * (Math.abs(f1) + Math.abs(f2));
			if ((j & 1) === 1) {
				resG7 += GK_WG[(j - 1) >> 1]! * fsum;
			}
		}

		const val = resK15 * halfLen;
		const errRaw = Math.abs(resK15 - resG7) * absHalfLen;
		const err = Number.isFinite(errRaw) ? errRaw : Number.MAX_VALUE;
		const absValRaw = absK15 * absHalfLen;
		const absVal = Number.isFinite(absValRaw) ? absValRaw : Number.MAX_VALUE;
		return { lo, hi, val, absVal, err };
	};

	const step = upper / 3 - lower / 3;
	const p1 = lower + step;
	const p2 = upper - step;
	const maxPanels = Math.max(3, Math.floor(steps / 2));

	const activePanels: GkPanel[] = [evalPanel(lower, p1), evalPanel(p1, p2), evalPanel(p2, upper)];
	let evaluatedPanels = 3;

	let totalVal = 0;
	let totalAbsVal = 0;
	let totalError = 0;

	const recomputeTotals = (): void => {
		let sumVal = 0;
		let sumAbs = 0;
		let sumErr = 0;
		for (let i = 0; i < activePanels.length; i += 1) {
			const p = activePanels[i]!;
			sumVal += p.val;
			sumAbs += p.absVal;
			sumErr += p.err;
		}
		totalVal = sumVal;
		totalAbsVal = Number.isFinite(sumAbs) ? sumAbs : Number.MAX_VALUE;
		totalError = Number.isFinite(sumErr) ? sumErr : Number.MAX_VALUE;
	};

	const isConverged = (): boolean => {
		const integralScale = Math.max(Math.abs(totalVal), totalAbsVal);
		const targetErr = Math.max(relTol, 64 * Number.EPSILON) * integralScale;
		return Number.isFinite(totalError) && Number.isFinite(totalVal) && totalError <= targetErr;
	};

	recomputeTotals();

	while (!isConverged() && evaluatedPanels + 2 <= maxPanels) {
		let worstIdx = -1;
		let worstErr = -1;
		for (let i = 0; i < activePanels.length; i += 1) {
			const p = activePanels[i]!;
			const mid = safeMidpoint(p.lo, p.hi);
			if (mid === p.lo || mid === p.hi) continue;
			if (p.err > worstErr) {
				worstErr = p.err;
				worstIdx = i;
			}
		}
		if (worstIdx === -1) break;

		const target = activePanels[worstIdx]!;
		const mid = safeMidpoint(target.lo, target.hi);
		const leftPanel = evalPanel(target.lo, mid);
		const rightPanel = evalPanel(mid, target.hi);
		evaluatedPanels += 2;
		activePanels[worstIdx] = leftPanel;
		activePanels.push(rightPanel);
		recomputeTotals();
	}

	assertFinite(totalVal, "integrál eredménye");
	const value = normalizeZero(totalVal);
	const converged = isConverged();
	const errorEstimate = normalizeZero(totalError);

	return {
		mode: "integrate",
		expression: request.expression,
		value,
		formatted: formatNumberPair(value),
		constantsUsed,
		varsUsed,
		variable,
		lower,
		upper,
		steps,
		panels: evaluatedPanels,
		errorEstimate,
		converged,
		...(converged
			? {}
			: {
					warning:
						"Az adaptív integrálás nem konvergált a megadott kereten belül (túl gyorsan oszcilláló vagy szinguláris integrandus); a becsült érték nem hitelesített.",
				}),
	};
}
