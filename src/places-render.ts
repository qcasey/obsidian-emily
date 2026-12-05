import {moment} from "obsidian";
import type {PlaceVisit} from "./place-visits";

export interface PlacesRenderOptions {
	/** Visits in the range shown, oldest first */
	visits: PlaceVisit[];
	/** Every visit ever, oldest first; tells which places are new */
	allVisits: PlaceVisit[];
	colorOf: (place: string) => string;
	openPlace: (visit: PlaceVisit) => void;
	openDay: (visit: PlaceVisit) => void;
}

interface PlaceSummary {
	place: string;
	visits: number;
	days: number;
	last: PlaceVisit;
	/** Visits per weekday, Monday first */
	weekdays: number[];
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const TOP_PLACES = 20;
const WEEKDAY_PLACES = 8;

export function renderPlaces(container: HTMLElement, options: PlacesRenderOptions): void {
	container.empty();
	const {visits} = options;
	if (visits.length === 0) {
		renderEmpty(container, options.allVisits.length > 0);
		return;
	}
	const summaries = summarize(visits);
	renderMetrics(container, options, summaries);
	renderTopPlaces(container, options, summaries);
	renderWeekdays(container, options, summaries);
	renderDays(container, options);
}

function summarize(visits: PlaceVisit[]): PlaceSummary[] {
	const byPlace = new Map<string, {visits: PlaceVisit[]; days: Set<string>; weekdays: number[]}>();
	for (const v of visits) {
		const key = v.place.toLowerCase();
		let s = byPlace.get(key);
		if (!s) {
			s = {visits: [], days: new Set(), weekdays: [0, 0, 0, 0, 0, 0, 0]};
			byPlace.set(key, s);
		}
		s.visits.push(v);
		s.days.add(v.date);
		s.weekdays[moment(v.date, "YYYY-MM-DD").isoWeekday() - 1]!++;
	}
	return [...byPlace.values()]
		.map(s => {
			const last = s.visits[s.visits.length - 1]!;
			return {place: last.place, visits: s.visits.length, days: s.days.size, last, weekdays: s.weekdays};
		})
		.sort((a, b) => b.visits - a.visits || b.last.timestamp - a.last.timestamp);
}

function renderEmpty(container: HTMLElement, hasAny: boolean): void {
	const el = container.createDiv({cls: "emily-places-empty"});
	if (hasAny) {
		el.setText("No places logged in this range.");
		return;
	}
	el.createEl("p", {text: "No places logged yet."});
	el.createEl("p", {text: "Log one from a shortcut by opening:"});
	el.createEl("code", {text: "obsidian://emily?place=<name>&coordinates=<lat>,<lng>&silent=true"});
}

function renderMetrics(container: HTMLElement, options: PlacesRenderOptions, summaries: PlaceSummary[]): void {
	const firstSeen = new Map<string, number>();
	for (const v of options.allVisits) {
		const key = v.place.toLowerCase();
		if (!firstSeen.has(key)) firstSeen.set(key, v.timestamp);
	}
	const rangeStart = options.visits[0]!.timestamp;
	const fresh = summaries.filter(s => (firstSeen.get(s.place.toLowerCase()) ?? 0) >= rangeStart).length;
	const days = new Set(options.visits.map(v => v.date)).size;

	const row = container.createDiv({cls: "emily-places-metrics"});
	const metric = (value: number, label: string) => {
		const m = row.createDiv({cls: "emily-metric"});
		m.createSpan({cls: "emily-metric-value", text: String(value)});
		m.createSpan({cls: "emily-metric-label", text: label});
	};
	metric(options.visits.length, options.visits.length === 1 ? "visit" : "visits");
	metric(summaries.length, summaries.length === 1 ? "place" : "places");
	metric(fresh, "new");
	metric(days, days === 1 ? "day" : "days");
}

function renderTopPlaces(container: HTMLElement, options: PlacesRenderOptions, summaries: PlaceSummary[]): void {
	const section = container.createDiv({cls: "emily-places-section"});
	section.createDiv({cls: "emily-section-title", text: "Top places"});
	const list = section.createDiv({cls: "emily-places-top"});
	const max = summaries[0]?.visits ?? 1;
	for (const s of summaries.slice(0, TOP_PLACES)) {
		const row = list.createDiv({cls: "emily-places-top-row"});
		const color = options.colorOf(s.place);
		const bar = row.createDiv({cls: "emily-places-bar"});
		bar.style.width = `${(s.visits / max) * 100}%`;
		bar.style.backgroundColor = color;
		const name = row.createEl("a", {cls: "emily-places-name", text: s.place});
		name.addEventListener("click", () => options.openPlace(s.last));
		const detail = s.visits === s.days
			? `${s.visits}×`
			: `${s.visits}× on ${s.days} ${s.days === 1 ? "day" : "days"}`;
		row.createSpan({cls: "emily-places-count", text: detail});
		row.createSpan({cls: "emily-places-last", text: relativeDay(s.last.date)});
	}
	if (summaries.length > TOP_PLACES) {
		section.createDiv({cls: "emily-places-more", text: `and ${summaries.length - TOP_PLACES} more`});
	}
}

function renderWeekdays(container: HTMLElement, options: PlacesRenderOptions, summaries: PlaceSummary[]): void {
	const shown = summaries.slice(0, WEEKDAY_PLACES);
	const days = new Set(options.visits.map(v => v.date)).size;
	if (days < 7 || shown.length === 0) return;

	const section = container.createDiv({cls: "emily-places-section"});
	section.createDiv({cls: "emily-section-title", text: "By day of week"});
	const grid = section.createDiv({cls: "emily-places-weekdays"});
	grid.createDiv();
	for (const d of WEEKDAYS) grid.createDiv({cls: "emily-places-weekday-head", text: d.charAt(0)});
	for (const s of shown) {
		const name = grid.createEl("a", {cls: "emily-places-name", text: s.place});
		name.addEventListener("click", () => options.openPlace(s.last));
		const max = Math.max(...s.weekdays, 1);
		const color = options.colorOf(s.place);
		s.weekdays.forEach((count, i) => {
			const cell = grid.createDiv({cls: "emily-places-weekday-cell"});
			if (count > 0) {
				const pct = Math.round(20 + (count / max) * 80);
				cell.style.backgroundColor = `color-mix(in srgb, ${color} ${pct}%, transparent)`;
			}
			cell.setAttr("aria-label", `${s.place}, ${WEEKDAYS[i]}: ${count}`);
		});
	}
}

function renderDays(container: HTMLElement, options: PlacesRenderOptions): void {
	const byDay = new Map<string, PlaceVisit[]>();
	for (const v of options.visits) {
		const list = byDay.get(v.date);
		if (list) list.push(v);
		else byDay.set(v.date, [v]);
	}
	const section = container.createDiv({cls: "emily-places-section"});
	section.createDiv({cls: "emily-section-title", text: "Days"});
	const list = section.createDiv({cls: "emily-places-days"});
	for (const date of [...byDay.keys()].sort().reverse()) {
		const visits = byDay.get(date)!;
		const row = list.createDiv({cls: "emily-places-day"});
		const label = row.createEl("a", {cls: "emily-places-day-label", text: relativeDay(date)});
		label.setAttr("aria-label", moment(date, "YYYY-MM-DD").format("dddd, MMMM D, YYYY"));
		label.addEventListener("click", () => options.openDay(visits[0]!));
		const chips = row.createDiv({cls: "emily-places-chips"});
		for (const v of visits) {
			const chip = chips.createEl("a", {cls: "emily-places-chip"});
			chip.createSpan({cls: "emily-places-chip-dot"}).style.backgroundColor = options.colorOf(v.place);
			chip.createSpan({cls: "emily-places-chip-time", text: v.time});
			chip.createSpan({text: v.place});
			if (v.note) chip.setAttr("aria-label", v.note);
			chip.addEventListener("click", () => options.openPlace(v));
		}
	}
}

/** "Today", "Yesterday", "Mon", "Mar 4", "Mar 4, 2025". */
function relativeDay(date: string): string {
	const d = moment(date, "YYYY-MM-DD");
	const diff = moment().startOf("day").diff(d, "days");
	if (diff === 0) return "Today";
	if (diff === 1) return "Yesterday";
	if (diff > 1 && diff < 7) return d.format("ddd");
	return d.year() === moment().year() ? d.format("MMM D") : d.format("MMM D, YYYY");
}
