import {
	ATOMIC_MASS_UNIT_EXP10,
	ATOMIC_MASS_UNIT_SCALE,
	FORBIDDEN_IDENTIFIERS,
	MAX_DIM_EXPONENT,
	MAX_UNIT_DEPTH,
	MAX_UNIT_EXPONENT,
	MAX_UNIT_LENGTH,
	MAX_UNIT_TOKENS,
	normalizeZero,
} from "./constants.ts";

/** 9D SI + plane/solid angle dimension vector: [m, kg, s, A, K, mol, cd, rad, sr]. */
export type DimVec = readonly [number, number, number, number, number, number, number, number, number];

export interface UnitConversionResult {
	value: number;
	fromUnit: string;
	toUnit: string;
	siCanonical: string;
	dimension: string;
	dimensionVector: DimVec;
	conversionFactor?: number;
	isAffine?: boolean;
}

interface ScaleFactor {
	readonly scale: number;
	readonly exp10: number;
}

interface ParsedUnit {
	readonly dim: DimVec;
	readonly sf: ScaleFactor;
}

type AffineKind = "C" | "F";

const ZERO_DIM: DimVec = Object.freeze([0, 0, 0, 0, 0, 0, 0, 0, 0]);
const TEMP_DIM: DimVec = Object.freeze([0, 0, 0, 0, 1, 0, 0, 0, 0]);
const UNIT_SCALE: ScaleFactor = Object.freeze({ scale: 1, exp10: 0 });

const DISPLAY_ORDER: readonly number[] = [1, 0, 2, 3, 4, 5, 6, 7, 8];
const DIM_LABELS: readonly string[] = ["L", "M", "T", "I", "Θ", "N", "J", "rad", "sr"];
const SI_BASE_LABELS: readonly string[] = ["m", "kg", "s", "A", "K", "mol", "cd", "rad", "sr"];
const SUPERSCRIPT_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";

// Exact IEEE-754 powers of 10 (5^22 < 2^53).
const POW10_EXACT: readonly number[] = [
	1,
	1e1,
	1e2,
	1e3,
	1e4,
	1e5,
	1e6,
	1e7,
	1e8,
	1e9,
	1e10,
	1e11,
	1e12,
	1e13,
	1e14,
	1e15,
	1e16,
	1e17,
	1e18,
	1e19,
	1e20,
	1e21,
	1e22,
];

function hasOwn<T>(dict: Record<string, T>, key: string): boolean {
	return Object.prototype.hasOwnProperty.call(dict, key);
}

function makeDict<T>(entries: ReadonlyArray<readonly [string, T]>): Record<string, T> {
	const dict = Object.create(null) as Record<string, T>;
	for (let i = 0; i < entries.length; i += 1) {
		const [k, v] = entries[i]!;
		dict[k] = v;
	}
	return Object.freeze(dict);
}

function normalizeScale(rawScale: number, rawExp10: number): ScaleFactor {
	if (!Number.isFinite(rawScale) || rawScale <= 0) {
		throw new Error("A mértékegység skálafaktora túlcsordult vagy érvénytelen.");
	}
	if (rawScale === 1) {
		return { scale: 1, exp10: rawExp10 };
	}
	let scale = rawScale;
	let exp10 = rawExp10;
	while (scale >= 10) {
		if (scale >= 1e100) {
			scale /= 1e100;
			exp10 += 100;
		} else if (scale >= 1e10) {
			scale /= 1e10;
			exp10 += 10;
		} else {
			scale /= 10;
			exp10 += 1;
		}
	}
	while (scale < 1) {
		if (scale < 1e-100) {
			scale *= 1e100;
			exp10 -= 100;
		} else if (scale < 1e-10) {
			scale *= 1e10;
			exp10 -= 10;
		} else {
			scale *= 10;
			exp10 -= 1;
		}
	}
	return { scale, exp10 };
}

function mulScale(a: ScaleFactor, b: ScaleFactor): ScaleFactor {
	if (a.scale === 1 && b.scale === 1) {
		return { scale: 1, exp10: a.exp10 + b.exp10 };
	}
	return normalizeScale(a.scale * b.scale, a.exp10 + b.exp10);
}

function divScale(a: ScaleFactor, b: ScaleFactor): ScaleFactor {
	if (a.scale === b.scale) {
		return { scale: 1, exp10: a.exp10 - b.exp10 };
	}
	return normalizeScale(a.scale / b.scale, a.exp10 - b.exp10);
}

function powScale(a: ScaleFactor, exp: number): ScaleFactor {
	if (exp === 0) return UNIT_SCALE;
	if (a.scale === 1) {
		return { scale: 1, exp10: a.exp10 * exp };
	}
	return normalizeScale(Math.pow(a.scale, exp), a.exp10 * exp);
}

function applyExp10(value: number, exp10: number): number {
	if (exp10 === 0 || value === 0) return value;
	let cur = value;
	let rem = exp10;
	while (rem !== 0) {
		const absRem = rem > 0 ? rem : -rem;
		if (absRem <= 22) {
			cur = rem > 0 ? cur * POW10_EXACT[absRem]! : cur / POW10_EXACT[absRem]!;
			rem = 0;
		} else if (rem > 0) {
			const step = rem > 250 ? 250 : rem;
			cur = cur * Math.pow(10, step);
			rem -= step;
		} else {
			const step = -rem > 250 ? 250 : -rem;
			cur = cur / Math.pow(10, step);
			rem += step;
		}
		if (!Number.isFinite(cur) || cur === 0) {
			return cur;
		}
	}
	return cur;
}

function dimsEqual(a: DimVec, b: DimVec): boolean {
	for (let i = 0; i < 9; i += 1) {
		if (a[i] !== b[i]) return false;
	}
	return true;
}

function assertDimBounds(vec: readonly number[]): DimVec {
	for (let i = 0; i < 9; i += 1) {
		const v = vec[i]!;
		if (v > MAX_DIM_EXPONENT || v < -MAX_DIM_EXPONENT) {
			throw new Error(
				`A mértékegység dimenzió-kitevője (${v}) meghaladja a megengedett korlátot (±${MAX_DIM_EXPONENT}).`,
			);
		}
	}
	return [vec[0]!, vec[1]!, vec[2]!, vec[3]!, vec[4]!, vec[5]!, vec[6]!, vec[7]!, vec[8]!];
}

function addDim(a: DimVec, b: DimVec): DimVec {
	return assertDimBounds([
		a[0] + b[0],
		a[1] + b[1],
		a[2] + b[2],
		a[3] + b[3],
		a[4] + b[4],
		a[5] + b[5],
		a[6] + b[6],
		a[7] + b[7],
		a[8] + b[8],
	]);
}

function subDim(a: DimVec, b: DimVec): DimVec {
	return assertDimBounds([
		a[0] - b[0],
		a[1] - b[1],
		a[2] - b[2],
		a[3] - b[3],
		a[4] - b[4],
		a[5] - b[5],
		a[6] - b[6],
		a[7] - b[7],
		a[8] - b[8],
	]);
}

function scaleDim(a: DimVec, exp: number): DimVec {
	const e = normalizeZero(exp);
	return assertDimBounds([
		normalizeZero(a[0] * e),
		normalizeZero(a[1] * e),
		normalizeZero(a[2] * e),
		normalizeZero(a[3] * e),
		normalizeZero(a[4] * e),
		normalizeZero(a[5] * e),
		normalizeZero(a[6] * e),
		normalizeZero(a[7] * e),
		normalizeZero(a[8] * e),
	]);
}

function formatSuperscriptInt(exp: number): string {
	if (exp === 1) return "";
	let sign = "";
	let n = exp;
	if (n < 0) {
		sign = "⁻";
		n = -n;
	}
	const digits = String(n);
	let out = sign;
	for (let i = 0; i < digits.length; i += 1) {
		const d = digits.charCodeAt(i) - 48;
		out += SUPERSCRIPT_DIGITS[d]!;
	}
	return out;
}

function formatDimTokens(dim: DimVec, labels: readonly string[]): string {
	const parts: string[] = [];
	for (let i = 0; i < DISPLAY_ORDER.length; i += 1) {
		const idx = DISPLAY_ORDER[i]!;
		const exp = dim[idx]!;
		if (exp > 0) {
			parts.push(`${labels[idx]!}${formatSuperscriptInt(exp)}`);
		}
	}
	for (let i = 0; i < DISPLAY_ORDER.length; i += 1) {
		const idx = DISPLAY_ORDER[i]!;
		const exp = dim[idx]!;
		if (exp < 0) {
			parts.push(`${labels[idx]!}${formatSuperscriptInt(exp)}`);
		}
	}
	return parts.length === 0 ? "1" : parts.join("·");
}

export function formatDimension(dim: DimVec): string {
	return `[${formatDimTokens(dim, DIM_LABELS)}]`;
}

export function formatSiCanonical(dim: DimVec): string {
	return formatDimTokens(dim, SI_BASE_LABELS);
}

const SI_DERIVED_ALIASES: Record<string, string> = makeDict([
	["1,1,-2,0,0,0,0,0,0", "N"],
	["-1,1,-2,0,0,0,0,0,0", "Pa"],
	["-1,1,-1,0,0,0,0,0,0", "Pa·s"],
	["2,1,-2,0,0,0,0,0,0", "J"],
	["2,1,-3,0,0,0,0,0,0", "W"],
	["0,0,1,1,0,0,0,0,0", "C"],
	["2,1,-3,-1,0,0,0,0,0", "V"],
	["-2,-1,4,2,0,0,0,0,0", "F"],
	["2,1,-3,-2,0,0,0,0,0", "Ω"],
	["-2,-1,3,2,0,0,0,0,0", "S"],
	["2,1,-2,-1,0,0,0,0,0", "Wb"],
	["0,1,-2,-1,0,0,0,0,0", "T"],
	["2,1,-2,-2,0,0,0,0,0", "H"],
	["0,1,-3,0,0,0,0,0,0", "W·m⁻²"],
	["-4,-1,4,2,0,0,0,0,0", "F·m⁻²"],
	["-3,-1,3,2,0,0,0,0,0", "S·m⁻¹"],
	["2,0,-2,0,0,0,0,0,0", "J·kg⁻¹"],
]);

function formatSiTargetLabel(dim: DimVec, siCanonical: string): string {
	const key = dim.join(",");
	if (hasOwn(SI_DERIVED_ALIASES, key)) {
		return `${siCanonical} (${SI_DERIVED_ALIASES[key]!})`;
	}
	return siCanonical;
}

// 16 SI prefixes (a..E) across 18 symbol keys (u / µ U+00B5 / μ U+03BC).
const SI_PREFIXES: Record<string, number> = makeDict([
	["a", -18],
	["f", -15],
	["p", -12],
	["n", -9],
	["u", -6],
	["\u00B5", -6],
	["\u03BC", -6],
	["m", -3],
	["c", -2],
	["d", -1],
	["da", 1],
	["h", 2],
	["k", 3],
	["M", 6],
	["G", 9],
	["T", 12],
	["P", 15],
	["E", 18],
]);

function udef(dim: DimVec, scale: number, exp10: number): ParsedUnit {
	return Object.freeze({ dim: Object.freeze(dim), sf: Object.freeze(normalizeScale(scale, exp10)) });
}

const DIM_L: DimVec = [1, 0, 0, 0, 0, 0, 0, 0, 0];
const DIM_AREA: DimVec = [2, 0, 0, 0, 0, 0, 0, 0, 0];
const DIM_VOL: DimVec = [3, 0, 0, 0, 0, 0, 0, 0, 0];
const DIM_INV_L: DimVec = [-1, 0, 0, 0, 0, 0, 0, 0, 0];
const DIM_M: DimVec = [0, 1, 0, 0, 0, 0, 0, 0, 0];
const DIM_T: DimVec = [0, 0, 1, 0, 0, 0, 0, 0, 0];
const DIM_FREQ: DimVec = [0, 0, -1, 0, 0, 0, 0, 0, 0];
const DIM_I: DimVec = [0, 0, 0, 1, 0, 0, 0, 0, 0];
const DIM_N: DimVec = [0, 0, 0, 0, 0, 1, 0, 0, 0];
const DIM_J: DimVec = [0, 0, 0, 0, 0, 0, 1, 0, 0];
const DIM_RAD: DimVec = [0, 0, 0, 0, 0, 0, 0, 1, 0];
const DIM_SR: DimVec = [0, 0, 0, 0, 0, 0, 0, 0, 1];
const DIM_OMEGA: DimVec = [0, 0, -1, 0, 0, 0, 0, 1, 0];
const DIM_FORCE: DimVec = [1, 1, -2, 0, 0, 0, 0, 0, 0];
const DIM_PRESSURE: DimVec = [-1, 1, -2, 0, 0, 0, 0, 0, 0];
const DIM_VISCOSITY: DimVec = [-1, 1, -1, 0, 0, 0, 0, 0, 0];
const DIM_ENERGY: DimVec = [2, 1, -2, 0, 0, 0, 0, 0, 0];
const DIM_POWER: DimVec = [2, 1, -3, 0, 0, 0, 0, 0, 0];
const DIM_CHARGE: DimVec = [0, 0, 1, 1, 0, 0, 0, 0, 0];
const DIM_VOLT: DimVec = [2, 1, -3, -1, 0, 0, 0, 0, 0];
const DIM_CAP: DimVec = [-2, -1, 4, 2, 0, 0, 0, 0, 0];
const DIM_OHM: DimVec = [2, 1, -3, -2, 0, 0, 0, 0, 0];
const DIM_SIEMENS: DimVec = [-2, -1, 3, 2, 0, 0, 0, 0, 0];
const DIM_WEBER: DimVec = [2, 1, -2, -1, 0, 0, 0, 0, 0];
const DIM_TESLA: DimVec = [0, 1, -2, -1, 0, 0, 0, 0, 0];
const DIM_HENRY: DimVec = [2, 1, -2, -2, 0, 0, 0, 0, 0];
const DIM_LUMEN: DimVec = [0, 0, 0, 0, 0, 0, 1, 0, 1];
const DIM_LUX: DimVec = [-2, 0, 0, 0, 0, 0, 1, 0, 1];
const DIM_DOSE: DimVec = [2, 0, -2, 0, 0, 0, 0, 0, 0];
const DIM_KAT: DimVec = [0, 0, -1, 0, 0, 1, 0, 0, 0];
const DIM_MOLAR: DimVec = [-3, 0, 0, 0, 0, 1, 0, 0, 0];

const PREFIXABLE_ENTRIES: ReadonlyArray<readonly [string, ParsedUnit]> = [
	// 7 SI base units (mass uses 'g' so prefixes attach cleanly; 'kg' is exact non-prefixable)
	["m", udef(DIM_L, 1, 0)],
	["g", udef(DIM_M, 1, -3)],
	["s", udef(DIM_T, 1, 0)],
	["A", udef(DIM_I, 1, 0)],
	["K", udef(TEMP_DIM, 1, 0)],
	["mol", udef(DIM_N, 1, 0)],
	["cd", udef(DIM_J, 1, 0)],

	// 23 SI coherent derived symbols
	["rad", udef(DIM_RAD, 1, 0)],
	["sr", udef(DIM_SR, 1, 0)],
	["Hz", udef(DIM_FREQ, 1, 0)],
	["N", udef(DIM_FORCE, 1, 0)],
	["Pa", udef(DIM_PRESSURE, 1, 0)],
	["J", udef(DIM_ENERGY, 1, 0)],
	["W", udef(DIM_POWER, 1, 0)],
	["C", udef(DIM_CHARGE, 1, 0)],
	["V", udef(DIM_VOLT, 1, 0)],
	["F", udef(DIM_CAP, 1, 0)],
	["\u03A9", udef(DIM_OHM, 1, 0)],
	["\u2126", udef(DIM_OHM, 1, 0)],
	["ohm", udef(DIM_OHM, 1, 0)],
	["S", udef(DIM_SIEMENS, 1, 0)],
	["Wb", udef(DIM_WEBER, 1, 0)],
	["T", udef(DIM_TESLA, 1, 0)],
	["H", udef(DIM_HENRY, 1, 0)],
	["lm", udef(DIM_LUMEN, 1, 0)],
	["lx", udef(DIM_LUX, 1, 0)],
	["Bq", udef(DIM_FREQ, 1, 0)],
	["Gy", udef(DIM_DOSE, 1, 0)],
	["Sv", udef(DIM_DOSE, 1, 0)],
	["kat", udef(DIM_KAT, 1, 0)],

	// 15 prefixable physical / biophysical / hemodynamic / radiation units
	["L", udef(DIM_VOL, 1, -3)],
	["l", udef(DIM_VOL, 1, -3)],
	["eV", udef(DIM_ENERGY, 1.602176634, -19)],
	["bar", udef(DIM_PRESSURE, 1, 5)],
	["cal", udef(DIM_ENERGY, 4.184, 0)],
	["Wh", udef(DIM_ENERGY, 3.6, 3)],
	["Ci", udef(DIM_FREQ, 3.7, 10)],
	["M", udef(DIM_MOLAR, 1, 3)],
	["Osm", udef(DIM_N, 1, 0)],
	["eq", udef(DIM_N, 1, 0)],
	["Da", udef(DIM_M, ATOMIC_MASS_UNIT_SCALE, ATOMIC_MASS_UNIT_EXP10)],
	["erg", udef(DIM_ENERGY, 1, -7)],
	["dyn", udef(DIM_FORCE, 1, -5)],
	["P", udef(DIM_VISCOSITY, 1, -1)],
	["rem", udef(DIM_DOSE, 1, -2)],
];

const EXACT_ONLY_ENTRIES: ReadonlyArray<readonly [string, ParsedUnit]> = [
	// Mass
	["kg", udef(DIM_M, 1, 0)],
	["t", udef(DIM_M, 1, 3)],
	["u", udef(DIM_M, ATOMIC_MASS_UNIT_SCALE, ATOMIC_MASS_UNIT_EXP10)],
	["amu", udef(DIM_M, ATOMIC_MASS_UNIT_SCALE, ATOMIC_MASS_UNIT_EXP10)],
	["lb", udef(DIM_M, 4.5359237, -1)],
	["oz", udef(DIM_M, 2.8349523125, -2)],

	// Length / area / optics
	["\u00C5", udef(DIM_L, 1, -10)],
	["\u212B", udef(DIM_L, 1, -10)],
	["Angstrom", udef(DIM_L, 1, -10)],
	["angstrom", udef(DIM_L, 1, -10)],
	["ha", udef(DIM_AREA, 1, 4)],
	["D", udef(DIM_INV_L, 1, 0)],
	["in", udef(DIM_L, 2.54, -2)],
	["ft", udef(DIM_L, 3.048, -1)],
	["mi", udef(DIM_L, 1.609344, 3)],
	["AU", udef(DIM_L, 1.495978707, 11)],

	// Time
	["min", udef(DIM_T, 6, 1)],
	["h", udef(DIM_T, 3.6, 3)],
	["hr", udef(DIM_T, 3.6, 3)],
	["day", udef(DIM_T, 8.64, 4)],
	["d", udef(DIM_T, 8.64, 4)],
	["yr", udef(DIM_T, 3.15576, 7)],

	// Plane angle & angular velocity
	["deg", udef(DIM_RAD, Math.PI / 180, 0)],
	["\u00B0", udef(DIM_RAD, Math.PI / 180, 0)],
	["arcmin", udef(DIM_RAD, Math.PI / 10800, 0)],
	["arcsec", udef(DIM_RAD, Math.PI / 648000, 0)],
	["grad", udef(DIM_RAD, Math.PI / 200, 0)],
	["gon", udef(DIM_RAD, Math.PI / 200, 0)],
	["rev", udef(DIM_RAD, 2 * Math.PI, 0)],
	["turn", udef(DIM_RAD, 2 * Math.PI, 0)],
	["rpm", udef(DIM_OMEGA, (2 * Math.PI) / 60, 0)],

	// Pressure (NIST SP 811)
	["atm", udef(DIM_PRESSURE, 1.01325, 5)],
	["Torr", udef(DIM_PRESSURE, 101325 / 760, 0)],
	["torr", udef(DIM_PRESSURE, 101325 / 760, 0)],
	["mmHg", udef(DIM_PRESSURE, 1.33322387415, 2)],
	["cmH2O", udef(DIM_PRESSURE, 9.80665, 1)],
	["psi", udef(DIM_PRESSURE, (0.45359237 * 9.80665) / (0.0254 * 0.0254), 0)],

	// Dimensionless
	["%", udef(ZERO_DIM, 1, -2)],
	["ppm", udef(ZERO_DIM, 1, -6)],
	["ppb", udef(ZERO_DIM, 1, -9)],
];

const PREFIXABLE_UNITS: Record<string, ParsedUnit> = makeDict(PREFIXABLE_ENTRIES);
const EXACT_UNITS: Record<string, ParsedUnit> = makeDict([...PREFIXABLE_ENTRIES, ...EXACT_ONLY_ENTRIES]);

const AFFINE_UNITS: Record<string, AffineKind> = makeDict([
	["\u00B0C", "C"],
	["degC", "C"],
	["\u00B0F", "F"],
	["degF", "F"],
]);

function getAffineKind(symbol: string): AffineKind | null {
	return hasOwn(AFFINE_UNITS, symbol) ? AFFINE_UNITS[symbol]! : null;
}

function throwCompoundAffineError(symbol: string): never {
	throw new Error(
		`A(z) "${symbol}" affin hőmérsékleti egység csak önállóan használható (°C ↔ K ↔ °F). Összetett mértékegységekben és hőmérséklet-különbséghez (ΔT) használd a 'K' (kelvin) egységet.`,
	);
}

type UnitTokenKind =
	| "ident"
	| "uint"
	| "mul"
	| "div"
	| "caret"
	| "plus"
	| "minus"
	| "lparen"
	| "rparen"
	| "superscript"
	| "eof";

interface UnitToken {
	readonly kind: UnitTokenKind;
	readonly pos: number;
	readonly text: string;
	readonly value?: number;
}

function isAsciiDigit(code: number): boolean {
	return code >= 48 && code <= 57;
}

function isWhitespace(code: number): boolean {
	return code === 32 || code === 9 || code === 10 || code === 13;
}

function isUnitIdentStart(code: number): boolean {
	return (
		(code >= 65 && code <= 90) ||
		(code >= 97 && code <= 122) ||
		code === 95 ||
		code === 0x00b5 || // µ
		code === 0x03bc || // μ
		code === 0x03a9 || // Ω
		code === 0x2126 || // Ω
		code === 0x00c5 || // Å
		code === 0x212b // Å
	);
}

function isUnitIdentPart(code: number): boolean {
	return isUnitIdentStart(code) || isAsciiDigit(code);
}

function superscriptDigitValue(code: number): number {
	switch (code) {
		case 0x2070:
			return 0;
		case 0x00b9:
			return 1;
		case 0x00b2:
			return 2;
		case 0x00b3:
			return 3;
		case 0x2074:
			return 4;
		case 0x2075:
			return 5;
		case 0x2076:
			return 6;
		case 0x2077:
			return 7;
		case 0x2078:
			return 8;
		case 0x2079:
			return 9;
		default:
			return -1;
	}
}

function isSuperscriptChar(code: number): boolean {
	return code === 0x207a || code === 0x207b || superscriptDigitValue(code) >= 0;
}

function tokenizeUnit(input: string): UnitToken[] {
	const tokens: UnitToken[] = [];
	const len = input.length;
	let i = 0;

	const pushTok = (tok: UnitToken): void => {
		if (tokens.length >= MAX_UNIT_TOKENS) {
			throw new Error(
				`A mértékegység-kifejezés tokenszáma meghaladja a megengedett korlátot (${MAX_UNIT_TOKENS}).`,
			);
		}
		tokens.push(tok);
	};

	while (i < len) {
		const code = input.charCodeAt(i);
		if (isWhitespace(code)) {
			i += 1;
			continue;
		}
		const start = i;

		if (code === 42 || code === 0x00b7 || code === 0x22c5) {
			pushTok({ kind: "mul", pos: start, text: input[i]! });
			i += 1;
			continue;
		}
		if (code === 47) {
			pushTok({ kind: "div", pos: start, text: "/" });
			i += 1;
			continue;
		}
		if (code === 94) {
			pushTok({ kind: "caret", pos: start, text: "^" });
			i += 1;
			continue;
		}
		if (code === 43) {
			pushTok({ kind: "plus", pos: start, text: "+" });
			i += 1;
			continue;
		}
		if (code === 45) {
			pushTok({ kind: "minus", pos: start, text: "-" });
			i += 1;
			continue;
		}
		if (code === 40) {
			pushTok({ kind: "lparen", pos: start, text: "(" });
			i += 1;
			continue;
		}
		if (code === 41) {
			pushTok({ kind: "rparen", pos: start, text: ")" });
			i += 1;
			continue;
		}
		if (code === 37) {
			pushTok({ kind: "ident", pos: start, text: "%" });
			i += 1;
			continue;
		}
		if (code === 0x00b0) {
			i += 1;
			if (i < len && (input.charCodeAt(i) === 67 || input.charCodeAt(i) === 70)) {
				i += 1;
				while (i < len && isUnitIdentPart(input.charCodeAt(i))) {
					i += 1;
				}
			}
			pushTok({ kind: "ident", pos: start, text: input.slice(start, i) });
			continue;
		}
		if (isSuperscriptChar(code)) {
			let sign = 1;
			if (code === 0x207b) {
				sign = -1;
				i += 1;
			} else if (code === 0x207a) {
				i += 1;
			}
			const digitsStart = i;
			let mag = 0;
			while (i < len) {
				const dv = superscriptDigitValue(input.charCodeAt(i));
				if (dv < 0) break;
				mag = mag * 10 + dv;
				if (mag > MAX_UNIT_EXPONENT) {
					throw new Error(
						`A mértékegység felső indexű kitevője meghaladja a megengedett korlátot (±${MAX_UNIT_EXPONENT}).`,
					);
				}
				i += 1;
			}
			if (i === digitsStart) {
				throw new Error(
					`Hiányzó számjegy az előjeles felső indexben a(z) ${start + 1}. pozíción ("${input.slice(start, i)}").`,
				);
			}
			pushTok({ kind: "superscript", pos: start, text: input.slice(start, i), value: normalizeZero(sign * mag) });
			continue;
		}
		if (isAsciiDigit(code)) {
			let mag = 0;
			while (i < len && isAsciiDigit(input.charCodeAt(i))) {
				const dv = input.charCodeAt(i) - 48;
				if (mag <= 1_000_000) {
					mag = mag * 10 + dv;
				}
				i += 1;
			}
			pushTok({ kind: "uint", pos: start, text: input.slice(start, i), value: mag });
			continue;
		}
		if (isUnitIdentStart(code)) {
			i += 1;
			while (i < len && isUnitIdentPart(input.charCodeAt(i))) {
				i += 1;
			}
			pushTok({ kind: "ident", pos: start, text: input.slice(start, i) });
			continue;
		}

		throw new Error(`Váratlan karakter "${input[i]}" a mértékegységben a(z) ${start + 1}. pozíción.`);
	}

	tokens.push({ kind: "eof", pos: len, text: "" });
	return tokens;
}

function resolveUnitSymbol(raw: string): ParsedUnit {
	if (FORBIDDEN_IDENTIFIERS.has(raw)) {
		throw new Error(`Tiltott mértékegység-azonosító: "${raw}".`);
	}
	if (getAffineKind(raw) !== null) {
		throwCompoundAffineError(raw);
	}
	if (hasOwn(EXACT_UNITS, raw)) {
		return EXACT_UNITS[raw]!;
	}

	if (raw.length > 2 && raw.charCodeAt(0) === 100 && raw.charCodeAt(1) === 97) {
		const base = raw.slice(2);
		if (hasOwn(PREFIXABLE_UNITS, base)) {
			const u = PREFIXABLE_UNITS[base]!;
			return { dim: u.dim, sf: { scale: u.sf.scale, exp10: u.sf.exp10 + 1 } };
		}
	}

	if (raw.length > 1) {
		const prefixKey = raw[0]!;
		if (hasOwn(SI_PREFIXES, prefixKey)) {
			const base = raw.slice(1);
			if (hasOwn(PREFIXABLE_UNITS, base)) {
				const u = PREFIXABLE_UNITS[base]!;
				return { dim: u.dim, sf: { scale: u.sf.scale, exp10: u.sf.exp10 + SI_PREFIXES[prefixKey]! } };
			}
		}
	}

	const lastCode = raw.charCodeAt(raw.length - 1);
	if (isAsciiDigit(lastCode)) {
		throw new Error(
			`Ismeretlen mértékegység: "${raw}" (hatványozáshoz használj "^" jelet vagy felső indexet, pl. "m^2" vagy "m²").`,
		);
	}
	throw new Error(`Ismeretlen mértékegység: "${raw}".`);
}

function parseUnitExpr(raw: string): ParsedUnit {
	const tokens = tokenizeUnit(raw);
	let cursor = 0;
	let depth = 0;

	const peek = (): UnitToken => tokens[cursor]!;
	const consume = (): UnitToken => {
		const tok = tokens[cursor]!;
		cursor += 1;
		return tok;
	};

	const enterDepth = (): void => {
		depth += 1;
		if (depth > MAX_UNIT_DEPTH) {
			throw new Error(`A mértékegység beágyazási mélysége meghaladja a megengedett korlátot (${MAX_UNIT_DEPTH}).`);
		}
	};

	const leaveDepth = (): void => {
		depth -= 1;
	};

	const parseSignedInt = (): number => {
		let sign = 1;
		if (peek().kind === "plus") {
			consume();
		} else if (peek().kind === "minus") {
			sign = -1;
			consume();
		}
		const numTok = peek();
		if (numTok.kind !== "uint") {
			throw new Error(`Egész kitevő szükséges a(z) ${numTok.pos + 1}. pozíción.`);
		}
		consume();
		const exp = normalizeZero(sign * numTok.value!);
		if (exp > MAX_UNIT_EXPONENT || exp < -MAX_UNIT_EXPONENT) {
			throw new Error(
				`A mértékegység kitevője (${exp}) meghaladja a megengedett korlátot (±${MAX_UNIT_EXPONENT}).`,
			);
		}
		return exp;
	};

	const parseExponent = (): number => {
		if (peek().kind === "lparen") {
			consume();
			enterDepth();
			try {
				const exp = parseSignedInt();
				if (peek().kind !== "rparen") {
					throw new Error(`Hiányzó záró zárójel ")" a kitevőben a(z) ${peek().pos + 1}. pozíción.`);
				}
				consume();
				return exp;
			} finally {
				leaveDepth();
			}
		}
		return parseSignedInt();
	};

	const parsePrimary = (): ParsedUnit => {
		const tok = peek();
		if (tok.kind === "ident") {
			consume();
			return resolveUnitSymbol(tok.text);
		}
		if (tok.kind === "uint") {
			consume();
			if (tok.text !== "1") {
				throw new Error(
					`Mértékegység-kifejezésben számliterálként csak az '1' engedélyezett ("${tok.text}" helyett írd a számértéket az expression mezőbe).`,
				);
			}
			return { dim: ZERO_DIM, sf: UNIT_SCALE };
		}
		if (tok.kind === "lparen") {
			consume();
			enterDepth();
			try {
				const inner = parseExpr();
				if (peek().kind !== "rparen") {
					throw new Error(`Hiányzó záró zárójel ")" a mértékegységben a(z) ${peek().pos + 1}. pozíción.`);
				}
				consume();
				return inner;
			} finally {
				leaveDepth();
			}
		}
		if (tok.kind === "eof") {
			throw new Error(`Váratlan mértékegység-vég a(z) ${tok.pos + 1}. pozíción.`);
		}
		throw new Error(`Váratlan token "${tok.text}" a mértékegységben a(z) ${tok.pos + 1}. pozíción.`);
	};

	const parseTerm = (): ParsedUnit => {
		const base = parsePrimary();
		let exp: number | null = null;
		if (peek().kind === "caret") {
			consume();
			exp = parseExponent();
		} else if (peek().kind === "superscript") {
			exp = consume().value!;
		}
		if (peek().kind === "caret" || peek().kind === "superscript") {
			throw new Error(
				`Láncolt hatványozás nem engedélyezett a mértékegységben a(z) ${peek().pos + 1}. pozíción.`,
			);
		}
		if (exp === null) return base;
		return {
			dim: scaleDim(base.dim, exp),
			sf: powScale(base.sf, exp),
		};
	};

	const parseExpr = (): ParsedUnit => {
		let left = parseTerm();
		while (peek().kind === "mul" || peek().kind === "div") {
			const op = consume().kind;
			const right = parseTerm();
			if (op === "mul") {
				left = { dim: addDim(left.dim, right.dim), sf: mulScale(left.sf, right.sf) };
			} else {
				left = { dim: subDim(left.dim, right.dim), sf: divScale(left.sf, right.sf) };
			}
		}
		return left;
	};

	const parsed = parseExpr();
	const trailing = peek();
	if (trailing.kind !== "eof") {
		if (trailing.kind === "ident" || trailing.kind === "lparen" || trailing.kind === "uint") {
			throw new Error(
				`Váratlan token "${trailing.text}" a mértékegységben a(z) ${trailing.pos + 1}. pozíción (szóközös implicit szorzás nem támogatott, használj "*" vagy "·" jelet).`,
			);
		}
		throw new Error(`Váratlan token "${trailing.text}" a mértékegységben a(z) ${trailing.pos + 1}. pozíción.`);
	}
	return parsed;
}

function validateUnitString(raw: unknown, label: string): string {
	if (typeof raw !== "string") {
		throw new Error(`A(z) ${label} paraméternek nem üres szövegnek kell lennie.`);
	}
	if (raw.length > MAX_UNIT_LENGTH) {
		throw new Error(
			`A(z) ${label} hossza (${raw.length}) meghaladja a megengedett korlátot (${MAX_UNIT_LENGTH}).`,
		);
	}
	const trimmed = raw.trim();
	if (trimmed.length === 0) {
		throw new Error(`A(z) ${label} paraméter nem lehet üres.`);
	}
	return trimmed;
}

function assertFiniteConversion(value: number, fromUnit: string, toUnit: string): number {
	if (!Number.isFinite(value)) {
		throw new Error(`Nem véges eredmény (${String(value)}) a(z) "${fromUnit}" → "${toUnit}" átváltásban.`);
	}
	return value;
}

function scaleLinearValue(
	inputValue: number,
	fromSf: ScaleFactor,
	toSf: ScaleFactor,
	checkUnderflow: boolean,
	fromLabel: string,
	toLabel: string,
): { value: number; net: ScaleFactor } {
	const net = divScale(fromSf, toSf);
	if (inputValue === 0) {
		return { value: 0, net };
	}

	let result: number;
	const absIn = Math.abs(inputValue);
	if (net.scale === 1) {
		result = applyExp10(inputValue, net.exp10);
	} else if ((absIn > 1e150 && net.exp10 < 0) || (absIn < 1e-150 && net.exp10 > 0)) {
		result = applyExp10(inputValue, net.exp10) * net.scale;
	} else {
		result = applyExp10(inputValue * net.scale, net.exp10);
	}

	assertFiniteConversion(result, fromLabel, toLabel);
	if (checkUnderflow && result === 0) {
		throw new Error(
			`Alulcsordulás (IEEE-754 0-ra kerekítődött) a(z) "${fromLabel}" → "${toLabel}" átváltásban.`,
		);
	}
	return { value: result, net };
}

function affineToKelvin(value: number, kind: AffineKind): number {
	return kind === "C" ? value + 273.15 : ((value - 32) * 5) / 9 + 273.15;
}

function kelvinToAffine(kelvin: number, kind: AffineKind): number {
	return kind === "C" ? kelvin - 273.15 : ((kelvin - 273.15) * 9) / 5 + 32;
}

function affineToAffine(value: number, fromKind: AffineKind, toKind: AffineKind): number {
	if (fromKind === toKind) return value;
	if (fromKind === "C") return (value * 9) / 5 + 32;
	return ((value - 32) * 5) / 9;
}

export function convertUnitValue(
	rawInputValue: number,
	fromUnitRaw: string,
	toUnitRaw: string,
): UnitConversionResult {
	if (typeof rawInputValue !== "number" || !Number.isFinite(rawInputValue)) {
		throw new Error("Az átváltandó értéknek véges számnak kell lennie.");
	}
	const inputValue = normalizeZero(rawInputValue);
	const fromStr = validateUnitString(fromUnitRaw, "fromUnit");
	const toStr = validateUnitString(toUnitRaw, "toUnit");

	if (fromStr.toLowerCase() === "si") {
		throw new Error('A "SI" céljelölés csak önálló toUnit értékként használható, fromUnit-ként nem.');
	}

	const isTargetSI = toStr.toLowerCase() === "si";
	const fromAffine = getAffineKind(fromStr);
	const toAffine = isTargetSI ? null : getAffineKind(toStr);

	if (fromAffine !== null || toAffine !== null) {
		if (fromAffine !== null && isTargetSI) {
			const kelvin = assertFiniteConversion(affineToKelvin(inputValue, fromAffine), fromStr, "K");
			return {
				value: normalizeZero(kelvin),
				fromUnit: fromStr,
				toUnit: "K",
				siCanonical: "K",
				dimension: "[Θ]",
				dimensionVector: TEMP_DIM,
				isAffine: true,
			};
		}
		if (fromAffine !== null && toAffine !== null) {
			const out = assertFiniteConversion(affineToAffine(inputValue, fromAffine, toAffine), fromStr, toStr);
			return {
				value: normalizeZero(out),
				fromUnit: fromStr,
				toUnit: toStr,
				siCanonical: "K",
				dimension: "[Θ]",
				dimensionVector: TEMP_DIM,
				isAffine: true,
			};
		}
		if (fromAffine !== null && toAffine === null) {
			const toParsed = parseUnitExpr(toStr);
			if (!dimsEqual(TEMP_DIM, toParsed.dim)) {
				throw new Error(
					`Nem átváltható mértékegységek: "${fromStr}" [Θ] ≠ "${toStr}" ${formatDimension(toParsed.dim)}.`,
				);
			}
			const kelvin = assertFiniteConversion(affineToKelvin(inputValue, fromAffine), fromStr, toStr);
			const scaled = scaleLinearValue(kelvin, UNIT_SCALE, toParsed.sf, kelvin !== 0, fromStr, toStr);
			return {
				value: normalizeZero(scaled.value),
				fromUnit: fromStr,
				toUnit: toStr,
				siCanonical: "K",
				dimension: "[Θ]",
				dimensionVector: TEMP_DIM,
				isAffine: true,
			};
		}

		// fromAffine === null && toAffine !== null
		const fromParsed = parseUnitExpr(fromStr);
		if (!dimsEqual(fromParsed.dim, TEMP_DIM)) {
			throw new Error(
				`Nem átváltható mértékegységek: "${fromStr}" ${formatDimension(fromParsed.dim)} ≠ "${toStr}" [Θ].`,
			);
		}
		const kelvinScaled = scaleLinearValue(
			inputValue,
			fromParsed.sf,
			UNIT_SCALE,
			inputValue !== 0,
			fromStr,
			toStr,
		);
		const out = assertFiniteConversion(kelvinToAffine(kelvinScaled.value, toAffine!), fromStr, toStr);
		return {
			value: normalizeZero(out),
			fromUnit: fromStr,
			toUnit: toStr,
			siCanonical: "K",
			dimension: "[Θ]",
			dimensionVector: TEMP_DIM,
			isAffine: true,
		};
	}

	const fromParsed = parseUnitExpr(fromStr);
	const toParsed: ParsedUnit = isTargetSI ? { dim: fromParsed.dim, sf: UNIT_SCALE } : parseUnitExpr(toStr);

	if (!dimsEqual(fromParsed.dim, toParsed.dim)) {
		throw new Error(
			`Nem átváltható mértékegységek: "${fromStr}" ${formatDimension(fromParsed.dim)} ≠ "${toStr}" ${formatDimension(toParsed.dim)}.`,
		);
	}

	const siCanonical = formatSiCanonical(fromParsed.dim);
	const dimension = formatDimension(fromParsed.dim);
	const resolvedToUnit = isTargetSI ? formatSiTargetLabel(fromParsed.dim, siCanonical) : toStr;

	const { value, net } = scaleLinearValue(
		inputValue,
		fromParsed.sf,
		toParsed.sf,
		inputValue !== 0,
		fromStr,
		resolvedToUnit,
	);
	const rawFactor = applyExp10(net.scale, net.exp10);
	const conversionFactor = Number.isFinite(rawFactor) && rawFactor > 0 ? rawFactor : undefined;

	return {
		value: normalizeZero(value),
		fromUnit: fromStr,
		toUnit: resolvedToUnit,
		siCanonical,
		dimension,
		dimensionVector: fromParsed.dim,
		...(conversionFactor !== undefined ? { conversionFactor } : {}),
	};
}
