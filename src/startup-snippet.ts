import {App, debounce, normalizePath} from "obsidian";
import type {EmilySettings} from "./types";

/**
 * On mobile, Obsidian draws the restored notes about a second before it loads
 * community plugins, so journal lines first show without their spacing and
 * properties without their fold, then jump. CSS snippets load before plugins,
 * so this module keeps a snippet in the vault's snippets folder that
 * approximates those styles with selectors Obsidian provides on its own.
 *
 * Every rule is scoped to `body:not(.emily-ready)`: once the plugin loads and
 * adds that class, its exact styling takes over and the snippet steps aside.
 * The snippet only adds styles and never hides content, so it is harmless if
 * the plugin is disabled. The user turns it on under
 * Settings → Appearance → CSS snippets.
 */

export const READY_CLASS = "emily-ready";
export const SNIPPET_NAME = "emily-startup";

const HEADER = `/* Written by the Emily plugin, which rewrites this file when its settings
   change. It styles journal notes during the moment before the plugin loads
   so they don't jump once it does. Notes opt in with \`cssclasses: journal\`. */
`;

export function buildStartupCss(settings: EmilySettings): string {
	const rules: string[] = [];
	const gap = Math.max(0, settings.timestampLineGap || 0);

	if (gap > 0) {
		// The plugin spaces lines that start with HH:MM. CSS can't read text, so
		// lines that contain a link stand in for them: journal entries look like
		// "07:13 [[Sleep]] 7".
		rules.push(`body:not(.${READY_CLASS}) .journal .cm-line:not(.HyperMD-header):has(.cm-hmd-internal-link) {
	padding-top: ${gap}em;
	padding-bottom: ${gap}em;
}`);
	}

	if (settings.foldPropertiesByDefault) {
		// The plugin opens notes with properties folded. Hide the property list so
		// the block looks folded until it does.
		rules.push(`body:not(.${READY_CLASS}) .markdown-source-view .metadata-container .metadata-content {
	display: none;
}`);
	}

	if (rules.length === 0) rules.push("/* Nothing to approximate with the current settings. */");
	return `${HEADER}\n${rules.join("\n\n")}\n`;
}

function snippetPath(app: App): string {
	return normalizePath(`${app.vault.configDir}/snippets/${SNIPPET_NAME}.css`);
}

/** Write the snippet if its contents differ from what's on disk. */
export async function writeStartupSnippet(app: App, settings: EmilySettings): Promise<void> {
	const {adapter} = app.vault;
	const path = snippetPath(app);
	const css = buildStartupCss(settings);
	try {
		if (await adapter.exists(path)) {
			if ((await adapter.read(path)) === css) return;
		} else {
			const dir = path.slice(0, path.lastIndexOf("/"));
			if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
		}
		await adapter.write(path, css);
	} catch (e) {
		console.error("Emily: couldn't write the startup snippet", e);
	}
}

/** Debounced writer for settings changes, e.g. while a slider is dragged. */
export function startupSnippetWriter(app: App, settings: () => EmilySettings): () => void {
	return debounce(() => void writeStartupSnippet(app, settings()), 1000, true);
}
