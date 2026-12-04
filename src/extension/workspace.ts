type RequestWorkspace = (url: string, init: RequestInit) => Promise<Response>;

/** Discover a Workspace on the app's own origin, using its existing session. */
export async function findHostedWorkspace(
	page: URL,
	advertised: string | null,
	request: RequestWorkspace = fetch,
): Promise<string | undefined> {
	let mount = "/api/devbar";
	if (advertised) {
		try {
			const endpoint = new URL(advertised, page);
			const path = endpoint.pathname.replace(/\/+$/, "");
			if (
				endpoint.origin === page.origin &&
				!endpoint.username &&
				!endpoint.password &&
				path &&
				!path.startsWith("//")
			) {
				mount = path;
			}
		} catch {}
	}

	try {
		const response = await request(`${page.origin}${mount}/info`, {
			redirect: "error",
			signal: AbortSignal.timeout(1500),
		});
		if (!response.headers.get("content-type")?.includes("application/json")) return;
		const info = (await response.json()) as {
			backend?: unknown;
			capabilities?: { vibe?: unknown };
			tokenAccepted?: unknown;
			signIn?: unknown;
			sso?: unknown;
		} | null;
		if (
			response.ok &&
			typeof info?.capabilities?.vibe === "boolean" &&
			typeof info.backend === "string"
		) {
			return mount;
		}
		if (
			(response.status === 401 || response.status === 403) &&
			(typeof info?.tokenAccepted === "boolean" ||
				info?.signIn === true ||
				typeof info?.sso === "string")
		) {
			return mount;
		}
	} catch {
		// An ordinary page may have no Workspace route or block the probe with CSP.
	}
}
