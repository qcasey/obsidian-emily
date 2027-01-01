import type {Editor} from "obsidian";
import type {EmilySettings} from "./types";

/**
 * Type the text that opens another plugin's date picker (`@` for Relative
 * Dates) at the cursor, set off from the word before it. What the timestamp
 * commands do in a note that isn't a daily note.
 */
export function insertDateTrigger(editor: Editor, trigger: string): void {
	const cursor = editor.getCursor();
	const before = editor.getLine(cursor.line).slice(0, cursor.ch);
	const text = /\S$/.test(before) ? ` ${trigger}` : trigger;
	editor.replaceRange(text, cursor);
	editor.setCursor({line: cursor.line, ch: cursor.ch + text.length});
}

/**
 * Start a log entry at the cursor: `HH:MM [[`, which opens the link
 * suggester. A line holding only a bare timestamp is replaced; otherwise the
 * entry goes on a fresh line, with a blank line above it if the setting asks.
 */
export function insertTimestampLink(editor: Editor, settings: EmilySettings): void {
	const cursor = editor.getCursor();
	const currentLine = editor.getLine(cursor.line);
	const prevLine = cursor.line > 0 ? editor.getLine(cursor.line - 1) : "";

	const now = new Date();
	const hh = String(now.getHours()).padStart(2, "0");
	const mm = String(now.getMinutes()).padStart(2, "0");
	const stamp = `${hh}:${mm} [[`;

	// If current line is just a bare timestamp (e.g. "08:36 "), replace it
	if (/^\d{2}:\d{2}\s*$/.test(currentLine)) {
		const from = {line: cursor.line, ch: 0};
		const to = {line: cursor.line, ch: currentLine.length};
		editor.replaceRange(stamp, from, to);
		editor.setCursor({line: cursor.line, ch: stamp.length});
		return;
	}

	// Start on a fresh line; optionally leave a blank line above it.
	const blank = settings.insertBlankLine;
	let prefix = "";
	if (currentLine.trim() !== "") {
		prefix = blank ? "\n\n" : "\n";
	} else if (blank && prevLine.trim() !== "") {
		prefix = "\n";
	}

	const text = `${prefix}${stamp}`;

	editor.replaceRange(text, cursor);
	const insertedLines = text.split("\n");
	const lastLine = insertedLines[insertedLines.length - 1] as string;
	const newLine = cursor.line + insertedLines.length - 1;
	const newCh = (insertedLines.length === 1 ? cursor.ch : 0) + lastLine.length;
	editor.setCursor({line: newLine, ch: newCh});
}
