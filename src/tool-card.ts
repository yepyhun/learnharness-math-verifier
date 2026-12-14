import type { PluginToolRenderProps } from "learnharness-plugin-api";
import type { MathMode, MathResult, UsedConstant, UsedVar } from "./ast-engine.ts";
import {
	formatCompactNumber,
	formatNumberPair,
	formatScientificSuffix,
	shouldShowScientificSuffix,
} from "./constants.ts";

interface ToolInputSummary {
	expression?: string;
	mode?: MathMode;
	fromUnit?: string;
	toUnit?: string;
}

interface OutputDisplay {
	compactDecimal: string;
	exactDecimal: string;
	sciSuffix: string;
	showSciInHeader: boolean;
	valueTruncated: boolean;
}

const BARE_NUMERIC_LITERAL_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function isBareNumericLiteral(expr: string): boolean {
	return BARE_NUMERIC_LITERAL_PATTERN.test(expr);
}

function resolveUnitLhsValue(expr: string, details: Partial<MathResult> | null): string {
	const trimmed = expr.trim();
	if (trimmed.length > 0 && !isBareNumericLiteral(trimmed)) {
		return trimmed;
	}
	if (details !== null && typeof details.inputValue === "number") {
		return formatCompactNumber(details.inputValue);
	}
	if (details?.inputFormatted?.decimal) {
		const parsed = Number(details.inputFormatted.decimal);
		return Number.isFinite(parsed) ? formatCompactNumber(parsed) : details.inputFormatted.decimal;
	}
	if (trimmed.length > 0) {
		const parsed = Number(trimmed);
		return Number.isFinite(parsed) ? formatCompactNumber(parsed) : trimmed;
	}
	return "";
}

function resolveOutputDisplay(details: Partial<MathResult> | null): OutputDisplay | null {
	if (!details) return null;
	const hasNumericValue = typeof details.value === "number";
	const formatted = hasNumericValue ? formatNumberPair(details.value!) : details.formatted;
	if (!formatted) return null;

	const fallbackNum = hasNumericValue ? details.value! : Number(formatted.decimal);
	const hasFiniteNum = hasNumericValue || Number.isFinite(fallbackNum);
	const compactDecimal = hasNumericValue
		? formatCompactNumber(details.value!)
		: Number.isFinite(fallbackNum)
			? formatCompactNumber(fallbackNum)
			: formatted.decimal;
	const exactDecimal = formatted.decimal;
	const sciSuffix = hasNumericValue
		? formatScientificSuffix(details.value!, formatted)
		: `(${formatted.scientific})`;
	const showSciInHeader = hasFiniteNum ? shouldShowScientificSuffix(fallbackNum) : true;
	const valueTruncated = compactDecimal !== exactDecimal;

	return {
		compactDecimal,
		exactDecimal,
		sciSuffix,
		showSciInHeader,
		valueTruncated,
	};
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

function buildDetailItems(
	details: Partial<MathResult>,
	display: OutputDisplay | null,
	unitLhsVal: string,
	fromUnit?: string,
	toUnit?: string,
): string[] {
	const items: string[] = [];

	if (details.mode === "convert_unit") {
		const exactInput =
			typeof details.inputValue === "number"
				? formatNumberPair(details.inputValue).decimal
				: details.inputFormatted?.decimal;
		if (exactInput && exactInput !== unitLhsVal) {
			items.push(`bemenet: ${fromUnit ? `${exactInput} ${fromUnit}` : exactInput}`);
		}
	}

	if (display) {
		const unitPart = details.mode === "convert_unit" && toUnit ? ` ${toUnit}` : "";
		if (display.valueTruncated && !display.showSciInHeader) {
			items.push(`pontos: ${display.exactDecimal}${unitPart} ${display.sciSuffix}`);
		} else if (display.valueTruncated) {
			items.push(`pontos: ${display.exactDecimal}${unitPart}`);
		} else if (!display.showSciInHeader) {
			const sciCore =
				display.sciSuffix.startsWith("(") && display.sciSuffix.endsWith(")")
					? display.sciSuffix.slice(1, -1)
					: display.sciSuffix;
			items.push(`tudományos: ${sciCore}`);
		}
	}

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
		const unitLhsVal = isUnitMode ? resolveUnitLhsValue(expr, details) : "";
		if (isUnitMode) {
			const lhsText = [unitLhsVal, fromUnit].filter((s): s is string => Boolean(s && s.length > 0)).join(" ");
			if (lhsText) row.appendChild(el("code", "mv-expr", lhsText));
		} else if (expr) {
			row.appendChild(el("code", "mv-expr", expr));
		}
		row.appendChild(el("span", "mv-eq", isWarn ? "≈" : "="));

		const display = resolveOutputDisplay(details);

		if (display) {
			const valText = isUnitMode && toUnit ? `${display.compactDecimal} ${toUnit}` : display.compactDecimal;
			row.appendChild(el("code", "mv-val", valText));
			if (display.showSciInHeader) {
				row.appendChild(el("span", "mv-sci", display.sciSuffix));
			}
		} else {
			row.appendChild(el("span", "mv-muted", "Kész"));
		}

		const detailItems = details ? buildDetailItems(details, display, unitLhsVal, fromUnit, toUnit) : [];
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
