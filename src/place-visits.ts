import {TFile, moment} from "obsidian";
import type {App} from "obsidian";
import type {EmilySettings} from "./types";
import {getDailyNotesConfig} from "./daily-notes";
import {findSection, parseHeadingParam, textLines} from "./section";

/** One `HH:MM [[Place]]` line under the places heading of a daily note. */
export interface PlaceVisit {
	/** Tracking day (YYYY-MM-DD): before the day start hour counts toward the previous day */
	date: string;
	/** HH:MM as written */
	time: string;
	/** Real clock time, ms */
	timestamp: number;
	/** Link target, without alias or heading */
	place: string;
	/** Whatever followed the link */
	note: string;
	sourceFile: string;
}

const VISIT_RE = /^\s*(?:[-*+]\s+)?(\d{1,2}):(\d{2})\s+\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]\s*(.*)$/;

/** Visits logged in one daily note (`noteDate` is the note's own YYYY-MM-DD). */
export function parseVisits(
	content: string,
	noteDate: string,
	sourceFile: string,
	headingText: string,
	dayStartHour = 0,
): PlaceVisit[] {
	const src = textLines(content);
	const section = findSection(src, headingText);
	if (!section) return [];
	const [year, month, day] = noteDate.split("-").map(Number) as [number, number, number];
	const visits: PlaceVisit[] = [];
	for (let i = section.start + 1; i <= section.end; i++) {
		const m = VISIT_RE.exec(src.getLine(i));
		if (!m) continue;
		const hours = Number(m[1]);
		const minutes = Number(m[2]);
		if (hours > 23 || minutes > 59) continue;
		const at = new Date(year, month - 1, day, hours, minutes);
		const date = hours < dayStartHour
			? moment(at).subtract(1, "day").format("YYYY-MM-DD")
			: noteDate;
		visits.push({
			date,
			time: `${String(hours).padStart(2, "0")}:${m[2]}`,
			timestamp: at.getTime(),
			place: m[3]!.trim(),
			note: m[4]!.trim(),
			sourceFile,
		});
	}
	return visits;
}

/**
 * Every visit in the vault's daily notes, oldest first. Notes whose cached
 * headings don't include the places heading are skipped without being read.
 */
export async function loadAllVisits(app: App, settings: EmilySettings): Promise<PlaceVisit[]> {
	const headingText = parseHeadingParam(settings.placesHeading)?.text;
	if (!headingText) return [];
	const want = headingText.toLowerCase();
	const {folder, format} = getDailyNotesConfig(app, settings);
	const prefix = folder ? `${folder}/` : "";
	const visits: PlaceVisit[] = [];
	for (const file of app.vault.getMarkdownFiles()) {
		if (prefix && !file.path.startsWith(prefix)) continue;
		const parsed = moment(file.path.slice(prefix.length, -3), format, true);
		if (!parsed.isValid()) continue;
		const headings = app.metadataCache.getFileCache(file)?.headings;
		if (!headings?.some(h => h.heading.toLowerCase() === want)) continue;
		const content = await app.vault.cachedRead(file);
		visits.push(...parseVisits(content, parsed.format("YYYY-MM-DD"), file.path, headingText, settings.dayStartHour));
	}
	return visits.sort((a, b) => a.timestamp - b.timestamp);
}

/** The place note a visit links to, if it exists. */
export function placeFile(app: App, visit: Pick<PlaceVisit, "place" | "sourceFile">): TFile | null {
	return app.metadataCache.getFirstLinkpathDest(visit.place, visit.sourceFile);
}
