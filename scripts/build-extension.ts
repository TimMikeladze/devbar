/**
 * Copies the built CDN bundle to the two places that need a physical file.
 *
 * - `extension/devbar.js` and `extension/devbar.css` — Chrome injects these
 *   packaged files. Injecting CSS separately works under the page's style CSP.
 * - `extension/devbar.cdn.js` — used by the standalone example.
 * - `app/public/cdn.global.js` — served as a static asset by the SPA, so
 *   `<script src="https://devbar.sh/cdn.global.js">` resolves to real
 *   JavaScript instead of falling through to the SPA's HTML rewrite.
 *
 * The copies are generated and gitignored. Run after `bunup`.
 */
import { copyFile, mkdir, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const ASSETS = [
	["dist/extension/extension.global.js", "extension/devbar.js"],
	["dist/index.css", "extension/devbar.css"],
	["dist/cdn/cdn.global.js", "extension/devbar.cdn.js"],
	["dist/cdn/cdn.global.js", "app/public/cdn.global.js"],
] as const;

for (const [sourcePath, targetPath] of ASSETS) {
	const source = join(ROOT, sourcePath);
	const target = join(ROOT, targetPath);
	const info = await stat(source).catch(() => null);
	if (!info) throw new Error(`build-extension: ${sourcePath} is missing. Run bunup first.`);
	await mkdir(dirname(target), { recursive: true });
	await copyFile(source, target);
	console.log(`build-extension: wrote ${targetPath} (${info.size} bytes)`);
}
