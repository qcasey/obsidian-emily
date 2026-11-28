import {MarkdownView, debounce, moment} from "obsidian";
import type EmilyPlugin from "./main";
import {dailyNotePathToDateKey} from "./daily-notes";
import type {Moment} from "./daily-notes";

/**
 * Shows a daily note's inline title as a relative date ("Today", "Last
 * Friday", "3 weeks ago") instead of its filename. The label is a sibling
 * element drawn in place of the real inline title, which is only hidden, so
 * the filename is never touched. Selecting the label swaps the real title
 * back in, focused for renaming; it returns once the title loses focus.
 */

const LABEL_CLASS = "emily-relative-title";
const HIDDEN_CLASS = "emily-relative-hidden";

/** Relative name for `date` as seen from `today`, both at the start of a day. */
export function relativeDayLabel(date: Moment, today: Moment): string {
	const days = date.diff(today, "days");
	if (days === 0) return "Today";
	if (days === -1) return "Yesterday";
	if (days === 1) return "Tomorrow";
	if (days < 0 && days >= -6) return "Last " + date.format("dddd");
	if (days > 0 && days <= 6) return date.format("dddd");

	const past = days < 0;
	const weeks = Math.floor(Math.abs(days) / 7);
	if (weeks === 1) return past ? "Last week" : "Next week";
	if (weeks < 5) return past ? `${weeks} weeks ago` : `In ${weeks} weeks`;

	const months = Math.abs(date.diff(today, "months"));
	if (months <= 1) return past ? "Last month" : "Next month";
	if (months < 12) return past ? `${months} months ago` : `In ${months} months`;

	const years = Math.abs(date.diff(today, "years"));
	if (years <= 1) return past ? "Last year" : "Next year";
	return past ? `${years} years ago` : `In ${years} years`;
}

export class RelativeTitles {
	private todayKey = moment().format("YYYY-MM-DD");

	constructor(private plugin: EmilyPlugin) {}

	register(): void {
		const {plugin} = this;
		const refresh = debounce(() => this.refreshAll(), 100, true);
		plugin.registerEvent(plugin.app.workspace.on("layout-change", refresh));
		plugin.registerEvent(plugin.app.workspace.on("file-open", refresh));
		plugin.registerEvent(plugin.app.vault.on("rename", refresh));
		plugin.app.workspace.onLayoutReady(() => this.refreshAll());
		// Roll "Today" over to "Yesterday" at midnight
		plugin.registerInterval(window.setInterval(() => {
			const key = moment().format("YYYY-MM-DD");
			if (key === this.todayKey) return;
			this.todayKey = key;
			this.refreshAll();
		}, 60_000));
		plugin.register(() => this.removeAll());
	}

	refreshAll(): void {
		for (const leaf of this.plugin.app.workspace.getLeavesOfType("markdown")) {
			if (leaf.view instanceof MarkdownView) this.refreshView(leaf.view);
		}
	}

	private refreshView(view: MarkdownView): void {
		const {plugin} = this;
		const path = view.file?.path;
		const dateKey = plugin.settings.relativeNoteTitles && path
			? dailyNotePathToDateKey(plugin.app, plugin.settings, path)
			: null;

		view.containerEl.querySelectorAll<HTMLElement>(".inline-title").forEach(titleEl => {
			// Skip our own labels, and embedded notes keep their own titles
			if (titleEl.hasClass(LABEL_CLASS) || titleEl.closest(".markdown-embed")) return;
			if (dateKey) this.apply(titleEl, dateKey);
			else this.remove(titleEl);
		});
	}

	private apply(titleEl: HTMLElement, dateKey: string): void {
		let labelEl = this.labelFor(titleEl);
		if (!labelEl) {
			// Shares the inline-title class for its look, and so it hides along with
			// the real one when inline titles are turned off
			labelEl = titleEl.doc.createElement("div");
			labelEl.addClasses(["inline-title", LABEL_CLASS]);
			titleEl.before(labelEl);
			labelEl.addEventListener("click", () => this.edit(titleEl));
		}
		if (!titleEl.dataset.emilyRelative) {
			titleEl.dataset.emilyRelative = "1";
			// Renaming finishes on blur; bring the label back (refresh drops it if
			// the setting was turned off or the note is no longer a daily note)
			titleEl.addEventListener("blur", () => this.refreshAll());
		}
		// Mid-rename: leave the real title showing
		if (document.activeElement === titleEl) return;

		const today = moment(this.todayKey, "YYYY-MM-DD");
		labelEl.setText(relativeDayLabel(moment(dateKey, "YYYY-MM-DD"), today));
		labelEl.setAttribute("aria-label", titleEl.textContent ?? "");
		labelEl.toggle(true);
		titleEl.addClass(HIDDEN_CLASS);
	}

	/** Swap the real title in and select it for renaming. */
	private edit(titleEl: HTMLElement): void {
		this.labelFor(titleEl)?.toggle(false);
		titleEl.removeClass(HIDDEN_CLASS);
		titleEl.focus();
		const range = document.createRange();
		range.selectNodeContents(titleEl);
		const selection = window.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
	}

	private remove(titleEl: HTMLElement): void {
		this.labelFor(titleEl)?.remove();
		titleEl.removeClass(HIDDEN_CLASS);
	}

	private removeAll(): void {
		document.querySelectorAll(`.${LABEL_CLASS}`).forEach(el => el.remove());
		document.querySelectorAll(`.${HIDDEN_CLASS}`).forEach(el => el.removeClass(HIDDEN_CLASS));
	}

	private labelFor(titleEl: HTMLElement): HTMLElement | null {
		const prev = titleEl.previousElementSibling;
		return prev instanceof HTMLElement && prev.hasClass(LABEL_CLASS) ? prev : null;
	}
}
