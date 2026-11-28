import {App, moment} from "obsidian";
import type {EmilySettings} from "../types";
import {createDailyNote} from "../daily-notes";

/** `HH:MM [[Topic]] value reason`, the line format the charts read. */
export function formatLogLine(time: string, topic: string, value: string, reason: string): string {
	const tail = reason.trim().replace(/\s*\n\s*/g, " ");
	return `${time} [[${topic}]] ${value}${tail ? ` ${tail}` : ""}`;
}

/**
 * Append a log line to today's daily note, at the end of the log section
 * (creating the note and the section if needed). Works on the file directly,
 * so the note doesn't have to be open.
 */
export async function appendLogLine(app: App, settings: EmilySettings, line: string): Promise<void> {
	const file = await createDailyNote(app, settings, moment());
	await app.vault.process(file, content => insertInSection(content, settings.logSectionHeading, line, settings.insertBlankLine));
}

const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;

/**
 * `content` with `line` added after the last non-blank line of the section
 * under `heading` (which runs until the next heading of the same or higher
 * level). A missing section is created at the end of the note.
 */
export function insertInSection(content: string, heading: string, line: string, blankLine: boolean): string {
	const lines = content.split("\n");
	const want = heading.trim().toLowerCase();
	let inFence = false;
	let level = 0;
	let end = -1;
	for (let i = 0; i < lines.length; i++) {
		const text = lines[i] ?? "";
		if (/^\s*(```|~~~)/.test(text)) inFence = !inFence;
		const m = inFence ? null : HEADING_RE.exec(text);
		if (m) {
			const thisLevel = m[1]?.length ?? 1;
			if (end >= 0 && thisLevel <= level) break;
			if (end < 0 && (m[2] ?? "").toLowerCase() === want) {
				level = thisLevel;
				end = i;
			}
			continue;
		}
		if (end >= 0 && text.trim() !== "") end = i;
	}

	if (end < 0) {
		// No section: add it at the end of the note
		const body = content.replace(/\s+$/, "");
		const head = `# ${heading.trim()}`;
		return `${body ? `${body}\n\n` : ""}${head}\n${blankLine ? "\n" : ""}${line}\n`;
	}

	const isHeadingLine = HEADING_RE.test(lines[end] ?? "");
	const gap = blankLine && !isHeadingLine ? [""] : [];
	lines.splice(end + 1, 0, ...gap, line);
	return lines.join("\n");
}
