import type {TFile} from "obsidian";
import type EmilyPlugin from "./main";
import {createPlaceNote, findNearestPlace} from "./places";
import type {LatLng} from "./places";
import {parseVisits} from "./place-visits";
import type {PlaceVisit} from "./place-visits";

export interface ResolvedPlace {
	file: TFile;
	/** Set when a known note within the snap radius won over the reported name */
	snapped?: {from: string; meters: number};
	/** A new place note was made for this fix */
	created: boolean;
}

/**
 * The place note to log for a fix at `point`: a known note within the snap
 * radius wins over the reported name, otherwise a note named `name` is created.
 */
export async function resolvePlace(plugin: EmilyPlugin, name: string, point: LatLng): Promise<ResolvedPlace> {
	const {app, settings} = plugin;
	const match = findNearestPlace(app, settings, point);
	if (match) {
		const snapped = name && name !== match.file.basename
			? {from: name, meters: Math.round(match.distance)}
			: undefined;
		return {file: match.file, snapped, created: false};
	}
	return {file: await createPlaceNote(app, settings, name, point), created: true};
}

/** "Emily: logged Ralph's (instead of 123 Main St, 40 m away)" and the like. */
export function describePlace(resolved: ResolvedPlace, verb = "logged"): string {
	const name = resolved.file.basename;
	if (resolved.created) return `Emily: ${verb} new place ${name}`;
	if (resolved.snapped) return `Emily: ${verb} ${name} (${resolved.snapped.meters} m from ${resolved.snapped.from})`;
	return `Emily: ${verb} ${name}`;
}

/**
 * The visit to `place` already in `content` within the last `minutes`, if
 * there is one. CarPlay drops and reconnects at gas stations and drive-throughs,
 * which would otherwise log the same stop several times.
 */
export function findRecentVisit(
	content: string,
	noteDate: string,
	headingText: string,
	place: string,
	now: Date,
	minutes: number,
): PlaceVisit | null {
	if (minutes <= 0) return null;
	const visits = parseVisits(content, noteDate, "", headingText);
	const last = visits.reduce<PlaceVisit | null>((a, v) => (!a || v.timestamp >= a.timestamp ? v : a), null);
	if (!last || last.place.toLowerCase() !== place.toLowerCase()) return null;
	const age = now.getTime() - last.timestamp;
	return age >= 0 && age <= minutes * 60_000 ? last : null;
}
