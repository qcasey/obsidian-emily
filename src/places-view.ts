import {ItemView, TFile, debounce, moment} from "obsidian";
import type {WorkspaceLeaf} from "obsidian";
import type EmilyPlugin from "./main";
import {hashTopicColor} from "./types";
import {dailyNotePathToDateKey} from "./daily-notes";
import {loadAllVisits, placeFile} from "./place-visits";
import type {PlaceVisit} from "./place-visits";
import {renderPlaces} from "./places-render";

export const VIEW_TYPE_PLACES = "emily-places";

/** Range presets in days; 0 is all time. */
const PRESETS = [7, 30, 90, 365, 0];

function presetLabel(days: number): string {
	if (days === 0) return "All";
	return days === 365 ? "1y" : `${days}d`;
}

/** Where you've been, from the places heading of the daily notes. Separate from the tracking charts. */
export class PlacesView extends ItemView {
	private bodyEl: HTMLElement;
	private presetBtns = new Map<number, HTMLElement>();
	private allVisits: PlaceVisit[] = [];
	private loading = false;
	private reloadQueued = false;
	private scheduleReload = debounce(() => void this.reload(), 800, true);

	constructor(leaf: WorkspaceLeaf, private plugin: EmilyPlugin) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_TYPE_PLACES;
	}

	getDisplayText(): string {
		return "Places";
	}

	getIcon(): string {
		return "map-pin";
	}

	async onOpen(): Promise<void> {
		const {contentEl} = this;
		contentEl.empty();
		contentEl.addClass("emily-view", "emily-places-view");

		const toolbar = contentEl.createDiv({cls: "emily-toolbar"});
		const presets = toolbar.createDiv({cls: "emily-presets"});
		for (const days of PRESETS) {
			const btn = presets.createEl("button", {cls: "emily-preset-btn", text: presetLabel(days)});
			btn.addEventListener("click", () => this.setDays(days));
			this.presetBtns.set(days, btn);
		}
		this.bodyEl = contentEl.createDiv({cls: "emily-places-body"});
		this.updatePresetButtons();

		const onChange = (file: TFile) => {
			if (dailyNotePathToDateKey(this.app, this.plugin.settings, file.path)) this.scheduleReload();
		};
		this.registerEvent(this.app.metadataCache.on("changed", onChange));
		this.registerEvent(this.app.vault.on("delete", (f) => {
			if (f instanceof TFile) onChange(f);
		}));
		this.registerEvent(this.app.vault.on("rename", () => this.scheduleReload()));

		await this.reload();
	}

	async onClose(): Promise<void> {
		this.contentEl.empty();
	}

	private setDays(days: number): void {
		this.plugin.settings.placesViewDays = days;
		void this.plugin.saveSettings();
		this.updatePresetButtons();
		this.render();
	}

	private updatePresetButtons(): void {
		const current = this.plugin.settings.placesViewDays;
		for (const [days, btn] of this.presetBtns) btn.toggleClass("emily-preset-active", days === current);
	}

	private async reload(): Promise<void> {
		if (this.loading) {
			this.reloadQueued = true;
			return;
		}
		this.loading = true;
		try {
			this.allVisits = await loadAllVisits(this.app, this.plugin.settings);
		} finally {
			this.loading = false;
		}
		this.render();
		if (this.reloadQueued) {
			this.reloadQueued = false;
			void this.reload();
		}
	}

	private render(): void {
		const days = this.plugin.settings.placesViewDays;
		const startKey = days > 0 ? moment().subtract(days - 1, "days").format("YYYY-MM-DD") : "";
		const visits = startKey ? this.allVisits.filter(v => v.date >= startKey) : this.allVisits;
		renderPlaces(this.bodyEl, {
			visits,
			allVisits: this.allVisits,
			colorOf: (place) => this.colorOf(place),
			openPlace: (visit) => void this.app.workspace.openLinkText(visit.place, visit.sourceFile, false),
			openDay: (visit) => void this.app.workspace.openLinkText(visit.sourceFile, "", false),
		});
	}

	/** A place note's `tracking_color`, like topics have, or a color from its name. */
	private colorOf(place: string): string {
		const file = placeFile(this.app, {place, sourceFile: ""});
		const color: unknown = file ? this.app.metadataCache.getFileCache(file)?.frontmatter?.tracking_color : undefined;
		return typeof color === "string" && color ? color : hashTopicColor(place);
	}
}
