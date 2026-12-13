import type { PluginToolRenderProps } from "learnharness-plugin-api";
import type { MathMode, MathResult, UsedConstant, UsedVar } from "./ast-engine.ts";
import { formatNumberPair, formatScientificSuffix } from "./constants.ts";

interface ToolInputSummary {
	expression?: string;
	mode?: MathMode;
	fromUnit?: string;
	toUnit?: string;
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
			raw.mode === "eval" || raw.mode === "solve_root" || raw.mode === "integrate" || raw.mode === "convert_unit"
				? raw.mode
				: undefined,
		fromUnit: typeof raw.fromUnit === "string" ? raw.fromUnit : undefined,
		toUnit: typeof raw.toUnit === "string" ? raw.toUnit : undefined,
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
	if (mode === "convert_unit") return "⇄";
	return null;
}

function formatUnitPreview(expr: string, fromUnit?: string, toUnit?: string): string {
	const leftParts: string[] = [];
	if (expr) leftParts.push(expr);
	if (fromUnit) leftParts.push(fromUnit);
	const left = leftParts.join(" ");
	if (toUnit) {
		return left ? `${left} → ${toUnit}` : `→ ${toUnit}`;
	}
	return left;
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
		if (details.panels !== undefined) {
			items.push(`panel: ${details.panels}`);
		}
		if (details.steps !== undefined) {
			items.push(`lépés: ${details.steps}`);
		}
		if (details.errorEstimate !== undefined) {
			items.push(`becsült hiba: ${formatNumberPair(details.errorEstimate).scientific}`);
		}
		if (details.converged === false) {
			items.push("nem konvergált");
		}
	} else if (details.mode === "convert_unit") {
		if (details.dimension) {
			items.push(`dimenzió: ${details.dimension}`);
		}
		if (Array.isArray(details.dimensionVector)) {
			items.push(`SI: [${details.dimensionVector.join(", ")}]`);
		}
		if (details.isAffine) {
			items.push("affin hőmérséklet-átváltás");
		} else if (
			typeof details.conversionFactor === "number" &&
			Number.isFinite(details.conversionFactor) &&
			details.conversionFactor > 0
		) {
			items.push(`szorzó: ×${formatNumberPair(details.conversionFactor).decimal}`);
		}
		if (
			details.expression &&
			details.inputFormatted &&
			details.expression.trim() !== details.inputFormatted.decimal
		) {
			items.push(`kifejezés: ${details.expression}`);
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
		const isUnitMode = mode === "convert_unit";
		const fromUnit = details?.fromUnit ?? input.fromUnit;
		const toUnit = details?.toUnit ?? input.toUnit;

		const root = el("div", "mv-card");
		const row = el("div", "mv-row");

		if (tool.state === "input-streaming" || tool.state === "input-available") {
			row.appendChild(el("span", "mv-dot mv-dot-pending"));
			if (badgeText) row.appendChild(el("span", "mv-badge", badgeText));
			const preview = isUnitMode ? formatUnitPreview(expr, fromUnit, toUnit) : expr;
			if (preview) row.appendChild(el("code", "mv-expr", preview));
			row.appendChild(el("span", "mv-muted", isUnitMode ? "Átváltás..." : "Számítás..."));
			root.appendChild(row);
			container.replaceChildren(root);
			return;
		}

		if (tool.state === "output-error" || tool.result?.isError) {
			root.className = "mv-card mv-card-error";
			row.appendChild(el("span", "mv-dot mv-dot-error"));
			if (badgeText) row.appendChild(el("span", "mv-badge", badgeText));
			const preview = isUnitMode ? formatUnitPreview(expr, fromUnit, toUnit) : expr;
			if (preview) row.appendChild(el("code", "mv-expr", preview));
			row.appendChild(el("span", "mv-error", tool.errorText ?? "Számítási hiba."));
			root.appendChild(row);
			container.replaceChildren(root);
			return;
		}

		const isWarn = details?.converged === false;
		if (isWarn) {
			root.className = "mv-card mv-card-warn";
			row.appendChild(el("span", "mv-dot mv-dot-warn"));
		} else {
			row.appendChild(el("span", "mv-dot mv-dot-ok"));
		}
		if (badgeText) row.appendChild(el("span", "mv-badge", badgeText));
		if (isWarn) row.appendChild(el("span", "mv-badge mv-badge-warn", "nem konvergált"));
		if (isUnitMode) {
			const lhsVal = details?.inputFormatted?.decimal ?? expr;
			const lhsText = [lhsVal, fromUnit].filter((s): s is string => Boolean(s && s.length > 0)).join(" ");
			if (lhsText) row.appendChild(el("code", "mv-expr", lhsText));
		} else if (expr) {
			row.appendChild(el("code", "mv-expr", expr));
		}
		row.appendChild(el("span", "mv-eq", isWarn ? "≈" : "="));

		const hasNumericValue = details !== null && typeof details.value === "number";
		const formatted = hasNumericValue ? formatNumberPair(details.value!) : details?.formatted;

		if (formatted) {
			const valText = isUnitMode && toUnit ? `${formatted.decimal} ${toUnit}` : formatted.decimal;
			row.appendChild(el("code", "mv-val", valText));
			const sciText = hasNumericValue
				? formatScientificSuffix(details.value!, formatted)
				: `(${formatted.scientific})`;
			row.appendChild(el("span", "mv-sci", sciText));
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

		if (isWarn) {
			root.appendChild(
				el("div", "mv-warn-line", details?.warning ?? "Nem konvergált — az eredmény nem hitelesített."),
			);
		}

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
