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
		assert.equal(instructions[0]!.text.split("\n").length, 2);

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
			assert.ok(txt.includes("1.41421356237"));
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
});
