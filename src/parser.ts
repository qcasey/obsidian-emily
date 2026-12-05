import type {TrackingEntry} from "./types";

const ENTRY_REGEX = /^(\d{2}:\d{2})\s+\[\[([^\]]+)\]\]\s+(-?\d+(?:\.\d+)?)\s*(.*)$/;

export function parseLogEntries(
	content: string,
	date: string,
	sourceFile: string,
	logHeading: string,
	dayStartHour = 0,
): TrackingEntry[] {
	const lines = content.split("\n");
	const entries: TrackingEntry[] = [];

	let inLogSection = false;
	const headingPattern = new RegExp(`^#{1,6}\\s+${escapeRegex(logHeading)}\\s*$`);

	for (const line of lines) {
		if (headingPattern.test(line)) {
			inLogSection = true;
			continue;
		}

		if (inLogSection && /^#{1,6}\s+/.test(line)) {
			break;
		}

		if (!inLogSection) continue;

		const match = line.match(ENTRY_REGEX);
		if (!match) continue;

		const [, time, rawTopic, valueStr, narration] = match;
		// Handle [[Target|Alias]] — use Target, discard Alias
		const topic = (rawTopic as string).split("|")[0] as string;
		const value = parseFloat(valueStr as string);

		const [hours, minutes] = (time as string).split(":").map(Number);
		const [year, month, day] = date.split("-").map(Number);
		const timestamp = new Date(year as number, (month as number) - 1, day, hours, minutes).getTime();

		entries.push({
			// Before the day starts (e.g. 01:00 with a 4am start) counts toward the previous day.
			// The timestamp stays the real clock time.
			date: (hours as number) < dayStartHour ? previousDateKey(date) : date,
			time: time as string,
			timestamp,
			topic: topic as string,
			value,
			narration: (narration as string).trim(),
			sourceFile,
		});
	}

	return entries;
}

function previousDateKey(date: string): string {
	const [year, month, day] = date.split("-").map(Number);
	const d = new Date(year as number, (month as number) - 1, (day as number) - 1);
	const y = String(d.getFullYear()).padStart(4, "0");
	return `${y}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function escapeRegex(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
