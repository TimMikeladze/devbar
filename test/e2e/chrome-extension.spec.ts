import {
	expect,
	test,
	chromium,
	type BrowserContext,
	type CDPSession,
	type Page,
} from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createLocalServer } from "../../src/server/local";
import { shellHtml } from "../../src/workspace/server/shell-page";

const extension = resolve("extension");
const origin = "https://extension.devbar.test";
const bar = (page: Page) => page.locator('[data-devbar="toolbar"]');

let context: BrowserContext;
let cdp: CDPSession;
let extensionId: string;

test.beforeAll(async () => {
	context = await chromium.launchPersistentContext("", {
		channel: "chromium",
		args: [
			"--enable-unsafe-extension-debugging",
			`--disable-extensions-except=${extension}`,
			`--load-extension=${extension}`,
		],
	});
	const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
	await expect
		.poll(() =>
			worker.evaluate(() => Reflect.get(globalThis, "chrome").action.onClicked.hasListeners()),
		)
		.toBe(true);
	extensionId = new URL(worker.url()).hostname;
	cdp = await context.browser()!.newBrowserCDPSession();
});

test.afterAll(async () => {
	await context?.close();
});

async function clickDevbar(page: Page) {
	await page.bringToFront();
	const { targetInfos } = await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] });
	const target = targetInfos.find((entry: { url: string }) => entry.url === page.url());
	expect(target).toBeDefined();
	await cdp.send("Extensions.triggerAction", { id: extensionId, targetId: target.targetId });
}

test("injects and removes a styled toolbar on a page that forbids inline styles and scripts", async () => {
	const page = await context.newPage();
	try {
		await page.route(`${origin}/**`, (route) =>
			route.request().url().endsWith("/plain")
				? route.fulfill({
						contentType: "text/html",
						headers: { "content-security-policy": "style-src 'none'; script-src 'none'" },
						body: "<h1>Extension fixture</h1><button>Save recipe</button>",
					})
				: route.fulfill({ status: 404 }),
		);
		await page.goto(`${origin}/plain`);
		await clickDevbar(page);
		await expect(bar(page)).toHaveCSS("position", "fixed");
		await page.keyboard.press("Alt+s");
		await page
			.getByRole("button", { name: "Save recipe", exact: true })
			.click({ modifiers: ["Shift"] });
		await page.keyboard.press("Escape");
		await page.keyboard.press("Alt+a");
		await page.getByRole("button", { name: "Preview", exact: true }).click();
		await expect(page.locator(".devbar-preview-content")).toContainText("Save recipe");
		await clickDevbar(page);
		await expect(bar(page)).toHaveCount(0);
	} finally {
		await page.close();
	}
});

test("opens a hosted Workspace and attaches to its app frame", async () => {
	const page = await context.newPage();
	const mount = "/team/devbar";
	const app = `${origin}/recipes`;
	try {
		await page.route(`${origin}/**`, async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/recipes") {
				return route.fulfill({
					contentType: "text/html",
					body: `<link rel="devbar-workspace" href="${mount}"><h1>Recipes</h1>`,
				});
			}
			if (path === `${mount}/info`) {
				return route.fulfill({
					json: { backend: "github", capabilities: { vibe: true }, repo: "example/test" },
				});
			}
			if (path === `${mount}/shell`) {
				return route.fulfill({
					contentType: "text/html",
					body: shellHtml({ app, endpoint: mount }, `${mount}/bundle.js`),
				});
			}
			if (path === `${mount}/bundle.js`) {
				return route.fulfill({
					contentType: "application/javascript",
					body: await readFile(resolve("dist/cdn/cdn.global.js"), "utf8"),
				});
			}
			if (path === `${mount}/entries`) return route.fulfill({ json: { entries: [] } });
			return route.fulfill({ status: 404 });
		});
		await page.goto(app);
		await clickDevbar(page);
		await bar(page).getByRole("button", { name: "Workspace", exact: true }).click();
		await expect(page).toHaveURL(/\/team\/devbar\/shell/);
		const frame = page.frameLocator('iframe[title="App"]');
		await expect(frame.getByRole("heading", { name: "Recipes" })).toBeVisible();
		await clickDevbar(page);
		await expect(page.getByRole("button", { name: "Back", exact: true })).toBeEnabled();
		const reloaded = page.waitForEvent("framenavigated", (target) => target.url() === app);
		await page.getByRole("button", { name: "Reload", exact: true }).click();
		await reloaded;
		await frame.getByRole("button", { name: "Exit workspace", exact: true }).click();
		await expect(page).toHaveURL(app);
	} finally {
		await page.close();
	}
});

test("offers a site grant for a cross-origin Workspace app before injecting", async () => {
	const page = await context.newPage();
	const app = "https://preview.devbar.test/recipes";
	try {
		await page.route(app, (route) =>
			route.fulfill({ contentType: "text/html", body: "<h1>Preview app</h1>" }),
		);
		await page.route(`${origin}/shell`, (route) =>
			route.fulfill({
				contentType: "text/html",
				body: `<div id="devbar-shell"><iframe title="App" class="devbar-shell-frame" name="devbar-workspace-app" src="${app}"></iframe></div>`,
			}),
		);
		await page.goto(`${origin}/shell`);
		const frame = page.frameLocator('iframe[title="App"]');
		await expect(frame.getByRole("heading", { name: "Preview app" })).toBeVisible();
		await clickDevbar(page);
		const worker = context.serviceWorkers()[0];
		await expect
			.poll(() =>
				worker.evaluate(async (url) => {
					const chrome = Reflect.get(globalThis, "chrome");
					const [tab] = await chrome.tabs.query({ url });
					return chrome.action.getBadgeText({ tabId: tab.id });
				}, page.url()),
			)
			.toBe("APP");
		await expect(frame.locator('[data-devbar="toolbar"]')).toHaveCount(0);
	} finally {
		await page.close();
	}
});

test("discovers a local project and submits a report from an uninstrumented app", async () => {
	const dir = await mkdtemp(join(tmpdir(), "devbar-extension-agent-"));
	const page = await context.newPage();
	const appServer = createServer((request, response) => {
		if (request.url === "/recipes") {
			response.writeHead(200, { "content-type": "text/html" }).end("<h1>Recipes</h1>");
		} else response.writeHead(404).end();
	});
	await new Promise<void>((ready) => appServer.listen(0, "127.0.0.1", ready));
	const address = appServer.address();
	if (!address || typeof address === "string") throw new Error("The app has no listening port");
	const app = `http://127.0.0.1:${address.port}/recipes`;
	const local = await createLocalServer({
		port: 0,
		dir: join(dir, "reports"),
		resultsDir: join(dir, "results"),
		tasksDir: join(dir, "tasks"),
		projectsFile: join(dir, "projects.json"),
	});
	const { port } = await local.start();
	try {
		await local.registry.register({
			slug: "recipes",
			dir,
			origins: [new URL(app).origin],
			model: "",
			effort: "medium",
			permission: "plan",
			concurrency: 1,
			autoDispatch: false,
		});
		await page.addInitScript((server) => {
			sessionStorage.setItem("devbar:local-server", server);
		}, `http://127.0.0.1:${port}`);
		await page.goto(app);
		await clickDevbar(page);
		await expect(bar(page).getByRole("button", { name: "Workspace", exact: true })).toBeVisible();
		await page.keyboard.press("Alt+s");
		await page
			.getByRole("heading", { name: "Recipes", exact: true })
			.click({ modifiers: ["Shift"] });
		await expect(page.locator(".devbar-minibar")).toContainText("1 item");
		await page.keyboard.press("Escape");
		const report = page.waitForResponse(
			(response) =>
				response.url() === `http://127.0.0.1:${port}/api/reports` &&
				response.request().method() === "POST",
		);
		await bar(page)
			.getByRole("button", { name: /Submit report/ })
			.click();
		const response = await report;
		expect(response.ok()).toBe(true);
		expect(response.request().postDataJSON()).toMatchObject({ project: "recipes", url: app });
	} finally {
		await page.close();
		appServer.close();
		await local.stop();
		await rm(dir, { recursive: true, force: true });
	}
});
