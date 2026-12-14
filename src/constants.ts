export const MAX_INPUT_LENGTH = 2000;
export const MAX_AST_DEPTH = 40;
export const MAX_AST_NODES = 1000;
export const MAX_EVAL_STEPS = 2000;
export const MAX_TOTAL_STEPS = 25_000;
export const MAX_VARS = 32;
export const MAX_STATS_ARGS = 64;

export const MAX_UNIT_LENGTH = 128;
export const MAX_UNIT_DEPTH = 16;
export const MAX_UNIT_TOKENS = 64;
export const MAX_UNIT_EXPONENT = 12;
export const MAX_DIM_EXPONENT = 24;

export const MAX_SOLVE_ITERATIONS = 80;
export const DEFAULT_SOLVE_TOLERANCE = 1e-12;
export const MIN_SOLVE_TOLERANCE = 1e-15;
export const MAX_SOLVE_TOLERANCE = 1e-1;

export const MIN_INTEGRATE_STEPS = 2;
export const MAX_INTEGRATE_STEPS = 200;
export const DEFAULT_INTEGRATE_STEPS = 100;
export const DEFAULT_INTEGRATE_TOLERANCE = 1e-8;

export const VARIABLE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const FORBIDDEN_IDENTIFIERS: ReadonlySet<string> = new Set([
	"__proto__",
	"constructor",
	"prototype",
	"toString",
	"valueOf",
	"hasOwnProperty",
]);

export interface ConstantEntry {
	readonly value: number;
	readonly unit: string;
	readonly description: string;
}

const PLANCK_H = 6.62607015e-34;
const BOLTZMANN_KB = 1.380649e-23;
const AVOGADRO_NA = 6.02214076e23;
const ELEMENTARY_CHARGE = 1.602176634e-19;
const VACUUM_EPS0 = 8.8541878188e-12;
export const ATOMIC_MASS_UNIT_SCALE = 1.66053906892;
export const ATOMIC_MASS_UNIT_EXP10 = -27;
const ATOMIC_MASS_UNIT_KG = 1.66053906892e-27;

const rawConstants: Record<string, ConstantEntry> = Object.create(null) as Record<string, ConstantEntry>;
Object.assign(rawConstants, {
	pi: Object.freeze({ value: Math.PI, unit: "1", description: "Pi" }),
	e: Object.freeze({ value: Math.E, unit: "1", description: "Euler-féle szám" }),
	c: Object.freeze({ value: 299792458, unit: "m/s", description: "Fénysebesség vákuumban (SI exact)" }),
	h: Object.freeze({ value: PLANCK_H, unit: "J*s", description: "Planck-állandó (SI exact)" }),
	hbar: Object.freeze({
		value: PLANCK_H / (2 * Math.PI),
		unit: "J*s",
		description: "Redukált Planck-állandó (h / (2*pi))",
	}),
	k_B: Object.freeze({ value: BOLTZMANN_KB, unit: "J/K", description: "Boltzmann-állandó (SI exact)" }),
	N_A: Object.freeze({ value: AVOGADRO_NA, unit: "1/mol", description: "Avogadro-állandó (SI exact)" }),
	R: Object.freeze({
		value: AVOGADRO_NA * BOLTZMANN_KB,
		unit: "J/(mol*K)",
		description: "Univerzális gázállandó (N_A * k_B)",
	}),
	e_q: Object.freeze({ value: ELEMENTARY_CHARGE, unit: "C", description: "Elemi töltés (SI exact)" }),
	F: Object.freeze({
		value: AVOGADRO_NA * ELEMENTARY_CHARGE,
		unit: "C/mol",
		description: "Faraday-állandó (N_A * e_q)",
	}),
	g0: Object.freeze({ value: 9.80665, unit: "m/s^2", description: "Szabványos nehézségi gyorsulás (SI exact)" }),
	eps0: Object.freeze({ value: VACUUM_EPS0, unit: "F/m", description: "Vákuum permittivitás (CODATA 2022)" }),
	mu0: Object.freeze({ value: 1.25663706127e-6, unit: "N/A^2", description: "Vákuum permeabilitás (CODATA 2022)" }),
	sigma_SB: Object.freeze({
		value: 5.670374419e-8,
		unit: "W/(m^2*K^4)",
		description: "Stefan–Boltzmann-állandó (CODATA 2022)",
	}),
	b_Wien: Object.freeze({
		value: 2.897771955e-3,
		unit: "m*K",
		description: "Wien-féle eltolódási állandó (CODATA 2022)",
	}),
	m_e: Object.freeze({
		value: 9.1093837139e-31,
		unit: "kg",
		description: "Elektron nyugalmi tömege (CODATA 2022)",
	}),
	m_p: Object.freeze({
		value: 1.67262192595e-27,
		unit: "kg",
		description: "Proton nyugalmi tömege (CODATA 2022)",
	}),
	m_n: Object.freeze({
		value: 1.67492750056e-27,
		unit: "kg",
		description: "Neutron nyugalmi tömege (CODATA 2022)",
	}),
	u_amu: Object.freeze({
		value: ATOMIC_MASS_UNIT_KG,
		unit: "kg",
		description: "Atomi tömegegység (CODATA 2022)",
	}),
	k_C: Object.freeze({
		value: 1 / (4 * Math.PI * VACUUM_EPS0),
		unit: "N*m^2/C^2",
		description: "Coulomb-állandó (1 / (4*pi*eps0), CODATA 2022)",
	}),
	mu_N: Object.freeze({
		value: 5.0507837393e-27,
		unit: "J/T",
		description: "Magmagneton (CODATA 2022)",
	}),
});

export const BUILTIN_CONSTANTS: Readonly<Record<string, ConstantEntry>> = Object.freeze(rawConstants);

export function hasBuiltinConstant(name: string): boolean {
	return Object.prototype.hasOwnProperty.call(BUILTIN_CONSTANTS, name);
}

export function normalizeZero(value: number): number {
	return Object.is(value, -0) ? 0 : value;
}

export interface FormattedNumberPair {
	readonly decimal: string;
	readonly scientific: string;
}

export function formatNumberPair(rawValue: number): FormattedNumberPair {
	const value = normalizeZero(rawValue);
	if (!Number.isFinite(value)) {
		return { decimal: String(value), scientific: String(value) };
	}
	if (value === 0) {
		return { decimal: "0", scientific: "0.000000e+0" };
	}
	const decimal = value.toString();
	const scientific = value.toExponential(6);
	return { decimal, scientific };
}

export const COMPACT_SIGNIFICANT_DIGITS = 6;
export const SCI_SUFFIX_MIN_ABS = 1e-3;
export const SCI_SUFFIX_MAX_ABS = 1e5;

export function formatScientificSuffix(rawValue: number, pair: FormattedNumberPair): string {
	if (!Number.isFinite(rawValue)) {
		return `(${pair.scientific})`;
	}
	const value = normalizeZero(rawValue);
	return Number(pair.scientific) !== value ? `(≈ ${pair.scientific})` : `(${pair.scientific})`;
}

export function shouldShowScientificSuffix(rawValue: number): boolean {
	if (!Number.isFinite(rawValue)) {
		return false;
	}
	const value = normalizeZero(rawValue);
	if (value === 0) {
		return false;
	}
	const abs = Math.abs(value);
	return abs < SCI_SUFFIX_MIN_ABS || abs >= SCI_SUFFIX_MAX_ABS;
}

export function formatCompactNumber(rawValue: number): string {
	const value = normalizeZero(rawValue);
	if (!Number.isFinite(value)) {
		return String(value);
	}
	if (value === 0) {
		return "0";
	}
	if (Number.isInteger(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER) {
		return value.toString();
	}
	const rounded = Number(value.toPrecision(COMPACT_SIGNIFICANT_DIGITS));
	if (!Number.isFinite(rounded)) {
		return value.toString();
	}
	return normalizeZero(rounded).toString();
}
