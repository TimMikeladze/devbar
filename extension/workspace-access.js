const status = document.querySelector("#status");
const allow = document.querySelector("#allow");

async function prepare() {
	const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
	const tabId = tab?.id;
	const access = await chrome.runtime.sendMessage({ type: "workspace-access", tabId });
	if (!access) {
		status.textContent = "Open the app inside Devbar Workspace first.";
		return;
	}
	const attach = async () => {
		const mounted = await chrome.runtime.sendMessage({ type: "workspace-attach", tabId });
		if (mounted) window.close();
		else status.textContent = "Devbar could not attach to the Workspace app.";
	};
	if (await chrome.permissions.contains({ origins: [access.pattern] })) {
		await attach();
		return;
	}
	status.textContent = `Devbar needs site access to annotate the Workspace app at ${access.hostname}.`;
	allow.hidden = false;
	allow.onclick = async () => {
		try {
			if (!(await chrome.permissions.request({ origins: [access.pattern] }))) return;
			await attach();
		} catch {
			status.textContent = "Chrome could not grant access to the Workspace app.";
		}
	};
}

prepare().catch(() => {
	status.textContent = "Devbar could not find the Workspace app.";
});
