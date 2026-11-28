import type { PluginToolRenderProps } from "learnharness-plugin-api";
import type { MathMode, MathResult, UsedConstant, UsedVar } from "./ast-engine.ts";
import { formatNumberPair } from "./constants.ts";

interface ToolInputSummary {
	expression?: string;
	mode?: MathMode;
}

function el(tag: string, className?: string, text?: string): HTMLElement {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

function readInput(tool: PluginToolRenderProps): ToolInputSummary {
	if (!tool.input || typeof tool.input !== "object" || Array.isArray(tool.input)) {
		return {};
	}
	const raw = tool.input as Record<string, unknown>;
	return {
		expression: typeof raw.expression === "string" ? raw.expression : undefined,
		mode:
			raw.mode === "eval" || raw.mode === "solve_root" || raw.mode === "integrate"
				? raw.mode
				: undefined,
	};
}

function readDetails(tool: PluginToolRenderProps): Partial<MathResult> | null {
	const candidate =
		tool.result && typeof tool.result === "object" && "details" in tool.result && tool.result.details
			? tool.result.details
			: tool.output;
	if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
		return candidate as Partial<MathResult>;
	}
	return null;
}

function modeBadgeText(mode: MathMode | undefined): string | null {
	if (mode === "solve_root") return "gyök";
	if (mode === "integrate") return "∫";
	return null;
}

function buildDetailItems(details: Partial<MathResult>): string[] {
	const items: string[] = [];

	if (details.mode === "solve_root") {
		const v = details.variable ?? "x";
		if (details.lower !== undefined && details.upper !== undefined) {
			items.push(`${v} ∈ [${details.lower}, ${details.upper}]`);
		}
		if (details.iterations !== undefined) {
			items.push(`iteráció: ${details.iterations}`);
		}
		if (details.residual !== undefined) {
			items.push(`maradék: ${formatNumberPair(details.residual).scientific}`);
		}
		if (details.converged === false) {
			items.push("nem konvergált");
		}
	} else if (details.mode === "integrate") {
		const v = details.variable ?? "x";
		if (details.lower !== undefined && details.upper !== undefined) {
			items.push(`${v} ∈ [${details.lower}, ${details.upper}]`);
		}
		if (details.steps !== undefined) {
			items.push(`lépés: ${details.steps}`);
		}
	}

	const constants = details.constantsUsed as Record<string, UsedConstant> | undefined;
	if (constants && typeof constants === "object") {
		for (const [name, entry] of Object.entries(constants)) {
			items.push(`${name}=${entry.value} ${entry.unit}`);
		}
	}

	const vars = details.varsUsed as Record<string, UsedVar> | undefined;
	if (vars && typeof vars === "object") {
		for (const [name, entry] of Object.entries(vars)) {
			items.push(`${name}=${entry.value}${entry.overridesConstant ? " (felülírva)" : ""}`);
		}
	}

	return items;
}

export function mountMathToolCard(container: HTMLElement, tool: PluginToolRenderProps): () => void {
	const signal = tool.signal;
	let renderAbort: AbortController | null = null;
	let expanded = false;

	const render = (): void => {
		if (signal.aborted) return;
		renderAbort?.abort();
		renderAbort = new AbortController();
		const rSignal = renderAbort.signal;

		const input = readInput(tool);
		const details = readDetails(tool);
		const mode = details?.mode ?? input.mode;
		const expr = details?.expression ?? input.expression ?? "";
		const badgeText = modeBadgeText(mode);

		const root = el("div", "mv-card");
		const row = el("div", "mv-row");

		if (tool.state === "input-streaming" || tool.state === "input-available") {
			row.appendChild(el("span", "mv-dot mv-dot-pending"));
			if (badgeText) row.appendChild(el("span", "mv-badge", badgeText));
			if (expr) row.appendChild(el("code", "mv-expr", expr));
			row.appendChild(el("span", "mv-muted", "Számítás..."));
			root.appendChild(row);
			container.replaceChildren(root);
			return;
		}

		if (tool.state === "output-error" || tool.result?.isError) {
			root.className = "mv-card mv-card-error";
			row.appendChild(el("span", "mv-dot mv-dot-error"));
			if (badgeText) row.appendChild(el("span", "mv-badge", badgeText));
			if (expr) row.appendChild(el("code", "mv-expr", expr));
			row.appendChild(el("span", "mv-error", tool.errorText ?? "Számítási hiba."));
			root.appendChild(row);
			container.replaceChildren(root);
			return;
		}

		row.appendChild(el("span", "mv-dot mv-dot-ok"));
		if (badgeText) row.appendChild(el("span", "mv-badge", badgeText));
		if (expr) row.appendChild(el("code", "mv-expr", expr));
		row.appendChild(el("span", "mv-eq", "="));

		const formatted =
			details && typeof details.value === "number"
				? formatNumberPair(details.value)
				: details?.formatted;

		if (formatted) {
			row.appendChild(el("code", "mv-val", formatted.decimal));
			row.appendChild(el("span", "mv-sci", `(${formatted.scientific})`));
		} else {
			row.appendChild(el("span", "mv-muted", "Kész"));
		}

		const detailItems = details ? buildDetailItems(details) : [];
		if (detailItems.length > 0) {
			const toggleBtn = el("button", "mv-toggle", "Részletek");
			toggleBtn.setAttribute("type", "button");
			toggleBtn.setAttribute("aria-expanded", expanded ? "true" : "false");
			toggleBtn.addEventListener(
				"click",
				() => {
					if (signal.aborted) return;
					expanded = !expanded;
					render();
				},
				{ signal: rSignal },
			);
			row.appendChild(toggleBtn);
		}

		root.appendChild(row);

		if (expanded && detailItems.length > 0) {
			root.appendChild(el("div", "mv-details", detailItems.join(" · ")));
		}

		container.replaceChildren(root);
	};

	const onAbort = (): void => {
		renderAbort?.abort();
		renderAbort = null;
	};
	signal.addEventListener("abort", onAbort, { once: true });

	render();

	return () => {
		signal.removeEventListener("abort", onAbort);
		onAbort();
		container.replaceChildren();
	};
}
