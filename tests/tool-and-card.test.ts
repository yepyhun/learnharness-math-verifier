import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import type {
	PluginBackendContext,
	PluginFrontendContext,
	PluginInstructions,
	PluginToolRenderer,
	PluginToolRenderProps,
	PluginTools,
} from "learnharness-plugin-api";
import { activate as activateBackend } from "../src/backend.ts";
import { activate as activateFrontend } from "../src/main.ts";
import { MATH_CALCULATE_SCHEMA, MATH_INSTRUCTIONS } from "../src/tool.ts";

class FakeElement {
	tagName: string;
	className = "";
	textContent = "";
	children: FakeElement[] = [];
	attrs = new Map<string, string>();
	listeners = new Map<string, Set<() => void>>();

	constructor(tag: string) {
		this.tagName = tag.toUpperCase();
	}

	appendChild(child: FakeElement): FakeElement {
		this.children.push(child);
		return child;
	}

	append(...nodes: FakeElement[]): void {
		for (const node of nodes) this.children.push(node);
	}

	replaceChildren(...nodes: FakeElement[]): void {
		this.children = [...nodes];
	}

	setAttribute(name: string, value: string): void {
		this.attrs.set(name, String(value));
	}

	getAttribute(name: string): string | null {
		return this.attrs.get(name) ?? null;
	}

	addEventListener(type: string, listener: () => void, options?: { signal?: AbortSignal }): void {
		if (options?.signal?.aborted) return;
		let set = this.listeners.get(type);
		if (!set) {
			set = new Set();
			this.listeners.set(type, set);
		}
		set.add(listener);
		options?.signal?.addEventListener(
			"abort",
			() => {
				set?.delete(listener);
			},
			{ once: true },
		);
	}

	click(): void {
		const set = this.listeners.get("click");
		if (!set) return;
		for (const fn of [...set]) fn();
	}

	collectText(): string {
		if (this.children.length === 0) return this.textContent;
		return [this.textContent, ...this.children.map((c) => c.collectText())].filter(Boolean).join(" ");
	}

	findByTag(tag: string): FakeElement[] {
		const target = tag.toUpperCase();
		const out: FakeElement[] = [];
		if (this.tagName === target) out.push(this);
		for (const child of this.children) out.push(...child.findByTag(target));
		return out;
	}

	findByClass(cls: string): FakeElement[] {
		const out: FakeElement[] = [];
		const classes = this.className.split(/\s+/).filter(Boolean);
		if (classes.includes(cls)) out.push(this);
		for (const child of this.children) out.push(...child.findByClass(cls));
		return out;
	}
}

const originalDocument = (globalThis as { document?: unknown }).document;

afterEach(() => {
	if (originalDocument === undefined) {
		delete (globalThis as { document?: unknown }).document;
	} else {
		(globalThis as { document?: unknown }).document = originalDocument;
	}
});

function installFakeDocument(): void {
	(globalThis as { document?: unknown }).document = {
		createElement: (tag: string) => new FakeElement(tag),
	};
}

function resolveHostRoot(): string | null {
	const candidate = process.env.LEARNHARNESS_HOST_ROOT?.trim() || process.env.LEARNHARNESS_REPO_ROOT?.trim();
	if (!candidate) return null;
	return candidate;
}

describe("EARS-05: Host v0.7.0 backend integráció, valódi séma-validáció és kompakt inline tool-kártya", () => {
	it("backend.ts csak teacher és practice ágenseknek regisztrál instrukciót és math_calculate eszközt", async () => {
		const instructions: PluginInstructions[] = [];
		const toolRegs: PluginTools[] = [];
		let unregInstCount = 0;
		let unregToolsCount = 0;

		const ctx = {
			registerInstructions(item: PluginInstructions) {
				instructions.push(item);
				return () => {
					unregInstCount += 1;
				};
			},
			registerTools(item: PluginTools) {
				toolRegs.push(item);
				return () => {
					unregToolsCount += 1;
				};
			},
		} as unknown as PluginBackendContext;

		const cleanup = activateBackend(ctx);
		assert.equal(typeof cleanup, "function");

		assert.equal(instructions.length, 1);
		assert.deepEqual(instructions[0]!.agents, ["teacher", "practice"]);
		assert.equal(instructions[0]!.text, MATH_INSTRUCTIONS);
		assert.equal(instructions[0]!.text.split("\n").length, 5);
		assert.ok(instructions[0]!.text.includes("convert_unit"));
		assert.ok(instructions[0]!.text.includes("toUnit: 'SI'"));
		assert.ok(instructions[0]!.text.includes("E = h*c/λ"));
		assert.ok(instructions[0]!.text.includes("N_A"));
		assert.ok(instructions[0]!.text.includes("ω = 2*pi*f"));

		assert.equal(toolRegs.length, 1);
		assert.deepEqual(toolRegs[0]!.agents, ["teacher", "practice"]);

		const tools = toolRegs[0]!.create({ chatId: "chat-1", agent: "teacher" });
		assert.equal(tools.length, 1);
		const tool = tools[0]!;
		assert.equal(tool.name, "math_calculate");
		assert.equal(tool.executionMode, "parallel");
		assert.equal(tool.replay, "safe");

		const out = await tool.execute("tc-1", { expression: "2^10 + g0" });
		const textBlock = out.content[0];
		assert.ok(textBlock && textBlock.type === "text" && textBlock.text.includes("1033.80665"));
		const details = out.details as { value: number; constantsUsed: Record<string, { value: number }> };
		assert.equal(details.value, 1033.80665);
		assert.equal(details.constantsUsed.g0?.value, 9.80665);

		// Hibánál natív Error dobása (nem { ok: false })
		await assert.rejects(() => tool.execute("tc-2", { expression: "1 / 0" }));

		if (typeof cleanup === "function") cleanup();
		assert.equal(unregInstCount, 1);
		assert.equal(unregToolsCount, 1);
	});

	it("MATH_CALCULATE_SCHEMA átmegy a valódi host validatePluginSchema ellenőrzésén", async () => {
		const hostRoot = resolveHostRoot();
		assert.ok(hostRoot, "LEARNHARNESS_HOST_ROOT nincs beállítva a host séma-validációhoz");
		const validationPath = path.join(hostRoot, "src", "core", "plugin-validation.ts");
		assert.equal(fs.existsSync(validationPath), true, `Hiányzik: ${validationPath}`);

		const mod = await import(pathToFileURL(validationPath).href);
		const validatePluginSchema = mod.validatePluginSchema as (schema: unknown) => {
			Check: (value: unknown) => boolean;
		};

		const validator = validatePluginSchema(MATH_CALCULATE_SCHEMA);
		assert.equal(validator.Check({ expression: "2 + 2" }), true);
		assert.equal(
			validator.Check({
				expression: "x^2 - 2",
				mode: "solve_root",
				variable: "x",
				lower: 0,
				upper: 2,
				maxIterations: 40,
				tolerance: 1e-10,
			}),
			true,
		);
		assert.equal(
			validator.Check({
				expression: "sin(x)",
				mode: "integrate",
				lower: 0,
				upper: 3.14,
				steps: 100,
			}),
			true,
		);
		assert.equal(validator.Check({ expression: "2 + 2", unknownField: true }), false);
		assert.equal(validator.Check({ expression: "2 + 2", mode: "exec" }), false);
		assert.equal(validator.Check({ expression: "sin(x)", mode: "integrate", steps: 999 }), false);
		// W5: üres/hibás variable és páratlan steps elutasítása sémával
		assert.equal(validator.Check({ expression: "x", variable: "" }), false);
		assert.equal(validator.Check({ expression: "x", variable: "1x" }), false);
		assert.equal(validator.Check({ expression: "x", steps: 99 }), false);

		// EARS-UNIT-01: convert_unit séma-validáció
		assert.equal(
			validator.Check({ mode: "convert_unit", expression: "550", fromUnit: "nm", toUnit: "m" }),
			true,
		);
		assert.equal(
			validator.Check({ mode: "convert_unit", expression: "120", fromUnit: "mmHg", toUnit: "SI" }),
			true,
		);
		assert.equal(
			validator.Check({ mode: "convert_unit", expression: "550", fromUnit: "", toUnit: "m" }),
			false,
		);
		assert.equal(
			validator.Check({ mode: "convert_unit", expression: "550", fromUnit: "nm", toUnit: "x".repeat(129) }),
			false,
		);
		assert.equal(
			validator.Check({ mode: "convert_unit", expression: "550", fromUnit: "nm", toUnit: "m", extra: 1 }),
			false,
		);
	});

	it("main.ts és tool-card.ts minden állapotot 1 sorban, 0 innerHTML-lel és AbortController takarítással renderel", () => {
		installFakeDocument();

		const renderers: PluginToolRenderer[] = [];
		let unregCount = 0;
		const fCtx = {
			registerToolRenderer(renderer: PluginToolRenderer) {
				renderers.push(renderer);
				return () => {
					unregCount += 1;
				};
			},
		} as unknown as PluginFrontendContext;

		const disposeFrontend = activateFrontend(fCtx);
		assert.equal(renderers.length, 1);
		assert.equal(renderers[0]!.toolName, "math_calculate");

		const mount = renderers[0]!.mount;

		// 1) input-streaming & input-available
		for (const state of ["input-streaming", "input-available"] as const) {
			const container = new FakeElement("div");
			const ac = new AbortController();
			const cleanup = mount(container as unknown as HTMLElement, {
				toolName: "math_calculate",
				toolCallId: "tc-stream",
				input: { expression: "sin(pi / 6)" },
				state,
				signal: ac.signal,
			});
			const txt = container.collectText();
			assert.ok(txt.includes("sin(pi / 6)"));
			assert.ok(/számítás/i.test(txt));
			if (typeof cleanup === "function") cleanup();
			assert.equal(container.children.length, 0);
		}

		// 2) output-available (integrate + constantsUsed + Részletek toggle + abort cleanup)
		{
			const container = new FakeElement("div");
			const ac = new AbortController();
			const props: PluginToolRenderProps = {
				toolName: "math_calculate",
				toolCallId: "tc-int",
				input: { expression: "sin(x)", mode: "integrate", lower: 0, upper: Math.PI, steps: 100 },
				state: "output-available",
				result: {
					content: [{ type: "text", text: "2" }],
					isError: false,
					details: {
						mode: "integrate",
						expression: "sin(x)",
						value: 2,
						formatted: { decimal: "2", scientific: "2.000000e+0" },
						constantsUsed: { pi: { value: Math.PI, unit: "1" } },
						varsUsed: {},
						variable: "x",
						lower: 0,
						upper: Math.PI,
						steps: 100,
					},
				},
				signal: ac.signal,
			};

			const cleanup = mount(container as unknown as HTMLElement, props);
			const initialText = container.collectText();
			assert.ok(initialText.includes("∫"), "integrate módnak ∫ címkét kell mutatnia");
			assert.ok(initialText.includes("sin(x)"));
			assert.ok(initialText.includes("2"));

			const btn = container.findByTag("button")[0];
			assert.ok(btn, "Részletek gomb meg kell jelenjen");
			assert.equal(btn.getAttribute("aria-expanded"), "false");

			btn.click();
			const expandedText = container.collectText();
			assert.ok(expandedText.includes("100"), "Részletekben a lépésszámnak meg kell jelennie");
			assert.ok(expandedText.includes("pi"), "Részletekben a használt konstansnak meg kell jelennie");
			assert.equal(container.findByTag("button")[0]?.getAttribute("aria-expanded"), "true");

			// Abort után a listener már nem aktív
			ac.abort();
			const currentBtn = container.findByTag("button")[0];
			currentBtn?.click();
			assert.equal(container.findByTag("button")[0]?.getAttribute("aria-expanded"), "true");

			if (typeof cleanup === "function") cleanup();
			assert.equal(container.children.length, 0);
		}

		// 3) output-available (solve_root -> gyök címke)
		{
			const container = new FakeElement("div");
			const ac = new AbortController();
			mount(container as unknown as HTMLElement, {
				toolName: "math_calculate",
				toolCallId: "tc-root",
				input: { expression: "x^2 - 2", mode: "solve_root" },
				state: "output-available",
				output: {
					mode: "solve_root",
					expression: "x^2 - 2",
					value: Math.SQRT2,
					formatted: { decimal: "1.41421356237", scientific: "1.414214e+0" },
					constantsUsed: {},
					varsUsed: {},
					variable: "x",
					lower: 0,
					upper: 2,
					residual: 1e-14,
					iterations: 42,
					bracketWidth: 4e-13,
					converged: true,
				},
				signal: ac.signal,
			});
			const txt = container.collectText();
			assert.ok(txt.includes("gyök"), "solve_root módnak gyök címkét kell mutatnia");
			assert.ok(txt.includes("1.41421"), `Kompakt érték a fejlécben: ${txt}`);
			const rootBtn = container.findByTag("button")[0];
			assert.ok(rootBtn, "Részletek gomb kötelező");
			rootBtn.click();
			const rootExpanded = container.collectText();
			assert.ok(rootExpanded.includes("1.4142135623730951"), `Pontos érték Részletekben: ${rootExpanded}`);
		}

		// 4) output-error
		{
			const container = new FakeElement("div");
			const ac = new AbortController();
			mount(container as unknown as HTMLElement, {
				toolName: "math_calculate",
				toolCallId: "tc-err",
				input: { expression: "1 / 0" },
				state: "output-error",
				errorText: "Nullával való osztás nem értelmezett.",
				signal: ac.signal,
			});
			const txt = container.collectText();
			assert.ok(txt.includes("Nullával való osztás nem értelmezett."));
		}

		if (typeof disposeFrontend === "function") disposeFrontend();
		assert.equal(unregCount, 1);
	});

	it("EARS-FIX-04/05: tool szöveg veszteségmentes & nem-konvergált FIGYELEM, tool-card borostyán figyelmeztetés, backend részleges aktiválási cleanup", async () => {
		// 1) W4: backend.ts registerTools kivétel esetén visszavonja registerInstructions-t
		let unregInstCalls = 0;
		const failingCtx = {
			registerInstructions() {
				return () => {
					unregInstCalls += 1;
				};
			},
			registerTools() {
				throw new Error("registerTools boom");
			},
		} as unknown as PluginBackendContext;

		assert.throws(() => activateBackend(failingCtx), /registerTools boom/);
		assert.equal(unregInstCalls, 1, "registerTools hiba esetén unregInstructions()-t pontosan egyszer kell hívni");

		// 2) B4 + B3 + W1: tool.execute szöveges kimenete veszteségmentes és nem-konvergált esetnél FIGYELEM
		const toolRegs: PluginTools[] = [];
		const okCtx = {
			registerInstructions: () => () => undefined,
			registerTools(item: PluginTools) {
				toolRegs.push(item);
				return () => undefined;
			},
		} as unknown as PluginBackendContext;
		const cleanup = activateBackend(okCtx);
		try {
			const tool = toolRegs[0]!.create({ chatId: "c-v110", agent: "teacher" })[0]!;
			const bigRootOut = await tool.execute("tc-big", {
				mode: "solve_root",
				expression: "x - 1000000000001",
				lower: 0,
				upper: 2000000000003,
			});
			const bigText = (bigRootOut.content[0] as { text: string }).text;
			assert.ok(bigText.includes("1000000000001"), `Ágens-szövegnek pontos számjegyeket kell tartalmaznia: ${bigText}`);
			assert.ok(bigText.includes("(≈ "), `Kerekített tudományos alaknál ≈ jelölés kell: ${bigText}`);

			const jumpOut = await tool.execute("tc-jump", {
				mode: "solve_root",
				expression: "floor(x) - 0.5",
				lower: 0,
				upper: 2,
			});
			const jumpText = (jumpOut.content[0] as { text: string }).text;
			assert.ok(/FIGYELEM/i.test(jumpText), `Nem konvergált gyöknél FIGYELEM kell: ${jumpText}`);
			assert.ok(/nem hitelesített/i.test(jumpText));
			assert.ok(/konvergált: nem/i.test(jumpText));

			const oscOut = await tool.execute("tc-osc", {
				mode: "integrate",
				expression: "cos(400 * pi * x)",
				lower: 0,
				upper: 1,
				steps: 100,
			});
			const oscText = (oscOut.content[0] as { text: string }).text;
			assert.ok(/FIGYELEM/i.test(oscText), `Nem konvergált integrálnál FIGYELEM kell: ${oscText}`);
			assert.ok(/nem hitelesített/i.test(oscText));
			assert.ok(/konvergált: nem/i.test(oscText));
		} finally {
			cleanup();
		}

		// 3) W1 + B4: tool-card nem-konvergált borostyán kártya (solve_root + integrate) & details.value nélküli fallback
		installFakeDocument();
		const renderers: PluginToolRenderer[] = [];
		const disposeFrontend = activateFrontend({
			registerToolRenderer(r: PluginToolRenderer) {
				renderers.push(r);
				return () => undefined;
			},
		} as unknown as PluginFrontendContext);

		try {
			const mount = renderers[0]!.mount;

			for (const mode of ["solve_root", "integrate"] as const) {
				const container = new FakeElement("div");
				const ac = new AbortController();
				const warnMsg =
					mode === "solve_root"
						? "Szakadás, pólus vagy lebegőpontos stagnálás gyanúja."
						: "Az adaptív integrálás nem konvergált.";
				mount(container as unknown as HTMLElement, {
					toolName: "math_calculate",
					toolCallId: `tc-warn-${mode}`,
					input: { expression: mode === "solve_root" ? "floor(x) - 0.5" : "cos(400*pi*x)", mode },
					state: "output-available",
					result: {
						content: [{ type: "text", text: "warn" }],
						isError: false,
						details:
							mode === "solve_root"
								? {
										mode: "solve_root",
										expression: "floor(x) - 0.5",
										value: 1,
										formatted: { decimal: "1", scientific: "1.000000e+0" },
										constantsUsed: {},
										varsUsed: {},
										variable: "x",
										lower: 0,
										upper: 2,
										residual: -0.5,
										iterations: 53,
										converged: false,
										warning: warnMsg,
									}
								: {
										mode: "integrate",
										expression: "cos(400*pi*x)",
										value: 0.123,
										formatted: { decimal: "0.123", scientific: "1.230000e-1" },
										constantsUsed: {},
										varsUsed: {},
										variable: "x",
										lower: 0,
										upper: 1,
										steps: 100,
										panels: 49,
										errorEstimate: 0.25,
										converged: false,
										warning: warnMsg,
									},
					},
					signal: ac.signal,
				});

				assert.equal(container.findByClass("mv-card-warn").length, 1, `${mode}: mv-card-warn kötelező`);
				assert.equal(container.findByClass("mv-dot-warn").length, 1, `${mode}: mv-dot-warn kötelező`);
				assert.equal(container.findByClass("mv-dot-ok").length, 0, `${mode}: mv-dot-ok tilos nem-konvergáltnál`);
				assert.equal(container.findByClass("mv-badge-warn").length, 1, `${mode}: mv-badge-warn kötelező`);
				assert.equal(container.findByClass("mv-warn-line").length, 1, `${mode}: mv-warn-line mindig látható`);
				const initialText = container.collectText();
				assert.ok(initialText.includes("nem konvergált"), `${mode}: 'nem konvergált' látható kell legyen`);
				assert.ok(initialText.includes("≈"), `${mode}: '≈' jel kötelező`);
				assert.ok(initialText.includes(warnMsg), `${mode}: warning szöveg lenyitás nélkül látható kell legyen`);

				if (mode === "integrate") {
					const btn = container.findByTag("button")[0];
					assert.ok(btn);
					btn.click();
					const expandedText = container.collectText();
					assert.ok(expandedText.includes("lépés: 100"), "integrate részletekben 'lépés:' meg kell maradjon");
					assert.ok(expandedText.includes("panel: 49"), "integrate részletekben 'panel:' meg kell jelenjen");
					assert.ok(expandedText.includes("becsült hiba:"), "integrate részletekben 'becsült hiba:' meg kell jelenjen");
				}
			}

			// details.value nélküli fallback (csak formatted) nem omolhat össze
			const fallbackContainer = new FakeElement("div");
			const acFallback = new AbortController();
			mount(fallbackContainer as unknown as HTMLElement, {
				toolName: "math_calculate",
				toolCallId: "tc-fallback",
				input: { expression: "2 + 2" },
				state: "output-available",
				output: {
					mode: "eval",
					expression: "2 + 2",
					formatted: { decimal: "4", scientific: "4.000000e+0" },
				},
				signal: acFallback.signal,
			});
			const fallbackTxt = fallbackContainer.collectText();
			assert.ok(fallbackTxt.includes("4"));
			assert.equal(fallbackContainer.findByClass("mv-sci").length, 0);
			const fallbackBtn = fallbackContainer.findByTag("button")[0];
			assert.ok(fallbackBtn);
			fallbackBtn.click();
			assert.ok(fallbackContainer.collectText().includes("4.000000e+0"));

			// details.value nélküli fallback kis tudományos nagyságrenddel -> .mv-sci megjelenik
			const sciFallbackContainer = new FakeElement("div");
			const acSciFallback = new AbortController();
			mount(sciFallbackContainer as unknown as HTMLElement, {
				toolName: "math_calculate",
				toolCallId: "tc-fallback-sci",
				input: { expression: "5.5e-7" },
				state: "output-available",
				output: {
					mode: "eval",
					expression: "5.5e-7",
					formatted: { decimal: "5.5e-7", scientific: "5.500000e-7" },
				},
				signal: acSciFallback.signal,
			});
			const sciFallbackTxt = sciFallbackContainer.collectText();
			assert.ok(sciFallbackTxt.includes("5.5e-7"));
			assert.ok(sciFallbackTxt.includes("(5.500000e-7)"));
		} finally {
			if (typeof disposeFrontend === "function") disposeFrontend();
		}
	});

	it("EARS-UNIT-06: tool.execute és tool-card.ts convert_unit render (streaming/részleges, ok+Részletek, affin, hiba) 0 undefined és 0 innerHTML", async () => {
		const toolRegs: PluginTools[] = [];
		const disposeBackend = activateBackend({
			registerInstructions: () => () => undefined,
			registerTools(item: PluginTools) {
				toolRegs.push(item);
				return () => undefined;
			},
		} as unknown as PluginBackendContext);

		try {
			const tool = toolRegs[0]!.create({ chatId: "c-unit", agent: "teacher" })[0]!;
			const convOut = await tool.execute("tc-u1", {
				mode: "convert_unit",
				expression: "550",
				fromUnit: "nm",
				toUnit: "m",
			});
			const convText = (convOut.content[0] as { text: string }).text;
			assert.ok(convText.includes("550 nm = 5.5e-7 m"), `Várt convert_unit szöveg: ${convText}`);
			assert.ok(convText.includes("dimenzió: [L]"));
			assert.ok(convText.includes("szorzó: ×1e-9"));

			const affineOut = await tool.execute("tc-u2", {
				mode: "convert_unit",
				expression: "37",
				fromUnit: "°C",
				toUnit: "SI",
			});
			const affineText = (affineOut.content[0] as { text: string }).text;
			assert.ok(affineText.includes("37 °C = 310.15 K"));
			assert.ok(affineText.includes("affin átváltás"));

			const exprOut = await tool.execute("tc-u3", {
				mode: "convert_unit",
				expression: "120 * 1.1",
				fromUnit: "mmHg",
				toUnit: "kPa",
			});
			const exprText = (exprOut.content[0] as { text: string }).text;
			assert.ok(exprText.includes("120 * 1.1 (= 132) mmHg ="));
		} finally {
			disposeBackend();
		}

		installFakeDocument();
		const renderers: PluginToolRenderer[] = [];
		const disposeFrontend = activateFrontend({
			registerToolRenderer(r: PluginToolRenderer) {
				renderers.push(r);
				return () => undefined;
			},
		} as unknown as PluginFrontendContext);

		try {
			const mount = renderers[0]!.mount;

			// 1) input-streaming részleges input (hiányzó fromUnit/toUnit -> 0 "undefined"!)
			{
				const container = new FakeElement("div");
				const ac = new AbortController();
				mount(container as unknown as HTMLElement, {
					toolName: "math_calculate",
					toolCallId: "tc-u-stream-partial",
					input: { mode: "convert_unit", expression: "550" },
					state: "input-streaming",
					signal: ac.signal,
				});
				const txt = container.collectText();
				assert.ok(txt.includes("⇄"));
				assert.ok(txt.includes("550"));
				assert.ok(txt.includes("Átváltás..."));
				assert.equal(txt.includes("undefined"), false, `Nem szerepelhet "undefined": ${txt}`);
			}

			// 2) input-available teljes input
			{
				const container = new FakeElement("div");
				const ac = new AbortController();
				mount(container as unknown as HTMLElement, {
					toolName: "math_calculate",
					toolCallId: "tc-u-avail",
					input: { mode: "convert_unit", expression: "550", fromUnit: "nm", toUnit: "m" },
					state: "input-available",
					signal: ac.signal,
				});
				const txt = container.collectText();
				assert.ok(txt.includes("⇄"));
				assert.ok(txt.includes("550 nm → m"));
				assert.ok(txt.includes("Átváltás..."));
			}

			// 3) output-available sikeres 1-soros kártya + Részletek lenyitás
			{
				const container = new FakeElement("div");
				const ac = new AbortController();
				mount(container as unknown as HTMLElement, {
					toolName: "math_calculate",
					toolCallId: "tc-u-ok",
					input: { mode: "convert_unit", expression: "550", fromUnit: "nm", toUnit: "m" },
					state: "output-available",
					result: {
						content: [{ type: "text", text: "550 nm = 5.5e-7 m" }],
						isError: false,
						details: {
							mode: "convert_unit",
							expression: "550",
							inputValue: 550,
							inputFormatted: { decimal: "550", scientific: "5.500000e+2" },
							value: 5.5e-7,
							formatted: { decimal: "5.5e-7", scientific: "5.500000e-7" },
							fromUnit: "nm",
							toUnit: "m",
							siCanonical: "m",
							dimension: "[L]",
							dimensionVector: [1, 0, 0, 0, 0, 0, 0, 0, 0],
							conversionFactor: 1e-9,
							constantsUsed: {},
							varsUsed: {},
						},
					},
					signal: ac.signal,
				});
				const txt = container.collectText();
				assert.ok(txt.includes("⇄"));
				assert.ok(txt.includes("550 nm"));
				assert.ok(txt.includes("="));
				assert.ok(txt.includes("5.5e-7 m"));
				assert.ok(txt.includes("(5.500000e-7)"));
				assert.equal(txt.includes("undefined"), false);

				const btn = container.findByTag("button")[0];
				assert.ok(btn, "Részletek gomb meg kell jelenjen");
				btn.click();
				const expanded = container.collectText();
				assert.ok(expanded.includes("dimenzió: [L]"));
				assert.ok(expanded.includes("SI: [1, 0, 0, 0, 0, 0, 0, 0, 0]"));
				assert.ok(expanded.includes("szorzó: ×1e-9"));
			}

			// 4) output-available affin kártya
			{
				const container = new FakeElement("div");
				const ac = new AbortController();
				mount(container as unknown as HTMLElement, {
					toolName: "math_calculate",
					toolCallId: "tc-u-affine",
					input: { mode: "convert_unit", expression: "37", fromUnit: "°C", toUnit: "K" },
					state: "output-available",
					output: {
						mode: "convert_unit",
						expression: "37",
						inputValue: 37,
						inputFormatted: { decimal: "37", scientific: "3.700000e+1" },
						value: 310.15,
						formatted: { decimal: "310.15", scientific: "3.101500e+2" },
						fromUnit: "°C",
						toUnit: "K",
						siCanonical: "K",
						dimension: "[Θ]",
						dimensionVector: [0, 0, 0, 0, 1, 0, 0, 0, 0],
						isAffine: true,
						constantsUsed: {},
						varsUsed: {},
					},
					signal: ac.signal,
				});
				const btn = container.findByTag("button")[0];
				assert.ok(btn);
				btn.click();
				const expanded = container.collectText();
				assert.ok(expanded.includes("affin hőmérséklet-átváltás"));
				assert.equal(expanded.includes("szorzó:"), false);
			}

			// 5) output-error kártya
			{
				const container = new FakeElement("div");
				const ac = new AbortController();
				mount(container as unknown as HTMLElement, {
					toolName: "math_calculate",
					toolCallId: "tc-u-err",
					input: { mode: "convert_unit", expression: "550", fromUnit: "nm", toUnit: "J" },
					state: "output-error",
					errorText: 'Nem átváltható mértékegységek: "nm" [L] ≠ "J" [M·L²·T⁻²].',
					signal: ac.signal,
				});
				const txt = container.collectText();
				assert.ok(txt.includes("⇄"));
				assert.ok(txt.includes("550 nm → J"));
				assert.ok(txt.includes("[L]"));
				assert.equal(txt.includes("undefined"), false);
			}
		} finally {
			if (typeof disposeFrontend === "function") disposeFrontend();
		}
	});

	it("v1.2.1 UX: kompakt kártya-formázás (tiszta LHS/RHS, szelektív tudományos jelölés, teljes pontosság Részletekben és LLM szövegben)", async () => {
		const toolRegs: PluginTools[] = [];
		const disposeBackend = activateBackend({
			registerInstructions: () => () => undefined,
			registerTools(item: PluginTools) {
				toolRegs.push(item);
				return () => undefined;
			},
		} as unknown as PluginBackendContext);

		installFakeDocument();
		const renderers: PluginToolRenderer[] = [];
		const disposeFrontend = activateFrontend({
			registerToolRenderer(r: PluginToolRenderer) {
				renderers.push(r);
				return () => undefined;
			},
		} as unknown as PluginFrontendContext);

		try {
			const tool = toolRegs[0]!.create({ chatId: "c-ux", agent: "teacher" })[0]!;
			const mount = renderers[0]!.mount;

			const renderToolCall = async (id: string, input: Record<string, unknown>) => {
				const out = await tool.execute(id, input);
				const container = new FakeElement("div");
				const ac = new AbortController();
				mount(container as unknown as HTMLElement, {
					toolName: "math_calculate",
					toolCallId: id,
					input,
					state: "output-available",
					result: {
						content: out.content,
						isError: false,
						details: out.details,
					},
					signal: ac.signal,
				});
				return {
					toolText: (out.content[0] as { text: string }).text,
					container,
					collapsedText: container.collectText(),
				};
			};

			// 1) 1/3 h -> min: tiszta "1/3 h = 20 min", nincs 16 jegyű float és nincs (2.000000e+1) a fejlécben
			{
				const { toolText, container, collapsedText } = await renderToolCall("ux-1", {
					mode: "convert_unit",
					expression: "1/3",
					fromUnit: "h",
					toUnit: "min",
				});
				// LLM kimenet veszteségmentes marad
				assert.ok(toolText.includes("0.3333333333333333"), `LLM szöveg maradjon pontos: ${toolText}`);
				assert.ok(toolText.includes("(2.000000e+1)"), `LLM szövegben maradjon a tudományos alak: ${toolText}`);

				// Fejléc tiszta
				assert.ok(collapsedText.includes("1/3 h"), `LHS legyen "1/3 h": ${collapsedText}`);
				assert.ok(collapsedText.includes("20 min"), `RHS legyen "20 min": ${collapsedText}`);
				assert.equal(collapsedText.includes("0.3333333333333333"), false, `Ne legyen 16 jegyű float a fejlécben: ${collapsedText}`);
				assert.equal(container.findByClass("mv-sci").length, 0, `Hétköznapi skálán ne legyen .mv-sci: ${collapsedText}`);
				assert.equal(collapsedText.includes("2.000000e+1"), false, `Ne legyen (2.000000e+1) a fejlécben: ${collapsedText}`);

				// Részletekben a teljes pontosság + tudományos alak elérhető
				const btn = container.findByTag("button")[0];
				assert.ok(btn, "Részletek gomb kötelező");
				btn.click();
				const expanded = container.collectText();
				assert.ok(expanded.includes("0.3333333333333333"), `Részletekben maradjon meg a pontos bemenet: ${expanded}`);
				assert.ok(expanded.includes("2.000000e+1"), `Részletekben maradjon meg a tudományos alak: ${expanded}`);
				assert.ok(expanded.includes("dimenzió: [T]"));
			}

			// 2) 0.3333333333333333 h -> min: csupasz hosszú float literál kompakt formázása fejlécben, pontos a Részletekben
			{
				const { container, collapsedText } = await renderToolCall("ux-2", {
					mode: "convert_unit",
					expression: "0.3333333333333333",
					fromUnit: "h",
					toUnit: "min",
				});
				assert.ok(collapsedText.includes("0.333333 h"), `Kompakt LHS várt: ${collapsedText}`);
				assert.ok(collapsedText.includes("20 min"), `Kompakt RHS várt: ${collapsedText}`);
				assert.equal(collapsedText.includes("0.3333333333333333"), false, `Ne maradjon 16 jegyű literál a fejlécben: ${collapsedText}`);
				assert.equal(container.findByClass("mv-sci").length, 0);

				const btn = container.findByTag("button")[0];
				assert.ok(btn);
				btn.click();
				const expanded = container.collectText();
				assert.ok(expanded.includes("0.3333333333333333"), `Részletekben a teljes literál maradjon meg: ${expanded}`);
				assert.ok(expanded.includes("2.000000e+1"));
			}

			// 3) 2.0000000000000004 h -> min: lebegőpontos zaj kiszűrése fejlécben
			{
				const { container, collapsedText } = await renderToolCall("ux-3", {
					mode: "convert_unit",
					expression: "2.0000000000000004",
					fromUnit: "h",
					toUnit: "min",
				});
				assert.ok(collapsedText.includes("2 h"), `Zajmentes LHS várt: ${collapsedText}`);
				assert.ok(collapsedText.includes("120 min"), `Zajmentes RHS várt: ${collapsedText}`);
				assert.equal(collapsedText.includes("2.0000000000000004"), false);
				assert.equal(container.findByClass("mv-sci").length, 0);

				const btn = container.findByTag("button")[0];
				assert.ok(btn);
				btn.click();
				const expanded = container.collectText();
				assert.ok(expanded.includes("2.0000000000000004"));
			}

			// 4) 500 nm -> m (|v| = 5e-7 < 1e-3): tudományos utótag látható marad
			{
				const { container, collapsedText } = await renderToolCall("ux-4", {
					mode: "convert_unit",
					expression: "500",
					fromUnit: "nm",
					toUnit: "m",
				});
				assert.ok(collapsedText.includes("500 nm"));
				assert.ok(collapsedText.includes("5e-7 m"));
				assert.equal(container.findByClass("mv-sci").length, 1, `Kis nagyságrendnél (< 1e-3) kötelező a .mv-sci: ${collapsedText}`);
				assert.ok(collapsedText.includes("(5.000000e-7)"));
			}

			// 5) 2 + 2 = 4: nincs .mv-sci a fejlécben, Részletekben elérhető
			{
				const { container, collapsedText } = await renderToolCall("ux-5", {
					expression: "2 + 2",
				});
				assert.ok(collapsedText.includes("2 + 2"));
				assert.ok(collapsedText.includes("4"));
				assert.equal(container.findByClass("mv-sci").length, 0, `2 + 2 = 4 esetén ne legyen .mv-sci: ${collapsedText}`);
				assert.equal(collapsedText.includes("4.000000e+0"), false);

				const btn = container.findByTag("button")[0];
				assert.ok(btn);
				btn.click();
				const expanded = container.collectText();
				assert.ok(expanded.includes("4.000000e+0"));
			}

			// 6) 1 / 3 és 0.1 + 0.2: kompakt fejléc, teljes pontosság Részletekben és LLM szövegben
			{
				const rThird = await renderToolCall("ux-6a", { expression: "1 / 3" });
				assert.ok(rThird.toolText.includes("0.3333333333333333"));
				assert.ok(rThird.collapsedText.includes("0.333333"), `1/3 kompakt fejléc várt: ${rThird.collapsedText}`);
				assert.equal(rThird.collapsedText.includes("0.3333333333333333"), false);
				assert.equal(rThird.container.findByClass("mv-sci").length, 0);
				const btnThird = rThird.container.findByTag("button")[0];
				assert.ok(btnThird);
				btnThird.click();
				const expThird = rThird.container.collectText();
				assert.ok(expThird.includes("0.3333333333333333"));
				assert.ok(expThird.includes("3.333333e-1"));

				const rFloatNoise = await renderToolCall("ux-6b", { expression: "0.1 + 0.2" });
				assert.ok(rFloatNoise.toolText.includes("0.30000000000000004"));
				assert.equal(rFloatNoise.container.findByClass("mv-val")[0]?.textContent, "0.3");
				assert.equal(rFloatNoise.container.findByClass("mv-sci").length, 0);
				const btnNoise = rFloatNoise.container.findByTag("button")[0];
				assert.ok(btnNoise);
				btnNoise.click();
				assert.ok(rFloatNoise.container.collectText().includes("0.30000000000000004"));
			}

			// 7) Küszöbértékek: 0, 0.001, 99999 -> nincs .mv-sci; 0.000999, 100000, h -> van .mv-sci
			for (const expr of ["0", "0.001", "99999"]) {
				const r = await renderToolCall(`ux-nosc-${expr}`, { expression: expr });
				assert.equal(r.container.findByClass("mv-sci").length, 0, `${expr}: nem kell .mv-sci`);
			}
			for (const expr of ["0.000999", "100000", "h"]) {
				const r = await renderToolCall(`ux-sci-${expr}`, { expression: expr });
				assert.equal(r.container.findByClass("mv-sci").length, 1, `${expr}: kötelező .mv-sci`);
			}

			// 8) MATH_INSTRUCTIONS tartalmazza a triviális fejszámolás elkerülésére vonatkozó útmutatást
			assert.ok(/triviális/i.test(MATH_INSTRUCTIONS), "MATH_INSTRUCTIONS említse a triviális hétköznapi számolás elkerülését");
		} finally {
			if (typeof disposeFrontend === "function") disposeFrontend();
			disposeBackend();
		}
	});
});
