import type { PluginBackendContext } from "learnharness-plugin-api";
import { createMathCalculateTool, MATH_AGENT_KINDS, MATH_INSTRUCTIONS } from "./tool.ts";

export function activate(ctx: PluginBackendContext): () => void {
	const unregInstructions = ctx.registerInstructions({
		agents: [...MATH_AGENT_KINDS],
		text: MATH_INSTRUCTIONS,
	});
	let unregTools: () => void;
	try {
		unregTools = ctx.registerTools({
			agents: [...MATH_AGENT_KINDS],
			create: () => [createMathCalculateTool()],
		});
	} catch (error) {
		unregInstructions();
		throw error;
	}

	return () => {
		unregTools();
		unregInstructions();
	};
}
