const BUNDLE = "devbar.js";
const STYLES = "devbar.css";
const ACCESS_PAGE = "workspace-access.html";

const toggling = new Set();

function httpUrl(value) {
	try {
		const url = new URL(value);
		if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url;
	} catch {}
}

async function inspectTab(tabId) {
	const [inspection] = await chrome.scripting.executeScript({
		target: { tabId },
		func: () => {
			const shell = document.querySelector("#devbar-shell");
			return {
				url: location.href,
				shell: !!shell,
				app: shell?.querySelector("iframe.devbar-shell-frame")?.src,
			};
		},
	});
	if (inspection?.result) return { ...inspection.result, documentId: inspection.documentId };
}

async function findAppFrame(tabId, app) {
	// Chrome skips frames the extension cannot access. Inspect the permitted
	// frames and target only the direct app frame's current document.
	const frames = await chrome.scripting.executeScript({
		target: { tabId, allFrames: true },
		func: (origin, href) => {
			if (window === window.top || window.parent !== window.top || location.origin !== origin)
				return;
			if (window.name === "devbar-workspace-app") return "app";
			if (location.href === href) return "url";
		},
		args: [app.origin, app.href],
	});
	const named = frames.filter((frame) => frame.result === "app");
	const candidates = named.length ? named : frames.filter((frame) => frame.result === "url");
	if (candidates.length === 1) return candidates[0].documentId;
}

async function toggleToolbar(tabId, documentId, workspace, shellOrigin, refresh) {
	const target = { tabId, documentIds: [documentId] };
	const [state] = await chrome.scripting.executeScript({
		target,
		world: "MAIN",
		func: (keepMounted) => {
			const toolbar = window[Symbol.for("devbar:extension")];
			if (toolbar?.mounted()) {
				if (keepMounted) return "on";
				toolbar.destroy();
				return "off";
			}
			return document.querySelector('[data-devbar="toolbar"], [data-devbar="root"]')
				? "page"
				: "empty";
		},
		args: [refresh === true],
	});

	if (state?.result === "off") {
		await chrome.scripting.removeCSS({ target, files: [STYLES] });
		return "";
	}
	if (state?.result === "on") return "ON";
	if (state?.result === "page") return "PAGE";
	if (state?.result !== "empty") throw new Error("The app document is no longer available");

	await chrome.scripting.insertCSS({ target, files: [STYLES] });
	try {
		await chrome.scripting.executeScript({ target, world: "MAIN", files: [BUNDLE] });
		const [mounted] = await chrome.scripting.executeScript({
			target,
			world: "MAIN",
			func: (endpoint, parent) => window[Symbol.for("devbar:extension")].mount(endpoint, parent),
			args: [workspace ?? null, shellOrigin ?? null],
		});
		if (mounted?.result) return "ON";
		await chrome.scripting.removeCSS({ target, files: [STYLES] });
		return "PAGE";
	} catch (error) {
		await chrome.scripting.removeCSS({ target, files: [STYLES] }).catch(() => {});
		throw error;
	}
}

async function watchWorkspace(tabId, documentId, enabled) {
	await chrome.scripting.executeScript({
		target: { tabId, documentIds: [documentId] },
		func: (watch) => {
			const key = Symbol.for("devbar:watch-workspace");
			if (globalThis[key]) document.removeEventListener("load", globalThis[key], true);
			if (!watch) {
				delete globalThis[key];
				return;
			}
			globalThis[key] = (event) => {
				if (event.target === document.querySelector("#devbar-shell iframe.devbar-shell-frame")) {
					void chrome.runtime.sendMessage({ type: "workspace-frame-loaded" }).catch(() => {});
				}
			};
			document.addEventListener("load", globalThis[key], true);
		},
		args: [enabled],
	});
}

async function setBadge(tabId, text) {
	await chrome.action.setBadgeText({ text, tabId });
	if (text)
		await chrome.action.setBadgeBackgroundColor({
			color: text === "ERR" ? "#ef4444" : "#6366f1",
			tabId,
		});
}

function appAccess(inspection) {
	const shell = httpUrl(inspection?.url);
	const app = httpUrl(inspection?.app);
	if (!inspection?.shell || !shell || !app || shell.origin === app.origin) return;
	return { hostname: app.hostname, pattern: `${app.protocol}//${app.hostname}/*` };
}

async function toggleOnTab(tabId, mode = "click", shellDocumentId) {
	if (toggling.has(tabId)) return false;
	toggling.add(tabId);
	try {
		const inspection = await inspectTab(tabId);
		if (!inspection?.shell) {
			if (mode !== "click" || !inspection?.documentId) return false;
			await setBadge(tabId, await toggleToolbar(tabId, inspection.documentId));
			return true;
		}
		if (mode === "refresh" && inspection.documentId !== shellDocumentId) return false;
		const app = httpUrl(inspection.app);
		const shell = httpUrl(inspection.url);
		if (!app || !shell) {
			await setBadge(tabId, "WS");
			return false;
		}
		const documentId = await findAppFrame(tabId, app);
		if (!documentId) {
			if (mode === "refresh") return false;
			const access = appAccess(inspection);
			if (access && !(await chrome.permissions.contains({ origins: [access.pattern] }))) {
				await chrome.action.setPopup({ tabId, popup: ACCESS_PAGE });
				await setBadge(tabId, "APP");
				// openPopup is available to all extensions starting with Chrome 127.
				const tab = await chrome.tabs.get(tabId);
				if (tab.active) await chrome.action.openPopup?.({ windowId: tab.windowId }).catch(() => {});
				return false;
			}
			throw new Error("The Workspace app frame is unavailable");
		}
		await chrome.action.setPopup({ tabId, popup: "" });
		const mount = shell.pathname.replace(/\/shell\/?$/, "");
		// A same-origin Workspace can use the app's sign-in session. A local
		// cross-origin shell uses the existing local-agent discovery inside the app.
		const workspace =
			app.origin === shell.origin && mount !== shell.pathname && !mount.startsWith("//")
				? mount || shell.origin
				: undefined;
		const badge = await toggleToolbar(
			tabId,
			documentId,
			workspace,
			shell.origin,
			mode === "refresh",
		);
		if (mode !== "refresh") await watchWorkspace(tabId, inspection.documentId, badge === "ON");
		await setBadge(tabId, badge);
		return true;
	} catch (error) {
		await setBadge(tabId, "ERR").catch(() => {});
		console.error("devbar: could not toggle on this tab", error);
		return false;
	} finally {
		toggling.delete(tabId);
	}
}

chrome.action.onClicked.addListener(({ id }) => {
	if (id !== undefined) void toggleOnTab(id);
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
	if (
		message?.type === "workspace-frame-loaded" &&
		sender.tab?.id !== undefined &&
		sender.frameId === 0
	) {
		void toggleOnTab(sender.tab.id, "refresh", sender.documentId);
		return;
	}
	if (sender.url !== chrome.runtime.getURL(ACCESS_PAGE) || !Number.isInteger(message?.tabId))
		return;
	if (message.type === "workspace-access") {
		void inspectTab(message.tabId)
			.then(appAccess)
			.then(respond, () => respond(null));
		return true;
	}
	if (message.type === "workspace-attach") {
		void toggleOnTab(message.tabId, "attach").then(respond);
		return true;
	}
});

chrome.tabs.onUpdated.addListener((tabId, { status }) => {
	if (status === "loading") {
		void setBadge(tabId, "").catch(() => {});
		void chrome.action.setPopup({ tabId, popup: "" }).catch(() => {});
	}
});
