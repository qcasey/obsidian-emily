import {moment} from "obsidian";
import type {Moment} from "./daily-notes";
import {YEAR_AFTER_DAYS, relativeDayLabel} from "./relative-title";

/**
 * Links to daily notes written in the text of other notes: `[[2026-12-21]]`.
 * Shared by the editor chips, the reading-view chips and the "Written
 * elsewhere" section, so all three agree on what counts as a date link and
 * on which of them stamp a whole line.
 */

/** A plain wikilink: no alias, no heading or block reference. */
const PLAIN_LINK_RE = /\[\[([^[\]|#^\n]+)\]\]/g;
/** Quote markers, then a list marker and task box: what comes before a line's own text. */
const LINE_PREFIX_RE = /^\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?)?/;
/** A block id, and any space around it, at the end of a line. */
const LINE_SUFFIX_RE = /(?:\s+\^[\w-]+)?\s*$/;

/** The filename part of a daily note format: "YYYY/MM/YYYY-MM-DD" → "YYYY-MM-DD". */
export function dailyBasenameFormat(format: string): string {
	return format.split("/").pop() || "YYYY-MM-DD";
}

/** "YYYY-MM-DD" when a link target names a daily note by its filename, else null. */
export function linkDateKey(linkpath: string, basenameFormat: string): string | null {
	const base = (linkpath.split("/").pop() ?? "").replace(/\.md$/i, "").trim();
	if (!base) return null;
	const parsed = moment(base, basenameFormat, true);
	return parsed.isValid() ? parsed.format("YYYY-MM-DD") : null;
}

/**
 * Does a note's name start with a daily note's date? True for the daily notes
 * themselves and for the notes kept beside them ("2026-09-01-todoist").
 */
export function startsWithDailyDate(basename: string, basenameFormat: string): boolean {
	// Holds for fixed-width formats, which is what daily note names are
	const length = moment().format(basenameFormat).length;
	return moment(basename.slice(0, length), basenameFormat, true).isValid();
}

/** Short text for a chip: "Dec 21", with the year once the date is far enough away to be unclear. */
export function dateStampLabel(date: Moment, today: Moment): string {
	const far = Math.abs(date.diff(today, "days")) > YEAR_AFTER_DAYS;
	return date.format(far ? "MMM D, YYYY" : "MMM D");
}

/** Longer text for a chip's tooltip: "Monday, December 21, 2026", and "· Last Monday" within a week. */
export function dateStampTooltip(date: Moment, today: Moment): string {
	const full = date.format("dddd, MMMM D, YYYY");
	return Math.abs(date.diff(today, "days")) <= 6 ? `${full} · ${relativeDayLabel(date, today)}` : full;
}

/** Offset of a line's own text: past its quote markers, list marker and task box. */
export function lineTextStart(text: string): number {
	return LINE_PREFIX_RE.exec(text)?.[0].length ?? 0;
}

/**
 * - `inline`: a date mentioned in the middle of a sentence.
 * - `stamp`: a date at the start or end of a line's text, dating the whole line.
 * - `duplicate`: a stamp repeating a date the line is already stamped with.
 */
export type DateLinkRole = "inline" | "stamp" | "duplicate";

export interface LineDateLink {
	/** The link itself, brackets included, as offsets into the line. */
	from: number;
	to: number;
	/** The link plus, for a stamp, the space between it and the line's text. */
	hideFrom: number;
	hideTo: number;
	/** The link's target as written. */
	target: string;
	dateKey: string;
	role: DateLinkRole;
}

/**
 * The daily note links on one line of markdown. With `stamps` off every link
 * is `inline`.
 */
export function findDateLinks(text: string, basenameFormat: string, stamps = true): LineDateLink[] {
	if (!text.includes("[[")) return [];
	const links: LineDateLink[] = [];
	PLAIN_LINK_RE.lastIndex = 0;
	let match: RegExpExecArray | null;
	while ((match = PLAIN_LINK_RE.exec(text))) {
		// `![[2026-12-21]]` embeds the day rather than naming it
		if (match.index > 0 && text[match.index - 1] === "!") continue;
		const target = match[1]!;
		const dateKey = linkDateKey(target, basenameFormat);
		if (!dateKey) continue;
		const from = match.index;
		const to = from + match[0].length;
		links.push({from, to, hideFrom: from, hideTo: to, target, dateKey, role: "inline"});
	}
	if (!stamps || !links.length) return links;

	const start = lineTextStart(text);
	const end = text.length - (LINE_SUFFIX_RE.exec(text)?.[0].length ?? 0);

	// Links stacked against the start of the text, then against its end
	const leading: LineDateLink[] = [];
	let cursor = start;
	for (const link of links) {
		if (text.slice(cursor, link.from).trim() !== "") break;
		leading.push(link);
		cursor = link.to;
	}
	const textStart = cursor;

	const trailing: LineDateLink[] = [];
	cursor = end;
	for (let i = links.length - 1; i >= leading.length; i--) {
		const link = links[i]!;
		if (text.slice(link.to, cursor).trim() !== "") break;
		trailing.unshift(link);
		cursor = link.from;
	}
	const textEnd = cursor;

	// A line holding nothing but dates has no text for them to stamp
	if (text.slice(textStart, textEnd).trim() === "") return links;

	const seen = new Set<string>();
	for (const link of [...leading, ...trailing]) {
		link.role = seen.has(link.dateKey) ? "duplicate" : "stamp";
		seen.add(link.dateKey);
	}
	for (const link of leading) {
		link.hideTo = link.to + (/^\s*/.exec(text.slice(link.to))?.[0].length ?? 0);
	}
	for (const link of trailing) {
		link.hideFrom = link.from - (/\s*$/.exec(text.slice(0, link.from))?.[0].length ?? 0);
	}
	return links;
}

/** `text` without the stamps for `dateKey`: how a line reads on that day's own page. */
export function stripStamps(text: string, basenameFormat: string, dateKey: string): string {
	const links = findDateLinks(text, basenameFormat).filter(l => l.role !== "inline" && l.dateKey === dateKey);
	let out = text;
	for (let i = links.length - 1; i >= 0; i--) {
		const link = links[i]!;
		out = out.slice(0, link.hideFrom) + out.slice(link.hideTo);
	}
	return out;
}
