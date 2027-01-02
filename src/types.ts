export interface TrackingEntry {
	date: string;
	time: string;
	timestamp: number;
	topic: string;
	value: number;
	narration: string;
	sourceFile: string;
}

export interface TopicConfig {
	color: string;
	enabled: boolean;
	visibleDefault: boolean;
	displayType: "range" | "spike" | "spike_full";
	unit: string;
	max: number | null;
	min: number | null;
	subtle: boolean;
	subtleOpacity: number;
	group: string[];
	aggregate: "none" | "sum" | "average";
	heatmapGradient: boolean;
}

export interface ResolvedTopic {
	name: string;
	config: TopicConfig;
	entries: TrackingEntry[];
	historicalMax: number;
}

export const DEFAULT_SCALE_MAX = 10;

export interface DateRange {
	start: Date;
	end: Date;
}

export type DisplayType = "range" | "spike" | "spike_full";
export type AggregateMode = "none" | "sum" | "average";

/** What the charts view last showed, so it reopens the same way. */
export interface ChartState {
	/** A rolling "last N days" range ending today, or null when the dates were picked by hand. */
	presetDays: number | null;
	/** First day of a hand-picked range (YYYY-MM-DD). */
	start: string;
	/** Last day of a hand-picked range (YYYY-MM-DD), or null to keep following today. */
	end: string | null;
	enabledTopics: string[];
	sections: {correlation: boolean; heatmap: boolean; timeOfDay: boolean};
	typeOverrides: Record<string, DisplayType>;
	aggOverrides: Record<string, AggregateMode>;
}

export interface EmilySettings {
	dailyNotesFolder: string;
	dailyNotesFormat: string;
	defaultDateRangeDays: number;
	logSectionHeading: string;
	autoEmbed: boolean;
	autoEmbedTopics: string;
	insertBetweenBraces: boolean;
	/** Leave a blank line before an inserted timestamp instead of just starting a new line. */
	insertBlankLine: boolean;
	narrationInheritMinutes: number;
	/** Hour (0–23) a tracking day starts at: entries logged before it count toward the previous day. */
	dayStartHour: number;
	frequencySuggestEnabled: boolean;
	/** After picking a `[[link]]` suggestion on a log line (`HH:MM [[link]]`), insert a space so the value can be typed right away. */
	spaceAfterLogLink: boolean;
	defaultEnabledGroup: string;
	/** Folder holding one note per place, each with a `coordinates` property. */
	placesFolder: string;
	/** Heading that `place=` URI logs go under when the URI doesn't say. */
	placesHeading: string;
	/** A logged place within this many meters of a known place note is treated as that place. */
	placeSnapMeters: number;
	/** Don't log a place again if it was the last one logged in the note, within this many minutes (0 = always log). */
	placeDedupeMinutes: number;
	/** Days the places view shows, ending today (0 = all time). */
	placesViewDays: number;
	/** Text file a Shortcut appends places to while Obsidian is closed; imported into the daily notes, then emptied ("" = off). */
	placesLogPath: string;
	feelingsWheelZoom: number;
	feelingsWheel3d: "off" | "opacity" | "size";
	rolodexK: number;
	rolodexFloor: number;
	rolodexPeak: number;
	rolodexResolution: number;
	feelingsWheelReach: number;
	feelingsWheelSnap: number;
	feelingsWheelFriction: number;
	rolodexSnap: number;
	rolodexFontScale: number;
	rolodexFontCeiling: number;
	rolodexWeightScale: number;
	showWheelSettingsIcon: boolean;
	feelingsHighlight: boolean;
	/** Extra vertical padding (em) above and below timestamped journal lines. */
	timestampLineGap: number;
	/** Render the HH:MM timestamp at the start of journal lines in a monospace font. */
	timestampMonospace: boolean;
	/** Render the HH:MM timestamp in the muted text color. */
	timestampMuted: boolean;
	/** Display (not rewrite) HH:MM timestamps as 12-hour times, right-aligned over the original text. */
	timestampTwelveHour: boolean;
	/** Open notes with their properties collapsed. */
	foldPropertiesByDefault: boolean;
	infiniteJournal: boolean;
	journalRelativeDates: boolean;
	journalReplaceDailyNote: boolean;
	/** Show a daily note's inline title as a relative date (Today, Last Friday…); selecting it reveals the filename to rename. */
	relativeNoteTitles: boolean;
	/** Draw links to daily notes as short date chips ("Dec 21") rather than blue ISO dates. */
	dateStamps: boolean;
	/** Draw a date at the start or end of a line at the right edge, and drop a repeat of it. */
	dateStampsAlign: boolean;
	/** Seat embeds in list items beside their bullet, and tighten the space inside embeds. */
	tidyEmbeds: boolean;
	/** Under a daily note, show the lines from other notes that link to that day. */
	writtenElsewhere: boolean;
	/** Back and forward buttons in the tab bar, for when the tab title bar (which has Obsidian's own) is hidden. */
	tabBarNavButtons: boolean;
	/** Outside daily notes, the timestamp commands type this instead, to open another plugin's date picker. Empty to always insert a timestamp. */
	timestampElsewhereTrigger: string;
	/** Rename pasted or dropped images with a descriptive name from an AI model (via Fava client's AI settings). */
	aiRenameImages: boolean;
	/** Export completed Todoist tasks to per-day notes when a day is opened (that day, plus the last 14 with a daily note). */
	todoistEnabled: boolean;
	/** Todoist API token, stored in the plugin's data.json in plain text. */
	todoistApiToken: string;
	/** Vault path of the export note, with date tokens like YYYY-MM-DD. */
	todoistFileFormat: string;
	/** Put the exported tasks under a heading per Todoist project. */
	todoistGroupByProject: boolean;
	/** Prefix each exported task with the time it was completed. */
	todoistIncludeTime: boolean;
	/** Earliest date the one-time backfill reaches back to (YYYY-MM-DD). */
	todoistBackfillSince: string;
	/** Last range, topics and sections shown in the charts view; null until it has been used. */
	chartState: ChartState | null;
}

export const DEFAULT_SETTINGS: EmilySettings = {
	dailyNotesFolder: "",
	dailyNotesFormat: "YYYY-MM-DD",
	defaultDateRangeDays: 7,
	logSectionHeading: "Log",
	autoEmbed: true,
	autoEmbedTopics: "",
	insertBetweenBraces: true,
	insertBlankLine: false,
	narrationInheritMinutes: 0,
	dayStartHour: 4,
	frequencySuggestEnabled: true,
	spaceAfterLogLink: true,
	defaultEnabledGroup: "mood",
	placesFolder: "Locations",
	placesHeading: "Locations",
	placeSnapMeters: 150,
	placeDedupeMinutes: 30,
	placesViewDays: 30,
	placesLogPath: "",
	feelingsWheelZoom: 50,
	feelingsWheel3d: "off",
	rolodexK: 40,
	rolodexFloor: 0.06,
	rolodexPeak: 0.2,
	rolodexResolution: 1024,
	feelingsWheelReach: 0.95,
	feelingsWheelSnap: 0.08,
	feelingsWheelFriction: 0.92,
	rolodexSnap: 0.02,
	rolodexFontScale: 0.5,
	rolodexFontCeiling: 0.8,
	rolodexWeightScale: 0.5,
	showWheelSettingsIcon: true,
	feelingsHighlight: true,
	timestampLineGap: 0.75,
	timestampMonospace: true,
	timestampMuted: false,
	timestampTwelveHour: true,
	foldPropertiesByDefault: false,
	infiniteJournal: true,
	journalRelativeDates: true,
	journalReplaceDailyNote: true,
	relativeNoteTitles: true,
	dateStamps: true,
	dateStampsAlign: true,
	tidyEmbeds: true,
	writtenElsewhere: true,
	timestampElsewhereTrigger: "@",
	tabBarNavButtons: true,
	aiRenameImages: false,
	todoistEnabled: false,
	todoistApiToken: "",
	todoistFileFormat: "Journal/YYYY/YYYY-MM-DD-todoist.md",
	todoistGroupByProject: true,
	todoistIncludeTime: true,
	todoistBackfillSince: "",
	chartState: null,
};

export function hashTopicColor(name: string): string {
	let hash = 0;
	for (let i = 0; i < name.length; i++) {
		hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
	}
	const hue = ((hash % 360) + 360) % 360;
	return `hsl(${hue}, 65%, 55%)`;
}
