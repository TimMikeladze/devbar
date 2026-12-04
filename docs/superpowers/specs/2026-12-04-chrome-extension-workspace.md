# Chrome extension support for Workspace

Click Devbar in Chrome to use the same capture tools, report exports, local agent and Workspace that the embedded toolbar uses. Keep the extension's toolbar on demand. Use the existing Workspace shell and its server for repo files, authentication and agent requests.

1. Package the shared toolbar with CSS the extension can inject on pages with a restrictive content security policy. Detect a toolbar already on the page and reuse it. Read toggle state from the document so Chrome can restart the service worker between clicks.
2. Find a hosted Workspace at `/api/devbar` or at a same-origin mount advertised by `<link rel="devbar-workspace">`. Recognize a protected Workspace and let the existing shell handle sign-in. Keep local agent discovery as the fallback.
3. When Devbar is clicked in a Workspace shell, attach it to the shell's app frame and reattach on frame reload. Use `activeTab` for same-origin frames. For a cross-origin frame, request access to its site from the browser action. Injection is limited to that tab and frame. Sites still control whether their pages can be framed.
4. Exercise the unpacked extension in Chromium against a bare app, an app with a strict style policy and a Workspace. Keep the build, store archive and usage instructions in sync.
