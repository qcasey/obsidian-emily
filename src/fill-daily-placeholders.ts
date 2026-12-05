import {TFile, moment} from "obsidian";
import type EmilyPlugin from "./main";
import {applyTemplate, dailyNotePathToDateKey, getDailyNotesConfig} from "./daily-notes";

/** How long after a daily note appears its creator may still be writing the template into it. */
const WATCH_MS = 5000;

const PLACEHOLDER = /{{\s*(?:title|date|time|yesterday|tomorrow)\b[^}]*}}/i;

/**
 * Fill template placeholders left in a new daily note by whatever created it.
 * Obsidian's core Daily notes plugin (and others) only understand some of the
 * syntax: `{{date+1d:YYYY-MM-DD}}` comes through verbatim and links nowhere.
 * Only notes created in this session are touched, for a few seconds, so text
 * written later (or in older notes) is never rewritten.
 */
export function registerDailyPlaceholderFill(plugin: EmilyPlugin): void {
	const {app} = plugin;
	const watching = new Map<string, number>();

	const fill = async (file: TFile) => {
		const dateKey = dailyNotePathToDateKey(app, plugin.settings, file.path);
		if (!dateKey) return;
		const content = await app.vault.cachedRead(file);
		if (!PLACEHOLDER.test(content)) return;
		const {format} = getDailyNotesConfig(app, plugin.settings);
		const date = moment(dateKey, "YYYY-MM-DD");
		await app.vault.process(file, text => applyTemplate(text, date, format));
	};

	const stopWatching = (path: string) => {
		const timer = watching.get(path);
		if (timer !== undefined) window.clearTimeout(timer);
		watching.delete(path);
	};

	plugin.app.workspace.onLayoutReady(() => {
		// Registered after startup, so the vault's initial load of existing files isn't seen as creation
		plugin.registerEvent(app.vault.on("create", file => {
			if (!(file instanceof TFile) || !dailyNotePathToDateKey(app, plugin.settings, file.path)) return;
			stopWatching(file.path);
			watching.set(file.path, window.setTimeout(() => watching.delete(file.path), WATCH_MS));
			void fill(file);
		}));
		// Some creators make an empty file and write the template into it a moment later
		plugin.registerEvent(app.vault.on("modify", file => {
			if (file instanceof TFile && watching.has(file.path)) void fill(file);
		}));
		plugin.registerEvent(app.vault.on("rename", (_file, oldPath) => stopWatching(oldPath)));
	});

	plugin.register(() => {
		for (const timer of watching.values()) window.clearTimeout(timer);
		watching.clear();
	});
}
