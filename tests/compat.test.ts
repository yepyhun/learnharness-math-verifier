import assert from "node:assert/strict";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import type { PluginInstructions, PluginTools } from "learnharness-plugin-api";

const PROJECT_ROOT = path.resolve(import.meta.dirname, "..");

function resolveHostPluginsContract(): string {
	const envRoot = process.env.LEARNHARNESS_HOST_ROOT?.trim() || process.env.LEARNHARNESS_REPO_ROOT?.trim();
	assert.ok(envRoot, "LEARNHARNESS_HOST_ROOT nincs beállítva");
	const candidate = path.join(envRoot, "src", "core", "plugins.ts");
	assert.equal(fs.existsSync(candidate), true, `Hiányzik a host szerződés: ${candidate}`);
	return candidate;
}

describe("EARS-06: 0-dep build, host parsePluginManifest, statikus biztonsági & adatvédelmi szkenner, dist füstteszt", () => {
	it("valódi host parsePluginManifest(v0.7.0) elfogadja manifest.json-t és dist/manifest.json-t", async () => {
		const srcManifest = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, "manifest.json"), "utf8"));
		const distManifestPath = path.join(PROJECT_ROOT, "dist", "manifest.json");
		assert.equal(fs.existsSync(distManifestPath), true, "dist/manifest.json hiányzik — futtasd: npm run build");
		const distManifest = JSON.parse(fs.readFileSync(distManifestPath, "utf8"));
		assert.deepEqual(distManifest, srcManifest);

		const contractPath = resolveHostPluginsContract();
		const hostMod = await import(pathToFileURL(contractPath).href);
		const parsePluginManifest = hostMod.parsePluginManifest as (
			value: unknown,
			folder: string,
			appVersion: string,
		) => { id: string; version: string; apiVersion: number; main?: string; backend?: string; styles?: string };

		const parsedSrc = parsePluginManifest(srcManifest, "math-verifier", "0.7.0");
		assert.equal(parsedSrc.id, "math-verifier");
		assert.equal(parsedSrc.version, "1.2.1");
		assert.equal(parsedSrc.apiVersion, 1);
		assert.equal(parsedSrc.main, "main.js");
		assert.equal(parsedSrc.backend, "backend.cjs");
		assert.equal(parsedSrc.styles, "styles.css");

		const parsedDist = parsePluginManifest(distManifest, "math-verifier", "0.7.0");
		assert.deepEqual(parsedDist, parsedSrc);
	});

	it("statikus biztonsági & adatvédelmi szkenner: 0 tiltott sink, 0 külső dep, 0 Node builtin, 0 személyes adat", () => {
		const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, "package.json"), "utf8"));
		assert.deepEqual(pkg.dependencies ?? {}, {});
		assert.equal(pkg.version, "1.2.1");

		const buildScript = fs.readFileSync(path.join(PROJECT_ROOT, "scripts", "build.mjs"), "utf8");
		assert.ok(
			/ALLOWED_NODE_BUILTINS\s*=\s*new\s+Set\s*\(\s*\)/.test(buildScript),
			"scripts/build.mjs ALLOWED_NODE_BUILTINS kötelezően üres Set() legyen",
		);

		const forbiddenRuntimePattern =
			/\b(innerHTML|outerHTML|insertAdjacentHTML)\b|\beval\s*\(|\bnew\s+Function\b|\bchild_process\b|\bnode:vm\b|\bnode:fs\b|\bnode:http\b|\bnode:https\b|\bnode:net\b|\bfetch\s*\(|\bpython3?\b|require\s*\(\s*["'](?:node:|fs|path|http|https|net|vm|child_process)["']\s*\)|from\s+["'](?:node:|@earendil-works\/|typebox)/i;

		const srcDir = path.join(PROJECT_ROOT, "src");
		const srcFiles = fs.readdirSync(srcDir).filter((f) => f.endsWith(".ts") || f.endsWith(".js"));
		assert.ok(srcFiles.length >= 6, "Hiányoznak a src/*.ts fájlok");

		for (const file of srcFiles) {
			const content = fs.readFileSync(path.join(srcDir, file), "utf8");
			assert.equal(forbiddenRuntimePattern.test(content), false, `Tiltott biztonsági minta: src/${file}`);
		}

		for (const distFile of ["backend.cjs", "main.js"]) {
			const fullPath = path.join(PROJECT_ROOT, "dist", distFile);
			assert.equal(fs.existsSync(fullPath), true, `Hiányzik a build kimenet: dist/${distFile}`);
			const content = fs.readFileSync(fullPath, "utf8");
			assert.equal(forbiddenRuntimePattern.test(content), false, `Tiltott biztonsági minta: dist/${distFile}`);
		}

		// Privacy / személyes és szakos tiltólista (kódpontokkal)
		const forbiddenPrivacy = new RegExp(
			[
				String.fromCharCode(105, 109, 114, 101, 107),
				`\\b${String.fromCharCode(116, 111, 109, 105)}\\b`,
				String.fromCharCode(67, 58, 92, 92, 85, 115, 101, 114, 115, 92, 92),
				String.fromCharCode(193, 79, 75),
				String.fromCharCode(65, 110, 97, 116, 243, 109, 105, 97),
				String.fromCharCode(201, 108, 101, 116, 116, 97, 110),
				String.fromCharCode(98, 105, 102, 105, 122),
				String.fromCharCode(115, 101, 106, 116),
				String.fromCharCode(78, 101, 112, 116, 117, 110),
			].join("|"),
			"i",
		);

		const filesToScan: string[] = [
			path.join(PROJECT_ROOT, "manifest.json"),
			path.join(PROJECT_ROOT, "package.json"),
			path.join(PROJECT_ROOT, "README.md"),
		];
		for (const dirName of ["src", "tests", "scripts", "dist"]) {
			const fullDir = path.join(PROJECT_ROOT, dirName);
			if (!fs.existsSync(fullDir)) continue;
			for (const entry of fs.readdirSync(fullDir)) {
				const fullPath = path.join(fullDir, entry);
				if (fs.statSync(fullPath).isFile()) filesToScan.push(fullPath);
			}
		}
		for (const filePath of filesToScan) {
			const content = fs.readFileSync(filePath, "utf8");
			assert.equal(
				forbiddenPrivacy.test(content),
				false,
				`Tiltott adatvédelmi minta található itt: ${path.relative(PROJECT_ROOT, filePath)}`,
			);
		}
	});

	it("built dist/backend.cjs betölthető és mind a 4 módban (beleértve convert_unit + toUnit: 'SI') hibátlanul fut", async () => {
		const distBackendPath = path.join(PROJECT_ROOT, "dist", "backend.cjs");
		assert.equal(fs.existsSync(distBackendPath), true, "dist/backend.cjs hiányzik");

		const require = createRequire(import.meta.url);
		delete require.cache[distBackendPath];
		const mod = require(distBackendPath) as { activate?: (ctx: unknown) => (() => void) | void };
		assert.equal(typeof mod.activate, "function");

		const instructions: PluginInstructions[] = [];
		const toolRegs: PluginTools[] = [];
		const dispose = mod.activate!({
			registerInstructions(item: PluginInstructions) {
				instructions.push(item);
				return () => undefined;
			},
			registerTools(item: PluginTools) {
				toolRegs.push(item);
				return () => undefined;
			},
		});

		try {
			assert.equal(instructions.length, 1);
			assert.equal(toolRegs.length, 1);
			const tool = toolRegs[0]!.create({ chatId: "smoke-chat", agent: "practice" })[0]!;
			assert.equal(tool.name, "math_calculate");

			const evalOut = await tool.execute("s1", { expression: "2^3^2" });
			assert.equal((evalOut.details as { value: number }).value, 512);

			const rootOut = await tool.execute("s2", { mode: "solve_root", expression: "x^2 - 9", lower: 0, upper: 5 });
			assert.ok(Math.abs((rootOut.details as { value: number }).value - 3) < 1e-10);

			const intOut = await tool.execute("s3", {
				mode: "integrate",
				expression: "exp(-x^2 / 2) / sqrt(2 * pi)",
				lower: -1,
				upper: 1,
				steps: 200,
			});
			assert.ok(Math.abs((intOut.details as { value: number }).value - 0.682689492137) < 1e-8);

			const unitOut = await tool.execute("s4", {
				mode: "convert_unit",
				expression: "550",
				fromUnit: "nm",
				toUnit: "m",
			});
			assert.equal((unitOut.details as { value: number }).value, 5.5e-7);

			const siOut = await tool.execute("s5", {
				mode: "convert_unit",
				expression: "120",
				fromUnit: "mmHg",
				toUnit: "SI",
			});
			const siDetails = siOut.details as { value: number; toUnit: string; siCanonical: string };
			assert.ok(Math.abs(siDetails.value - 15998.6864898) < 1e-9);
			assert.equal(siDetails.toUnit, "kg·m⁻¹·s⁻² (Pa)");
			assert.equal(siDetails.siCanonical, "kg·m⁻¹·s⁻²");
		} finally {
			if (typeof dispose === "function") dispose();
		}
	});
});
