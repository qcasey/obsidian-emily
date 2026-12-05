/** Finding and appending to a heading's section, in an editor or in raw note text. */

export interface HeadingSpec {
	text: string;
	/** 1-6; used only when the heading has to be created */
	level: number;
}

/** Read access to a note's lines, so the same search works on an editor and on a string. */
export interface LineSource {
	getLine(line: number): string;
	lastLine(): number;
}

/** `"# Locations"` → `{text: "Locations", level: 1}`; `"Locations"` → level 1 too. */
export function parseHeadingParam(raw: string | undefined): HeadingSpec | null {
	if (!raw) return null;
	const m = /^\s*(#{0,6})\s*(.*?)\s*$/.exec(raw);
	const text = m?.[2] ?? "";
	if (!text) return null;
	return {text, level: Math.max(1, m?.[1]?.length ?? 0)};
}

export const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE_RE = /^\s*(```|~~~)/;

/**
 * Line range of the section under `heading`: from the heading line to the
 * last non-blank line before the next heading of the same or higher level.
 * `null` if the heading isn't in the note. Headings inside fenced code blocks
 * are ignored.
 */
export function findSection(source: LineSource, headingText: string): {start: number; end: number} | null {
	const want = headingText.toLowerCase();
	let inFence = false;
	let level = 0;
	let start = -1;
	let end = -1;
	for (let i = 0; i <= source.lastLine(); i++) {
		const text = source.getLine(i);
		if (FENCE_RE.test(text)) inFence = !inFence;
		if (inFence) {
			if (start >= 0) end = i;
			continue;
		}
		const m = HEADING_RE.exec(text);
		if (m) {
			const thisLevel = m[1]!.length;
			if (start >= 0 && thisLevel <= level) break;
			if (start < 0 && m[2]!.toLowerCase() === want) {
				level = thisLevel;
				start = end = i;
			}
			continue;
		}
		if (start >= 0 && text.trim() !== "") end = i;
	}
	return start >= 0 ? {start, end} : null;
}

/** Lines of `content` as a LineSource. */
export function textLines(content: string): LineSource & {lines: string[]} {
	const lines = content.split("\n");
	return {lines, getLine: (i) => lines[i] ?? "", lastLine: () => lines.length - 1};
}

/**
 * `content` with `text` on a new line at the end of the section under
 * `heading` (or at the end of the note when there's no heading), creating the
 * heading at the end if it's missing. Mirrors how the URI handler appends in
 * the editor, so a note reads the same whichever way the line got there.
 */
export function appendUnderHeading(content: string, heading: HeadingSpec | null, text: string, blankLine: boolean): string {
	const src = textLines(content);
	const {lines} = src;
	let line = heading ? findSection(src, heading.text)?.end ?? null : null;
	if (heading && line === null) {
		line = insertAfter(lines, lines.length - 1, blankLine, `${"#".repeat(heading.level)} ${heading.text}`);
	}
	insertAfter(lines, line ?? lines.length - 1, blankLine, text);
	return lines.join("\n");
}

/**
 * Put `text` on a new line after `line` (or onto that line, if it's blank and
 * no separating blank line is wanted). Returns the line the text landed on.
 */
function insertAfter(lines: string[], line: number, blankLine: boolean, text: string): number {
	const current = lines[line] ?? "";
	if (current.trim() !== "") {
		const add = blankLine ? ["", text] : [text];
		lines.splice(line + 1, 0, ...add);
		return line + add.length;
	}
	if (blankLine && line > 0 && (lines[line - 1] ?? "").trim() !== "") {
		lines.splice(line + 1, 0, text);
		return line + 1;
	}
	lines[line] = text;
	return line;
}
