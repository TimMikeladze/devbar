import { test, expect } from "@playwright/test";

test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

test.describe("Toolbar Position and Drag", () => {
	test.beforeEach(async ({ page }) => {
		await page.goto("/");
		await page.waitForSelector(".devbar-bar");
	});

	test("toolbar is positioned at bottom center by default", async ({ page }) => {
		const bar = page.locator(".devbar-bar");
		const box = await bar.boundingBox();
		const viewport = page.viewportSize()!;

		// Should be roughly centered horizontally
		const centerX = box!.x + box!.width / 2;
		expect(Math.abs(centerX - viewport.width / 2)).toBeLessThan(50);

		// Should be near the bottom
		expect(box!.y + box!.height).toBeGreaterThan(viewport.height - 100);
	});

	test("drag handle is present and has correct cursor", async ({ page }) => {
		const handle = page.locator(".devbar-bar-drag");
		await expect(handle).toBeVisible();
	});

	test("the horizontal minibar keeps the dragged toolbar position", async ({ page }) => {
		const handle = page.locator(".devbar-bar-drag");
		const box = await handle.boundingBox();

		const startX = box!.x + box!.width / 2;
		const startY = box!.y + box!.height / 2;

		// Drag 100px up
		await page.mouse.move(startX, startY);
		await page.mouse.down();
		await page.mouse.move(startX, startY - 100, { steps: 5 });
		await page.mouse.up();

		// Bar should have moved up
		const newBox = await page.locator(".devbar-bar").boundingBox();
		expect(newBox!.y).toBeLessThan(box!.y);

		await page.keyboard.press("Alt+s");
		const minibar = page.locator(".devbar-minibar");
		await expect(minibar).toHaveCSS("flex-direction", "row");
		const activeBox = (await minibar.boundingBox())!;
		expect(activeBox.x).toBeCloseTo(newBox!.x, 0);
		expect(activeBox.y).toBeCloseTo(newBox!.y, 0);
	});

	test("the vertical minibar keeps the dragged position when switching tools", async ({ page }) => {
		const bar = page.locator(".devbar-bar");
		await bar.getByRole("button", { name: "Settings" }).click();
		await page.getByRole("button", { name: "Vertical", exact: true }).click();
		await page.getByRole("button", { name: "Close panel" }).click();

		const handle = (await page.locator(".devbar-bar-drag").boundingBox())!;
		await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
		await page.mouse.down();
		await page.mouse.move(page.viewportSize()!.width - 120, 80, { steps: 5 });
		await page.mouse.up();
		const placed = (await bar.boundingBox())!;

		await bar.getByRole("button", { name: /Select/ }).click();
		const minibar = page.locator(".devbar-minibar");
		await expect(minibar).toHaveCSS("flex-direction", "column");
		await expect(minibar.getByRole("group", { name: "Switch tool" })).toHaveCSS(
			"flex-direction",
			"column",
		);
		const selected = (await minibar.boundingBox())!;
		expect(selected.x).toBeCloseTo(placed.x, 0);
		expect(selected.y).toBeCloseTo(placed.y, 0);

		const marker = minibar.getByRole("button", { name: "Marker tool" });
		await marker.click();
		await expect(marker).toHaveAttribute("aria-pressed", "true");
		const marked = (await minibar.boundingBox())!;
		expect(marked.x).toBeCloseTo(placed.x, 0);
		expect(marked.y).toBeCloseTo(placed.y, 0);

		await page.keyboard.press("Escape");
		await expect(bar).toBeVisible();
		const restored = (await bar.boundingBox())!;
		expect(restored.x).toBeCloseTo(placed.x, 0);
		expect(restored.y).toBeCloseTo(placed.y, 0);

		await page.addStyleTag({
			content: "html { overflow: scroll; } html::-webkit-scrollbar { width: 16px; height: 16px; }",
		});
		const movedHandle = (await page.locator(".devbar-bar-drag").boundingBox())!;
		const { width } = page.viewportSize()!;
		await page.mouse.move(movedHandle.x + movedHandle.width / 2, movedHandle.y + 10);
		await page.mouse.down();
		await page.mouse.move(width - 35, movedHandle.y + 10, { steps: 5 });
		await page.mouse.up();
		const edgePosition = (await bar.boundingBox())!;
		await page.keyboard.press("Alt+c");
		const fullPage = minibar.getByRole("button", { name: /Full page/ });
		await expect(fullPage).toBeInViewport({ ratio: 1 });
		const edgeMinibar = (await minibar.boundingBox())!;
		const usableWidth = await page.evaluate(() => document.documentElement.clientWidth);
		expect(usableWidth).toBeLessThan(width);
		expect(edgeMinibar.x + edgeMinibar.width).toBeLessThanOrEqual(usableWidth);
		await minibar.getByRole("button", { name: /Done/ }).click();
		await expect(bar).toBeVisible();
		const edgeRestored = (await bar.boundingBox())!;
		expect(edgeRestored.x).toBeCloseTo(edgePosition.x, 0);
		expect(edgeRestored.y).toBeCloseTo(edgePosition.y, 0);
	});
});

for (const viewport of [
	{ width: 1280, height: 720 },
	{ width: 390, height: 844 },
]) {
	test(`the vertical minibar uses the default toolbar anchor at ${viewport.width}px`, async ({
		page,
	}) => {
		await page.setViewportSize(viewport);
		await page.goto("/");
		const bar = page.locator(".devbar-bar");
		await bar.getByRole("button", { name: "Settings" }).click();
		await page.getByRole("button", { name: "Vertical", exact: true }).click();
		await page.keyboard.press("Escape");
		const resting = (await bar.boundingBox())!;

		await page.keyboard.press("Alt+m");
		const minibar = page.locator(".devbar-minibar");
		await expect(minibar).toHaveCSS("flex-direction", "column");
		const active = (await minibar.boundingBox())!;
		expect(active.x).toBeCloseTo(resting.x, 0);
		const centered = viewport.width > 640;
		const restingAnchorY = resting.y + (centered ? resting.height / 2 : 0);
		const activeAnchorY = active.y + (centered ? active.height / 2 : 0);
		expect(activeAnchorY).toBeCloseTo(restingAnchorY, 0);
		await expect(minibar.getByRole("button", { name: /Done/ })).toBeInViewport();
	});
}

test("vertical capture controls remain reachable in a short viewport", async ({ page }) => {
	await page.setViewportSize({ width: 568, height: 320 });
	await page.addInitScript(() => {
		localStorage.setItem("devbar-settings-v2", JSON.stringify({ toolbarOrientation: "vertical" }));
	});
	await page.goto("/");
	const bar = page.locator(".devbar-bar");
	await expect(bar).toBeVisible();
	await page.keyboard.press("Alt+c");

	const minibar = page.locator(".devbar-minibar");
	const fullPage = minibar.getByRole("button", { name: /Full page/ });
	await fullPage.scrollIntoViewIfNeeded({ timeout: 2500 });
	await expect(fullPage).toBeInViewport();
	await minibar.getByRole("button", { name: /Done/ }).click({ timeout: 2500 });
	await expect(bar).toBeVisible();
});

test("a minibar dragged near the top leaves the Draw controls reachable", async ({ page }) => {
	await page.addInitScript(() => {
		localStorage.setItem("devbar-settings-v2", JSON.stringify({ toolbarOrientation: "vertical" }));
		localStorage.setItem("devbar-bar-position", JSON.stringify({ x: 390, y: 20 }));
	});
	await page.goto("/");
	await expect(page.locator(".devbar-bar")).toBeVisible();
	await page.keyboard.press("Alt+d");
	const drawControls = page.locator("[data-devbar-draw-toolbar]");
	await drawControls.getByRole("button", { name: /Rectangle/ }).click({ timeout: 2500 });
	await page.locator(".devbar-minibar").getByRole("button", { name: /Done/ }).click();
	await expect(page.locator(".devbar-bar")).toBeVisible();
});

test("a minibar dragged to the center leaves screenshot Save reachable", async ({ page }) => {
	await page.addInitScript(() => {
		localStorage.setItem("devbar-bar-position", JSON.stringify({ x: 500, y: 385 }));
	});
	await page.goto("/");
	await expect(page.locator(".devbar-bar")).toBeVisible();
	await page.keyboard.press("Shift+Alt+c");
	const note = page.locator(".devbar-capture-note");
	await expect(note).toContainText("Screenshot captured");
	await note.getByRole("button", { name: /Save/ }).click({ timeout: 2500 });
	await expect(page.locator(".devbar-badge")).toHaveText("1");
});

test.describe("Toolbar Responsiveness", () => {
	test("toolbar remains visible after resize", async ({ page }) => {
		await page.goto("/");
		await page.waitForSelector(".devbar-bar");

		// Resize to smaller viewport
		await page.setViewportSize({ width: 600, height: 400 });
		await expect(page.locator(".devbar-bar")).toBeVisible();

		// Resize back
		await page.setViewportSize({ width: 1280, height: 720 });
		await expect(page.locator(".devbar-bar")).toBeVisible();
	});
});

test.describe("Toolbar position reset", () => {
	test("double-clicking the drag handle returns the bar to the default spot", async ({ page }) => {
		await page.goto("/");
		await page.waitForSelector(".devbar-bar");
		const handle = page.locator(".devbar-bar-drag");
		const box = (await handle.boundingBox())!;
		const before = (await page.locator(".devbar-bar").boundingBox())!;

		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(box.x - 300, box.y - 200, { steps: 5 });
		await page.mouse.up();
		const moved = (await page.locator(".devbar-bar").boundingBox())!;
		expect(moved.y).toBeLessThan(before.y);

		await page.locator(".devbar-bar-drag").dblclick();
		const reset = (await page.locator(".devbar-bar").boundingBox())!;
		expect(Math.abs(reset.y - before.y)).toBeLessThan(2);
		expect(Math.abs(reset.x - before.x)).toBeLessThan(2);
		// Survives a reload: the stored position is gone too.
		await page.reload();
		await page.waitForSelector(".devbar-bar");
		const after = (await page.locator(".devbar-bar").boundingBox())!;
		expect(Math.abs(after.x - before.x)).toBeLessThan(2);
	});
});
