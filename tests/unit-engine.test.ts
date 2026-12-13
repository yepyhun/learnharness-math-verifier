import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateMathRequest } from "../src/ast-engine.ts";
import { convertUnitValue, formatDimension, formatSiCanonical } from "../src/unit-engine.ts";

function assertRelApprox(actual: number, expected: number, relTol = 1e-12, label?: string): void {
	assert.equal(Number.isFinite(actual), true, `${label ?? "assertRelApprox"}: nem véges érték (${actual})`);
	if (expected === 0) {
		assert.ok(Math.abs(actual) <= relTol, `${label ?? "assertRelApprox"}: várt 0, kapott ${actual}`);
		return;
	}
	const relErr = Math.abs(actual - expected) / Math.abs(expected);
	assert.ok(
		relErr <= relTol,
		`${label ?? "assertRelApprox"}: várt ≈ ${expected}, kapott ${actual} (relErr ${relErr} > ${relTol})`,
	);
}

describe("EARS-UNIT-01: convert_unit mód, toUnit: 'SI', képlet-expression és kóbor-paraméter őr", () => {
	it("elutasítja a fromUnit/toUnit paramétereket nem convert_unit módban és a hiányzó/érvénytelen egységeket convert_unit módban", () => {
		assert.throws(
			() => evaluateMathRequest({ expression: "550", fromUnit: "nm", toUnit: "m" }),
			/convert_unit/i,
		);
		assert.throws(
			() => evaluateMathRequest({ mode: "eval", expression: "550", fromUnit: "nm" }),
			/convert_unit/i,
		);
		assert.throws(
			() => evaluateMathRequest({ mode: "solve_root", expression: "x", lower: -1, upper: 1, toUnit: "m" }),
			/convert_unit/i,
		);
		assert.throws(
			() => evaluateMathRequest({ mode: "integrate", expression: "x", lower: 0, upper: 1, fromUnit: "m" }),
			/convert_unit/i,
		);

		// Hiányzó vagy üres fromUnit / toUnit convert_unit módban
		assert.throws(() => evaluateMathRequest({ mode: "convert_unit", expression: "550", toUnit: "m" }));
		assert.throws(() => evaluateMathRequest({ mode: "convert_unit", expression: "550", fromUnit: "nm" }));
		assert.throws(() => evaluateMathRequest({ mode: "convert_unit", expression: "550", fromUnit: "", toUnit: "m" }));
		assert.throws(() => evaluateMathRequest({ mode: "convert_unit", expression: "550", fromUnit: "   ", toUnit: "m" }));
		assert.throws(() => evaluateMathRequest({ mode: "convert_unit", expression: "550", fromUnit: "nm", toUnit: "" }));
		assert.throws(() => evaluateMathRequest({ mode: "convert_unit", expression: "550", fromUnit: "nm", toUnit: "  " }));

		// "SI" tilos fromUnit-ként vagy összetett egységben
		assert.throws(() => evaluateMathRequest({ mode: "convert_unit", expression: "1", fromUnit: "SI", toUnit: "m" }));
		assert.throws(() => evaluateMathRequest({ mode: "convert_unit", expression: "1", fromUnit: "si", toUnit: "m" }));
		assert.throws(() => evaluateMathRequest({ mode: "convert_unit", expression: "1", fromUnit: "SI/m", toUnit: "1/m" }));
		assert.throws(() => evaluateMathRequest({ mode: "convert_unit", expression: "1", fromUnit: "m", toUnit: "SI/s" }));
	});

	it("toUnit: 'SI' (és kisbetűs 'si') kanonikus SI alapegységre normál pozitív-előre kitevőkkel és standard aliasokkal", () => {
		const mmHg = evaluateMathRequest({ mode: "convert_unit", expression: "120", fromUnit: "mmHg", toUnit: "SI" });
		assertRelApprox(mmHg.value, 15998.6864898, 1e-12, "120 mmHg -> SI");
		assert.equal(mmHg.toUnit, "kg·m⁻¹·s⁻² (Pa)");
		assert.equal(mmHg.siCanonical, "kg·m⁻¹·s⁻²");
		assert.equal(mmHg.dimension, "[M·L⁻¹·T⁻²]");
		assert.deepEqual(mmHg.dimensionVector, [-1, 1, -2, 0, 0, 0, 0, 0, 0]);
		assert.equal(mmHg.inputValue, 120);
		assert.equal(mmHg.inputFormatted?.decimal, "120");
		assert.equal(mmHg.isAffine, undefined);

		const mM = evaluateMathRequest({ mode: "convert_unit", expression: "150", fromUnit: "mM", toUnit: "si" });
		assert.equal(mM.value, 150);
		assert.equal(mM.toUnit, "mol·m⁻³");
		assert.equal(mM.siCanonical, "mol·m⁻³");
		assert.equal(mM.dimension, "[N·L⁻³]");
		assert.deepEqual(mM.dimensionVector, [-3, 0, 0, 0, 0, 1, 0, 0, 0]);

		const temp = evaluateMathRequest({ mode: "convert_unit", expression: "37", fromUnit: "°C", toUnit: "SI" });
		assert.equal(temp.value, 310.15);
		assert.equal(temp.toUnit, "K");
		assert.equal(temp.siCanonical, "K");
		assert.equal(temp.dimension, "[Θ]");
		assert.equal(temp.isAffine, true);
		assert.equal(temp.conversionFactor, undefined);

		const visc = evaluateMathRequest({ mode: "convert_unit", expression: "1", fromUnit: "cP", toUnit: "SI" });
		assert.equal(visc.value, 0.001);
		assert.equal(visc.toUnit, "kg·m⁻¹·s⁻¹ (Pa·s)");
		assert.equal(visc.siCanonical, "kg·m⁻¹·s⁻¹");
		assert.equal(visc.dimension, "[M·L⁻¹·T⁻¹]");

		const rpm = evaluateMathRequest({ mode: "convert_unit", expression: "60000", fromUnit: "rpm", toUnit: "SI" });
		assertRelApprox(rpm.value, 2000 * Math.PI, 1e-12, "60000 rpm -> SI");
		assert.equal(rpm.toUnit, "rad·s⁻¹");
		assert.equal(rpm.siCanonical, "rad·s⁻¹");
		assert.equal(rpm.dimension, "[rad·T⁻¹]");
		assert.deepEqual(rpm.dimensionVector, [0, 0, -1, 0, 0, 0, 0, 1, 0]);

		const capArea = evaluateMathRequest({ mode: "convert_unit", expression: "1", fromUnit: "µF/cm^2", toUnit: "SI" });
		assert.equal(capArea.value, 0.01);
		assert.equal(capArea.toUnit, "s⁴·A²·kg⁻¹·m⁻⁴ (F·m⁻²)");
		assert.equal(capArea.siCanonical, "s⁴·A²·kg⁻¹·m⁻⁴");
		assert.equal(capArea.dimension, "[T⁴·I²·M⁻¹·L⁻⁴]");
		assert.deepEqual(capArea.dimensionVector, [-4, -1, 4, 2, 0, 0, 0, 0, 0]);

		// Dimenziótlan SI: "1" / "[1]"
		const pct = evaluateMathRequest({ mode: "convert_unit", expression: "25", fromUnit: "%", toUnit: "SI" });
		assert.equal(pct.value, 0.25);
		assert.equal(pct.toUnit, "1");
		assert.equal(pct.siCanonical, "1");
		assert.equal(pct.dimension, "[1]");

		// Közvetlen formatDimension / formatSiCanonical pozitív-előre ellenőrzés
		assert.equal(formatDimension([0, 0, 0, 0, 0, 0, 0, 0, 0]), "[1]");
		assert.equal(formatSiCanonical([0, 0, 0, 0, 0, 0, 0, 0, 0]), "1");
		assert.equal(formatDimension([-2, 0, 0, 0, 0, 0, 1, 0, 1]), "[J·sr·L⁻²]");
		assert.equal(formatSiCanonical([-2, 0, 0, 0, 0, 0, 1, 0, 1]), "cd·sr·m⁻²");
	});

	it("képlet expression és vars támogatás convert_unit módban (constantsUsed és varsUsed megmarad)", () => {
		const res = evaluateMathRequest({
			mode: "convert_unit",
			expression: "120 * 1.1",
			fromUnit: "mmHg",
			toUnit: "kPa",
		});
		assert.equal(res.inputValue, 132);
		assertRelApprox(res.value, 132 * 0.133322387415, 1e-12);

		const withVars = evaluateMathRequest({
			mode: "convert_unit",
			expression: "x * 2 + 0 * pi",
			vars: { x: 275 },
			fromUnit: "nm",
			toUnit: "m",
		});
		assert.equal(withVars.inputValue, 550);
		assert.equal(withVars.value, 5.5e-7);
		assert.equal(withVars.varsUsed.x?.value, 275);
		assert.equal(withVars.constantsUsed.pi?.value, Math.PI);
	});
});

describe("EARS-UNIT-02: Szigorú kétértelműség- és prefix-ütközés őrök", () => {
	it("rad kizárólag radián (soha nem 0.01 Gy) és C kizárólag coulomb (soha nem Celsius)", () => {
		assert.throws(() => convertUnitValue(1, "rad", "Gy"), /\[rad\].*\[L²·T⁻²\]/);
		assert.throws(() => convertUnitValue(1, "mrad", "Gy"), /\[rad\].*\[L²·T⁻²\]/);
		assert.throws(() => convertUnitValue(1, "C", "K"), /\[T·I\].*\[Θ\]/);
		assert.throws(() => convertUnitValue(1, "C", "°C"), /\[T·I\].*\[Θ\]/);
		assert.equal(convertUnitValue(1000, "mrad", "rad").value, 1);
		assert.equal(convertUnitValue(1000, "mC", "C").value, 1);
	});

	it("P (poise) / cP / Pa / kPa / PBq / PJ ütközésmentesen feloldódnak", () => {
		assert.equal(convertUnitValue(1, "P", "Pa*s").value, 0.1);
		assert.equal(convertUnitValue(1, "cP", "mPa*s").value, 1);
		assert.equal(convertUnitValue(1, "Pa", "N/m^2").value, 1);
		assert.equal(convertUnitValue(1, "kPa", "Pa").value, 1000);
		assert.equal(convertUnitValue(1, "PBq", "Bq").value, 1e15);
		assert.equal(convertUnitValue(1, "PJ", "J").value, 1e15);
	});

	it("M (molaritás) vs M- (mega), a-/E- prefixek, ha vs h/hPa, eV vs EV, m/min/cd/d/yr/D/Da/sr mind ütközésmentesek", () => {
		assert.equal(convertUnitValue(1, "M", "mol/L").value, 1);
		assert.equal(convertUnitValue(1, "mM", "mol/m^3").value, 1);
		assert.equal(convertUnitValue(1000, "µM", "mM").value, 1);
		assert.equal(convertUnitValue(1000, "nM", "µM").value, 1);
		assert.equal(convertUnitValue(1, "MBq", "Bq").value, 1e6);
		assert.equal(convertUnitValue(1, "MeV", "eV").value, 1e6);
		assert.equal(convertUnitValue(1, "MPa", "Pa").value, 1e6);
		assert.equal(convertUnitValue(1, "MΩ", "ohm").value, 1e6);
		assert.equal(convertUnitValue(1, "GΩ", "MΩ").value, 1000);
		assert.equal(convertUnitValue(1, "MDa", "kDa").value, 1000);

		// a- (atto) és E- (exa) prefixek atm/arcmin/arcsec/amu/eV mellett
		assert.equal(convertUnitValue(1, "aC", "C").value, 1e-18);
		assert.equal(convertUnitValue(1, "aJ", "J").value, 1e-18);
		assert.equal(convertUnitValue(1, "am", "m").value, 1e-18);
		assert.equal(convertUnitValue(1, "EBq", "Bq").value, 1e18);
		assert.equal(convertUnitValue(1, "EJ", "J").value, 1e18);
		assert.equal(convertUnitValue(1, "EV", "V").value, 1e18);
		assertRelApprox(convertUnitValue(1, "eV", "J").value, 1.602176634e-19, 1e-15);

		// ha vs h / hPa, dL / dam / d / cd / min / D / Da / u / sr
		assert.equal(convertUnitValue(1, "ha", "m^2").value, 10000);
		assert.equal(convertUnitValue(100, "ha", "km^2").value, 1);
		assert.equal(convertUnitValue(1, "hPa", "Pa").value, 100);
		assert.equal(convertUnitValue(1, "h", "s").value, 3600);
		assert.equal(convertUnitValue(1, "dL", "mL").value, 100);
		assert.equal(convertUnitValue(1, "dam", "m").value, 10);
		assert.equal(convertUnitValue(1, "d", "s").value, 86400);
		assert.equal(convertUnitValue(1, "yr", "s").value, 31557600);
		assert.equal(convertUnitValue(1, "min", "s").value, 60);
		assert.equal(convertUnitValue(1, "cd", "cd").value, 1);
		assert.equal(convertUnitValue(1, "D", "1/m").value, 1);
		assert.equal(convertUnitValue(1, "Da", "u").value, 1);
		assert.equal(convertUnitValue(1, "Da", "amu").value, 1);
		assert.equal(convertUnitValue(1, "sr", "msr").value, 1000);
	});

	it("elutasítja a kettős prefixeket, nem-prefixálható egységek prefixálását és az ismeretlen/hibás egységeket", () => {
		const invalidUnits = [
			"mmg",
			"kkm",
			"mµm",
			"aa",
			"mkg",
			"kmin",
			"kmmHg",
			"m°C",
			"mD",
			"krpm",
			"kha",
			"m2",
			"100 m",
			"m s",
			"N m",
			"m^2^3",
			"m²^3",
			"m⁻",
			"m⁺",
		];
		for (const bad of invalidUnits) {
			assert.throws(
				() => convertUnitValue(1, bad, "SI"),
				/Ismeretlen mértékegység|Váratlan|Láncolt|Hiányzó|számliterál/i,
				`El kell utasítani: ${JSON.stringify(bad)}`,
			);
		}
	});
});

describe("EARS-UNIT-03: Kimerítő fizikai & biofizikai arany tesztmátrix (≥ 55 konverzió + A→B→A round-trip)", () => {
	const goldenCases: ReadonlyArray<readonly [number, string, string, number, boolean?]> = [
		// Hossz / terület / optika / intenzitás (12)
		[550, "nm", "m", 5.5e-7, true],
		[1, "Å", "nm", 0.1, true],
		[10, "Å", "m", 1e-9, true],
		[500, "µm", "mm", 0.5, true],
		[1, "am", "m", 1e-18, true],
		[1, "ha", "m^2", 10000, true],
		[100, "ha", "km^2", 1, true],
		[100, "cm^-1", "m^-1", 10000, true],
		[2.5, "D", "m^-1", 2.5, true],
		[1, "1/m", "D", 1, true],
		[1, "W/cm^2", "W/m^2", 10000, true],
		[10, "mW/cm^2", "W/m^2", 100, true],

		// Síkszög / térszög / ultracentrifuga / fotometria (15)
		[1, "arcmin", "rad", Math.PI / 10800],
		[60, "arcmin", "deg", 1],
		[3600, "arcsec", "deg", 1],
		[100, "grad", "deg", 90],
		[100, "gon", "deg", 90],
		[1, "rev", "deg", 360],
		[1, "turn", "rad", 2 * Math.PI],
		[180, "deg", "rad", Math.PI],
		[90, "°", "rad", Math.PI / 2],
		[60000, "rpm", "rad/s", 2000 * Math.PI],
		[60, "rpm", "rev/s", 1],
		[1, "sr", "msr", 1000, true],
		[1, "W/(m^2*sr)", "mW/(cm^2*sr)", 0.1, true],
		[1, "cd*sr", "lm", 1, true],
		[1, "lm/m^2", "lx", 1, true],

		// Energia / sugárzás / spektroszkópia / molekuláris (20)
		[1, "eV", "J", 1.602176634e-19],
		[50, "keV", "J", 8.01088317e-15],
		[1, "MeV", "J", 1.602176634e-13],
		[1000, "keV", "MeV", 1, true],
		[1, "cal", "J", 4.184],
		[1, "kcal", "kJ", 4.184],
		[1, "kcal/mol", "kJ/mol", 4.184],
		[1, "Wh", "kJ", 3.6],
		[1, "kWh", "MJ", 3.6],
		[1, "erg", "J", 1e-7, true],
		[1, "Ci", "Bq", 3.7e10],
		[1, "mCi", "MBq", 37],
		[1, "µCi", "kBq", 37],
		[1000, "MBq", "GBq", 1, true],
		[500, "mGy", "Gy", 0.5, true],
		[2500, "µSv", "mSv", 2.5, true],
		[1000, "mSv", "Sv", 1, true],
		[2.5, "J/kg", "Gy", 2.5, true],
		[50, "kDa", "kg", 50e3 * 1.66053906892e-27],
		[1, "Da", "u", 1, true],

		// Nyomás / viszkozitás / hemodinamika / légzés (15)
		[120, "mmHg", "Pa", 15998.6864898],
		[120, "mmHg", "kPa", 15.9986864898],
		[1, "atm", "Pa", 101325],
		[1, "atm", "bar", 1.01325],
		[1013.25, "mbar", "atm", 1],
		[760, "Torr", "atm", 1],
		[1, "bar", "kPa", 100, true],
		[10, "cmH2O", "Pa", 980.665],
		[10, "cmH2O", "mmHg", 980.665 / 133.322387415],
		[1, "P", "Pa*s", 0.1, true],
		[1, "cP", "mPa*s", 1, true],
		[3.5, "cP", "Pa*s", 0.0035, true],
		[1, "dyn", "N", 1e-5, true],
		[5, "L/min", "m^3/s", 5e-3 / 60],
		[60, "mL/s", "L/min", 3.6],

		// Térfogat / sűrűség / koncentráció / membrán / elektrofiziológia (23)
		[1, "L", "m^3", 1e-3, true],
		[1, "L", "dm^3", 1, true],
		[1000, "mL", "L", 1, true],
		[1, "mL", "cm^3", 1, true],
		[1000, "µL", "mL", 1, true],
		[1, "g/cm^3", "kg/m^3", 1000, true],
		[100, "mg/dL", "g/L", 1, true],
		[1, "g/L", "kg/m^3", 1, true],
		[1, "M", "mol/m^3", 1000, true],
		[1, "M", "mmol/L", 1000, true],
		[1, "mM", "mol/m^3", 1, true],
		[1000, "µM", "mM", 1, true],
		[1000, "nM", "µM", 1, true],
		[300, "mOsm/L", "Osm/m^3", 300, true],
		[1e-5, "cm^2/s", "m^2/s", 1e-9, true],
		[1, "µF/cm^2", "F/m^2", 0.01, true],
		[10, "mS/cm", "S/m", 1, true],
		[1, "GΩ", "MΩ", 1000, true],
		[1, "MΩ", "kΩ", 1000, true],
		[70, "mV", "V", 0.07, true],
		[1000, "pA", "nA", 1, true],
		[1000, "nA", "µA", 1, true],
		[1, "µF", "pF", 1e6, true],

		// Mechanika / idő / precedencia / Unicode (17)
		[36, "km/h", "m/s", 10],
		[10, "N*m", "J", 10, true],
		[8.314e-3, "kJ/(mol*K)", "J/(mol*K)", 8.314, true],
		[1, "kJ/mol/K", "J/(mol*K)", 1000, true],
		[1, "min", "s", 60],
		[1, "h", "s", 3600],
		[1, "day", "s", 86400],
		[1, "yr", "s", 31557600],
		[1, "yr", "day", 365.25],
		[1, "aC", "C", 1e-18, true],
		[1, "EBq", "Bq", 1e18, true],
		[1, "m²", "cm²", 10000, true],
		[100, "cm⁻¹", "m⁻¹", 10000, true],
		[1, "m·s⁻²", "cm⋅s⁻²", 100, true],
		[1, "μm", "nm", 1000, true], // U+03BC
		[1, "kΩ", "ohm", 1000, true], // U+2126
		[1, "Å", "nm", 0.1, true], // U+212B
	];

	it("minden (≥ 55) arany konverzió egzakt pontosságot és A → B → A round-trip invariánst teljesít", () => {
		assert.ok(goldenCases.length >= 100, `Legalább 55 (ténylegesen ${goldenCases.length}) konverzió szükséges`);
		for (const [val, fromU, toU, expected, exact] of goldenCases) {
			const fwd = convertUnitValue(val, fromU, toU);
			const label = `${val} ${fromU} -> ${toU}`;
			if (exact) {
				assert.equal(fwd.value, expected, `${label}: pontos === egyezés szükséges`);
			} else {
				assertRelApprox(fwd.value, expected, 1e-12, label);
			}
			const back = convertUnitValue(fwd.value, toU, fromU);
			assertRelApprox(back.value, val, 1e-12, `round-trip ${label}`);
		}
	});

	it("darabolt exp10 ciklus: am^12*am^12 extrém skálák overflow/underflow nélkül, conversionFactor végesség-őrrel", () => {
		const res1 = convertUnitValue(1e200, "am^12*am^12", "m^12*m^12");
		assertRelApprox(res1.value, 1e-232, 1e-12, "1e200 am^12*am^12 -> m^12*m^12");
		assert.equal(res1.conversionFactor, undefined, "0-ra kerekedő extrém conversionFactor legyen undefined");

		const res2 = convertUnitValue(1e-200, "Em^12*Em^12", "SI");
		assertRelApprox(res2.value, 1e232, 1e-12, "1e-200 Em^12*Em^12 -> SI");
		assert.equal(res2.toUnit, "m²⁴");
		assert.equal(res2.conversionFactor, undefined, "Infinity extrém conversionFactor legyen undefined");

		// Extrém különbség (netExp10 = -864) tiszta alulcsordulás-hibával
		assert.throws(() => convertUnitValue(1, "am^12*am^12", "Em^12*Em^12"));

		// Nagy inputValue + negatív netExp10 + netScale > 1 nem csordulhat túl köztes lépésben
		const res3 = convertUnitValue(1e308, "in", "m");
		assertRelApprox(res3.value, 2.54e306, 1e-12, "1e308 in -> m");

		// -0 normalizálás (érték és dimenzióvektor m^-0 / m⁻⁰)
		const negZero = convertUnitValue(-0, "nm", "m");
		assert.equal(Object.is(negZero.value, 0), true);
		for (const zeroExpUnit of ["m^-0", "m⁻⁰"]) {
			const zExp = convertUnitValue(1, zeroExpUnit, "SI");
			assert.equal(zExp.dimensionVector.every((c) => Object.is(c, 0)), true, `${zeroExpUnit}: +0 szükséges`);
		}
	});

	it("bal-asszociatív precedencia: kJ/mol*K ≠ J/(mol*K), de kJ/mol/K === kJ/(mol*K)", () => {
		assert.equal(convertUnitValue(1, "kJ/mol/K", "kJ/(mol*K)").value, 1);
		assert.throws(() => convertUnitValue(1, "kJ/mol*K", "J/(mol*K)"), /\[M·L²·Θ·T⁻²·N⁻¹\].*\[M·L²·T⁻²·Θ⁻¹·N⁻¹\]/);
	});
});

describe("EARS-UNIT-04: Affin hőmérséklet-átváltás & összetett affin elutasítás", () => {
	it("pontos affin hőmérséklet-átváltások 0 köztes Kelvin-drifttel és -0 normalizálással", () => {
		const cases: ReadonlyArray<readonly [number, string, string, number]> = [
			[0, "°C", "K", 273.15],
			[37, "°C", "K", 310.15],
			[-273.15, "°C", "K", 0],
			[98.6, "°F", "°C", 37],
			[37, "degC", "degF", 98.6],
			[310.15, "K", "°C", 37],
			[32, "°F", "K", 273.15],
			[212, "°F", "°C", 100],
			[25, "°C", "degC", 25],
			[77, "°F", "degF", 77],
			[0, "°C", "mK", 273150],
			[273150, "mK", "°C", 0],
			[-273.15, "°C", "mK", 0],
		];

		for (const [val, fromU, toU, expected] of cases) {
			const res = convertUnitValue(val, fromU, toU);
			assert.equal(res.isAffine, true, `${val} ${fromU} -> ${toU}: isAffine kötelező`);
			assert.equal(res.conversionFactor, undefined);
			assert.equal(res.dimension, "[Θ]");
			assert.equal(res.siCanonical, "K");
			if (expected === 0) {
				assert.equal(Object.is(res.value, 0), true, `${val} ${fromU} -> ${toU}: +0 szükséges (nem -0)`);
			} else {
				assertRelApprox(res.value, expected, 1e-12, `${val} ${fromU} -> ${toU}`);
			}
		}

		// Valódi IEEE-754 alulcsordulás affin -> lineáris ágon (kelvin !== 0 -> 0) hibát dob
		assert.throws(() => convertUnitValue(0, "°C", "(EK^12)/(aK^11)"), /Alulcsordulás/i);
	});

	it("elutasítja az összetett/hatványozott affin hőmérsékleti egységeket és K (kelvin) használatát javasolja ΔT-hez", () => {
		const compoundAffine = ["°C/m", "J/degC", "degC^2", "1/°C", "degC*m", "K/°C"];
		for (const bad of compoundAffine) {
			assert.throws(
				() => convertUnitValue(1, bad, "K/m"),
				(err: unknown) => err instanceof Error && /ΔT|kelvin|'K'/i.test(err.message),
				`Összetett affin fromUnit elutasítása: ${bad}`,
			);
			assert.throws(
				() => convertUnitValue(1, "K/m", bad),
				(err: unknown) => err instanceof Error && /ΔT|kelvin|'K'/i.test(err.message),
				`Összetett affin toUnit elutasítása: ${bad}`,
			);
		}
	});
});

describe("EARS-UNIT-05: Inkompatibilis dimenziók elutasítása (≥ 18 pár)", () => {
	const incompatiblePairs: ReadonlyArray<readonly [string, string, string, string]> = [
		["nm", "J", "[L]", "[M·L²·T⁻²]"],
		["nm", "eV", "[L]", "[M·L²·T⁻²]"],
		["eV", "kJ/mol", "[M·L²·T⁻²]", "[M·L²·T⁻²·N⁻¹]"],
		["eV", "W", "[M·L²·T⁻²]", "[M·L²·T⁻³]"],
		["Gy", "Bq", "[L²·T⁻²]", "[T⁻¹]"],
		["mmHg", "J", "[M·L⁻¹·T⁻²]", "[M·L²·T⁻²]"],
		["m/s", "m/s^2", "[L·T⁻¹]", "[L·T⁻²]"],
		["C", "K", "[T·I]", "[Θ]"],
		["°C", "J", "[Θ]", "[M·L²·T⁻²]"],
		["M", "g/L", "[N·L⁻³]", "[M·L⁻³]"],
		["Pa", "N", "[M·L⁻¹·T⁻²]", "[M·L·T⁻²]"],
		["Hz", "s", "[T⁻¹]", "[T]"],
		["kJ/mol*K", "J/(mol*K)", "[M·L²·Θ·T⁻²·N⁻¹]", "[M·L²·T⁻²·Θ⁻¹·N⁻¹]"],
		["rad", "Gy", "[rad]", "[L²·T⁻²]"],
		["deg", "sr", "[rad]", "[sr]"],
		["rpm", "Hz", "[rad·T⁻¹]", "[T⁻¹]"],
		["Hz", "rad/s", "[T⁻¹]", "[rad·T⁻¹]"],
		["cd", "lm", "[J]", "[J·sr]"],
		["rad", "1", "[rad]", "[1]"],
	];

	it("mind a ≥ 18 inkompatibilis dimenziópárt elutasítja mindkét dimenzió megnevezésével", () => {
		assert.ok(incompatiblePairs.length >= 18);
		for (const [fromU, toU, dimA, dimB] of incompatiblePairs) {
			assert.throws(
				() => convertUnitValue(1, fromU, toU),
				(err: unknown) => {
					assert.ok(err instanceof Error);
					assert.ok(err.message.includes(dimA), `${fromU}->${toU}: hiányzik ${dimA} ebből: ${err.message}`);
					assert.ok(err.message.includes(dimB), `${fromU}->${toU}: hiányzik ${dimB} ebből: ${err.message}`);
					return true;
				},
				`${fromU} -> ${toU} dimenzióhibát kell dobjon`,
			);
		}
	});
});
