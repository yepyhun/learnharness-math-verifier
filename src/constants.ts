export const MAX_INPUT_LENGTH = 2000;
export const MAX_AST_DEPTH = 40;
export const MAX_AST_NODES = 1000;
export const MAX_EVAL_STEPS = 2000;
export const MAX_TOTAL_STEPS = 25_000;
export const MAX_VARS = 32;

export const MAX_SOLVE_ITERATIONS = 80;
export const DEFAULT_SOLVE_TOLERANCE = 1e-12;
export const MIN_SOLVE_TOLERANCE = 1e-15;
export const MAX_SOLVE_TOLERANCE = 1e-1;

export const MIN_INTEGRATE_STEPS = 2;
export const MAX_INTEGRATE_STEPS = 200;
export const DEFAULT_INTEGRATE_STEPS = 100;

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
	eps0: Object.freeze({ value: 8.8541878188e-12, unit: "F/m", description: "Vákuum permittivitás (CODATA 2022)" }),
	mu0: Object.freeze({ value: 1.25663706127e-6, unit: "N/A^2", description: "Vákuum permeabilitás (CODATA 2022)" }),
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
	const decimal = Number(value.toPrecision(12)).toString();
	const scientific = value.toExponential(6);
	return { decimal, scientific };
}
