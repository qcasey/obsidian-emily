import {Notice, TFile, debounce, moment, normalizePath} from "obsidian";
import type EmilyPlugin from "./main";
import {createDailyNote} from "./daily-notes";
import {parseLatLng} from "./places";
import type {LatLng} from "./places";
import {resolvePlace} from "./place-log";
import {parseVisits} from "./place-visits";
import {appendUnderHeading, findSection, parseHeadingParam, textLines} from "./section";
import type {HeadingSpec} from "./section";

/**
 * Places logged to a plain text file while Obsidian wasn't running, e.g. by an
 * iOS Shortcut appending a line on CarPlay disconnect, are filed into the
 * daily notes the next time Emily sees the file. One place per line:
 *
 *     2026-12-05 14:02 | 34.0522, -118.2437 | Ralph's | optional note
 *
 * The time may also be ISO 8601 (`2026-12-05T14:02:33-08:00`), fields may be
 * separated by tabs instead of `|`, and the name and note are optional. Each
 * line is logged under the places heading of its own day's note, in time order,
 * and then removed from the file. Lines that don't parse are left alone.
 */

interface LogLine {
	raw: string;
	at: ReturnType<typeof moment>;
	point: LatLng;
	name: string;
	note: string;
}

const TIME_FORMATS = ["YYYY-MM-DD HH:mm", "YYYY-MM-DD HH:mm:ss", "YYYY-MM-DD h:mm A", "YYYY-MM-DD h:mm a", moment.ISO_8601];

export function parseLogLine(raw: string): LogLine | null {
	const fields = raw.replace(/^\s*[-*+]\s+/, "").split(/\s*[|\t]\s*/).map(f => f.trim());
	if (fields.length < 2) return null;
	const at = moment(fields[0], TIME_FORMATS, true);
	const point = parseLatLng(fields[1]);
	if (!at.isValid() || !point) return null;
	return {raw, at, point, name: fields[2] ?? "", note: fields.slice(3).join(" | ")};
}

/** Watch the log file and import from it at startup, when it changes, and on demand. */
export class PlaceLogImporter {
	private running = false;
	private again = false;
	readonly schedule = debounce(() => void this.run(), 1500, true);

	constructor(private plugin: EmilyPlugin) {}

	register(): void {
		const {app} = this.plugin;
		app.workspace.onLayoutReady(() => this.schedule());
		this.plugin.registerEvent(app.vault.on("modify", (file) => {
			if (file.path === this.path()) this.schedule();
		}));
		this.plugin.registerEvent(app.vault.on("create", (file) => {
			if (file.path === this.path()) this.schedule();
		}));
	}

	private path(): string {
		const raw = this.plugin.settings.placesLogPath.trim();
		return raw ? normalizePath(raw) : "";
	}

	/** Import whatever is in the log now. With `verbose`, say so even when there's nothing to do. */
	async run(verbose = false): Promise<void> {
		if (this.running) {
			this.again = true;
			return;
		}
		this.running = true;
		try {
			await this.importOnce(verbose);
		} catch (e) {
			console.error("Emily: place log import failed", e);
			new Notice("Emily: couldn't import the places log");
		} finally {
			this.running = false;
		}
		if (this.again) {
			this.again = false;
			void this.run();
		}
	}

	private async importOnce(verbose: boolean): Promise<void> {
		const {app, settings} = this.plugin;
		const path = this.path();
		if (!path) {
			if (verbose) new Notice("Emily: set a places log file in settings first");
			return;
		}
		const file = app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			if (verbose) new Notice(`Emily: no places log at ${path}`);
			return;
		}
		const heading = parseHeadingParam(settings.placesHeading);
		if (!heading) return;

		const lines = (await app.vault.read(file)).split("\n")
			.map(parseLogLine)
			.filter((l): l is LogLine => l !== null)
			.sort((a, b) => a.at.valueOf() - b.at.valueOf());
		if (lines.length === 0) {
			if (verbose) new Notice("Emily: the places log is empty");
			return;
		}

		let logged = 0;
		let skipped = 0;
		const done: string[] = [];
		for (const line of lines) {
			const place = (await resolvePlace(this.plugin, line.name, line.point)).file.basename;
			const note = await createDailyNote(app, settings, line.at.clone());
			const time = line.at.format("HH:mm");
			const text = `${time} [[${place}]]${line.note ? ` ${line.note}` : ""}`;
			let added = false;
			await app.vault.process(note, (content) => {
				if (hasNearbyVisit(content, line.at, heading.text, place, settings.placeDedupeMinutes)) return content;
				added = true;
				return insertInTimeOrder(content, heading, time, text, settings.insertBlankLine);
			});
			if (added) logged++;
			else skipped++;
			done.push(line.raw);
		}

		// Take out only the lines imported, so anything appended meanwhile stays
		await app.vault.process(file, (content) => {
			const remaining = content.split("\n");
			for (const raw of done) {
				const i = remaining.indexOf(raw);
				if (i >= 0) remaining.splice(i, 1);
			}
			return remaining.join("\n");
		});

		const parts = [`imported ${logged} ${logged === 1 ? "place" : "places"}`];
		if (skipped) parts.push(`skipped ${skipped} already logged`);
		new Notice(`Emily: ${parts.join(", ")}`);
	}
}

/** The note already has `place` within `minutes` of `at` (or at the same minute, when 0). */
function hasNearbyVisit(content: string, at: ReturnType<typeof moment>, headingText: string, place: string, minutes: number): boolean {
	const window = Math.max(0, minutes) * 60_000;
	const want = place.toLowerCase();
	const minute = at.clone().startOf("minute").valueOf();
	return parseVisits(content, at.format("YYYY-MM-DD"), "", headingText)
		.some(v => v.place.toLowerCase() === want && Math.abs(v.timestamp - minute) <= window);
}

const TIME_RE = /^\s*(?:[-*+]\s+)?(\d{1,2}:\d{2})\b/;

/**
 * Put a visit line into the places section next to its neighbors in time:
 * after the last line timed at or before it, else before the first line timed
 * after it. With no timed lines, it goes at the end of the section as usual.
 */
function insertInTimeOrder(content: string, heading: HeadingSpec, time: string, text: string, blankLine: boolean): string {
	const src = textLines(content);
	const section = findSection(src, heading.text);
	if (section) {
		const key = (t: string) => t.padStart(5, "0");
		let after = -1;
		let before = -1;
		for (let i = section.start + 1; i <= section.end; i++) {
			const m = TIME_RE.exec(src.getLine(i));
			if (!m) continue;
			if (key(m[1]!) <= key(time)) after = i;
			else if (before < 0) before = i;
		}
		if (after >= 0 && after !== section.end) {
			src.lines.splice(after + 1, 0, text);
			return src.lines.join("\n");
		}
		if (after < 0 && before >= 0) {
			src.lines.splice(before, 0, text);
			return src.lines.join("\n");
		}
	}
	return appendUnderHeading(content, heading, text, blankLine);
}
