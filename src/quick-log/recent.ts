import {App, moment} from "obsidian";
import type {EmilySettings} from "../types";
import {getDailyNoteFile} from "../daily-notes";
import {parseLogEntries} from "../parser";

/** How far back the quick log looks to rank topics and recall last values. */
const LOOKBACK_DAYS = 60;

export interface RecentTopic {
	name: string;
	/** Entries in the lookback window. */
	count: number;
	/** Most recent logged value. */
	lastValue: number;
	/** `tracking_unit` from the topic's note, if any. */
	unit: string;
}

/**
 * Topics logged in the last couple of months, most used first. Reads only the
 * daily notes in that window, from Obsidian's cache.
 */
export async function recentTopics(app: App, settings: EmilySettings): Promise<RecentTopic[]> {
	const byName = new Map<string, RecentTopic>();
	const today = moment().startOf("day");
	// Oldest first, so later entries overwrite lastValue
	for (let i = LOOKBACK_DAYS; i >= 0; i--) {
		const date = today.clone().subtract(i, "days");
		const file = getDailyNoteFile(app, settings, date);
		if (!file) continue;
		const content = await app.vault.cachedRead(file);
		const entries = parseLogEntries(content, date.format("YYYY-MM-DD"), file.path, settings.logSectionHeading, settings.dayStartHour);
		for (const entry of entries) {
			const topic = byName.get(entry.topic);
			if (topic) {
				topic.count++;
				topic.lastValue = entry.value;
			} else {
				byName.set(entry.topic, {name: entry.topic, count: 1, lastValue: entry.value, unit: topicUnit(app, entry.topic)});
			}
		}
	}
	return [...byName.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function topicUnit(app: App, topic: string): string {
	const file = app.metadataCache.getFirstLinkpathDest(topic, "");
	const unit: unknown = file ? app.metadataCache.getFileCache(file)?.frontmatter?.["tracking_unit"] : undefined;
	return typeof unit === "string" ? unit : "";
}
