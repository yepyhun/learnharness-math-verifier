import type { PluginFrontendContext } from "learnharness-plugin-api";
import { mountMathToolCard } from "./tool-card.ts";

export function activate(ctx: PluginFrontendContext): () => void {
	return ctx.registerToolRenderer({
		toolName: "math_calculate",
		mount: mountMathToolCard,
	});
}
