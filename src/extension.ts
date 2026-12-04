import { findHostedWorkspace } from "@/extension/workspace";
import { init } from "@/standalone";

const key = Symbol.for("devbar:extension");
const page = window as Window & { [key]?: ExtensionToolbar };

type ExtensionToolbar = {
	mounted(): boolean;
	mount(workspace: string | null, shellOrigin: string | null): Promise<boolean>;
	destroy(): void;
};

if (!page[key]?.mounted()) {
	let toolbar: ReturnType<typeof init> | undefined;
	page[key] = {
		mounted: () => !!toolbar,
		async mount(workspace, shellOrigin) {
			const advertised = document
				.querySelector('link[rel~="devbar-workspace"]')
				?.getAttribute("href");
			const endpoint =
				workspace ?? (await findHostedWorkspace(new URL(location.href), advertised ?? null));
			if (toolbar || document.querySelector('[data-devbar="toolbar"], [data-devbar="root"]'))
				return false;
			toolbar = init({
				workspace: endpoint,
				fromExtension: { shellOrigin: shellOrigin ?? undefined },
			});
			return true;
		},
		destroy() {
			toolbar?.destroy();
			toolbar = undefined;
		},
	};
}
