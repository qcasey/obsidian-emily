import {Component, Keymap, MarkdownRenderer, MarkdownView, TFile, debounce, getLinkpath} from "obsidian";
import type {CachedMetadata, ListItemCache} from "obsidian";
import type EmilyPlugin from "./main";
import {dailyNotePathToDateKey, getDailyNotesConfig} from "./daily-notes";
import {dailyBasenameFormat, startsWithDailyDate, stripStamps} from "./date-links";
import {VIEW_TYPE_JOURNAL} from "./journal-view";
import type {JournalView} from "./journal-view";

/**
 * "Written elsewhere": under a daily note, the lines from other notes that
 * link to that day, shown in full with their sub-items and grouped by note.
 * Nothing is written to the daily note; the section is only drawn.
 *
 * Other daily notes, and the notes kept beside them (`2026-09-01-todoist`),
 * are left out: those links are the journal's own plumbing, and the backlinks
 * pane still lists them.
 */

const ROOT_CLASS = "emily-elsewhere";
/** Blocks taller than this (px) are clipped behind a "Show more" control. */
const CLIP_HEIGHT = 220;

export interface ElsewhereBlock {
	/** Line in the source note the block starts on, for jumping to it. */
	line: number;
	markdown: string;
}

export interface ElsewhereSource {
	file: TFile;
	blocks: ElsewhereBlock[];
}

/** Line numbers (start, end inclusive) of the block around `line`, or null if it isn't text worth showing. */
export function blockRange(cache: CachedMetadata, line: number): {start: number; end: number; ancestors: number[]} | null {
	const items = cache.listItems ?? [];
	const index = findLastIndex(items, item => item.position.start.line <= line && item.position.end.line >= line);
	if (index >= 0) {
		const item = items[index]!;
		// The item's sub-items come with it
		const family = new Set<number>([item.position.start.line]);
		let end = item.position.end.line;
		for (let i = index + 1; i < items.length; i++) {
			const next = items[i]!;
			// Deeper indent too: a list on the note's first line gives its top-level items parent -0
			if (!family.has(next.parent) || next.position.start.col <= item.position.start.col) break;
			family.add(next.position.start.line);
			end = Math.max(end, next.position.end.line);
		}
		return {start: item.position.start.line, end, ancestors: ancestorLines(items, item)};
	}

	const section = (cache.sections ?? []).find(s => s.position.start.line <= line && s.position.end.line >= line);
	if (!section || ["code", "yaml", "comment", "math", "html"].includes(section.type)) return null;
	let end = section.position.end.line;
	if (section.type === "heading") {
		// A dated heading dates everything under it
		const headings = cache.headings ?? [];
		const own = headings.find(h => h.position.start.line === section.position.start.line);
		const next = own && headings.find(h => h.position.start.line > own.position.start.line && h.level <= own.level);
		const lastSection = cache.sections?.[cache.sections.length - 1];
		end = next ? next.position.start.line - 1 : (lastSection?.position.end.line ?? end);
	}
	return {start: section.position.start.line, end, ancestors: []};
}

/** First lines of the items `item` is nested under, outermost first. */
function ancestorLines(items: ListItemCache[], item: ListItemCache): number[] {
	const lines: number[] = [];
	let child = item;
	// A negative parent marks a top-level item; so does -0, hence the indent check
	while (child.parent >= 0) {
		const line = child.parent;
		const found = items.find(i => i.position.start.line === line);
		if (!found || found.position.start.col >= child.position.start.col) break;
		lines.unshift(line);
		child = found;
	}
	return lines;
}

function findLastIndex<T>(list: T[], test: (value: T) => boolean): number {
	for (let i = list.length - 1; i >= 0; i--) {
		if (test(list[i]!)) return i;
	}
	return -1;
}

/** The lines of a block as markdown that stands on its own: outdented, and without the day's own stamps. */
export function blockMarkdown(
	lines: string[],
	range: {start: number; end: number; ancestors: number[]},
	basenameFormat: string,
	dateKey: string,
): string {
	const picked = [...range.ancestors.map(n => lines[n] ?? ""), ...lines.slice(range.start, range.end + 1)]
		.map(text => stripStamps(text, basenameFormat, dateKey));
	while (picked.length && picked[picked.length - 1]!.trim() === "") picked.pop();
	const indents = picked.filter(text => text.trim() !== "").map(text => /^[ \t]*/.exec(text)![0].length);
	const outdent = indents.length ? Math.min(...indents) : 0;
	return picked.map(text => text.slice(Math.min(outdent, /^[ \t]*/.exec(text)![0].length))).join("\n");
}

export class WrittenElsewhere {
	/** What each drawn section currently shows, so an unchanged one isn't redrawn. */
	private drawn = new WeakMap<HTMLElement, {signature: string; component: Component}>();
	/** Counts refreshes per host, so a slow one can't draw over a newer one. */
	private tokens = new WeakMap<HTMLElement, number>();
	readonly refreshSoon: () => void;

	constructor(private plugin: EmilyPlugin) {
		this.refreshSoon = debounce(() => this.refreshAll(), 300, true);
	}

	register(): void {
		const {plugin} = this;
		plugin.registerEvent(plugin.app.workspace.on("layout-change", this.refreshSoon));
		plugin.registerEvent(plugin.app.workspace.on("file-open", this.refreshSoon));
		// Fires once links are re-indexed after an edit anywhere in the vault
		plugin.registerEvent(plugin.app.metadataCache.on("resolved", this.refreshSoon));
		plugin.app.workspace.onLayoutReady(() => this.refreshAll());
		plugin.register(() => {
			document.querySelectorAll<HTMLElement>(`.${ROOT_CLASS}`).forEach(el => this.clear(el, true));
		});
	}

	/** Redraw every section from scratch: how its contents are drawn has changed, not what they are. */
	redrawAll(): void {
		document.querySelectorAll<HTMLElement>(`.${ROOT_CLASS}`).forEach(el => this.clear(el, false));
		this.refreshAll();
	}

	refreshAll(): void {
		const {workspace} = this.plugin.app;
		for (const leaf of workspace.getLeavesOfType("markdown")) {
			if (leaf.view instanceof MarkdownView) void this.refreshView(leaf.view);
		}
		for (const leaf of workspace.getLeavesOfType(VIEW_TYPE_JOURNAL)) {
			(leaf.view as JournalView).refreshElsewhere?.();
		}
	}

	private async refreshView(view: MarkdownView): Promise<void> {
		const {plugin} = this;
		const file = view.file;
		const wanted = plugin.settings.writtenElsewhere && file
			&& dailyNotePathToDateKey(plugin.app, plugin.settings, file.path) !== null;

		// One section, under whichever of the editor and the reading view is showing
		const reading = view.getMode() === "preview";
		const anchor = wanted
			? view.contentEl.querySelector<HTMLElement>(reading
				? ".markdown-reading-view .markdown-preview-sizer"
				: ".markdown-source-view .cm-contentContainer")
			: null;
		view.contentEl.querySelectorAll<HTMLElement>(`.${ROOT_CLASS}`).forEach(el => {
			if (!anchor || el.previousElementSibling !== anchor) this.clear(el, true);
		});
		if (!anchor || !file) return;

		let host = anchor.nextElementSibling as HTMLElement | null;
		if (!host?.hasClass(ROOT_CLASS)) {
			host = anchor.doc.createElement("div");
			host.addClass(ROOT_CLASS);
			anchor.after(host);
		}
		await this.render(host, file);
	}

	/**
	 * Fill `host` with the section for `file`'s day, or empty it when nothing
	 * was written elsewhere (or the setting is off). The host is left in place.
	 */
	async render(host: HTMLElement, file: TFile): Promise<void> {
		const token = (this.tokens.get(host) ?? 0) + 1;
		this.tokens.set(host, token);

		const sources = this.plugin.settings.writtenElsewhere ? await this.collect(file) : [];
		if (this.tokens.get(host) !== token || !host.isConnected) return;

		const signature = JSON.stringify(sources.map(s => [s.file.path, s.blocks]));
		if (this.drawn.get(host)?.signature === signature) return;
		this.clear(host, false);
		host.toggleClass("is-empty", sources.length === 0);
		if (!sources.length) return;

		const component = new Component();
		component.load();
		this.drawn.set(host, {signature, component});

		host.createDiv({cls: "emily-elsewhere-heading", text: "Written elsewhere"});
		for (const source of sources) {
			const sourceEl = host.createDiv({cls: "emily-elsewhere-source"});
			const nameEl = sourceEl.createEl("a", {cls: "emily-elsewhere-note", text: source.file.basename});
			nameEl.addEventListener("click", (evt) => {
				evt.preventDefault();
				void this.plugin.app.workspace.getLeaf(Keymap.isModEvent(evt)).openFile(source.file);
			});
			for (const block of source.blocks) {
				const blockEl = sourceEl.createDiv({cls: "emily-elsewhere-block markdown-rendered"});
				await MarkdownRenderer.render(this.plugin.app, block.markdown, blockEl, source.file.path, component);
				this.wireBlock(blockEl, source.file, block.line);
			}
		}
	}

	/** Clicks in a block go to its links, or else to the line it came from; tall blocks get clipped. */
	private wireBlock(blockEl: HTMLElement, file: TFile, line: number): void {
		const {app} = this.plugin;
		// The section is a view of another note: its task boxes can't be ticked from here
		blockEl.querySelectorAll<HTMLInputElement>("input[type=checkbox]").forEach(box => {
			box.disabled = true;
		});

		blockEl.addEventListener("click", (evt) => {
			const target = evt.target as HTMLElement;
			const link = target.closest<HTMLElement>("a");
			if (link?.hasClass("internal-link")) {
				evt.preventDefault();
				const href = link.getAttribute("data-href");
				if (href) void app.workspace.openLinkText(href, file.path, Keymap.isModEvent(evt));
				return;
			}
			// Other links (web addresses) open the way they always do
			if (link) return;
			evt.preventDefault();
			void app.workspace.getLeaf(Keymap.isModEvent(evt)).openFile(file, {eState: {line}});
		});

		// Measured once it has been laid out
		window.requestAnimationFrame(() => {
			if (!blockEl.isConnected || blockEl.scrollHeight <= CLIP_HEIGHT * 1.25) return;
			blockEl.addClass("is-clipped");
			blockEl.style.setProperty("--emily-elsewhere-clip", `${CLIP_HEIGHT}px`);
			// Under the block rather than in it, so it never sits on the text
			const more = blockEl.doc.createElement("button");
			more.addClass("emily-elsewhere-more");
			more.setText("Show more");
			blockEl.after(more);
			more.addEventListener("click", (evt) => {
				evt.preventDefault();
				evt.stopPropagation();
				const clip = !blockEl.hasClass("is-clipped");
				blockEl.toggleClass("is-clipped", clip);
				more.setText(clip ? "Show more" : "Show less");
			});
		});
	}

	/** Empty a section; `remove` also takes its element out of the page. */
	clear(host: HTMLElement, remove: boolean): void {
		this.drawn.get(host)?.component.unload();
		this.drawn.delete(host);
		host.empty();
		if (remove) host.remove();
	}

	/** The blocks in other notes that link to the daily note `target`. */
	async collect(target: TFile): Promise<ElsewhereSource[]> {
		const {app, settings} = this.plugin;
		const dateKey = dailyNotePathToDateKey(app, settings, target.path);
		if (!dateKey) return [];
		const format = dailyBasenameFormat(getDailyNotesConfig(app, settings).format);

		const sources: ElsewhereSource[] = [];
		const resolved = app.metadataCache.resolvedLinks;
		for (const path in resolved) {
			if (path === target.path || !resolved[path]?.[target.path]) continue;
			const file = app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile) || file.extension !== "md") continue;
			if (startsWithDailyDate(file.basename, format)) continue;
			const cache = app.metadataCache.getFileCache(file);
			if (!cache?.links?.length) continue;

			const lines = (await app.vault.cachedRead(file)).split("\n");
			// Links come in document order, so a block that contains a later one is seen first
			const blocks: ElsewhereBlock[] = [];
			let shownTo = -1;
			for (const link of cache.links) {
				if (app.metadataCache.getFirstLinkpathDest(getLinkpath(link.link), path) !== target) continue;
				const range = blockRange(cache, link.position.start.line);
				// A block inside one already shown would only repeat it
				if (!range || range.end <= shownTo) continue;
				const markdown = blockMarkdown(lines, range, format, dateKey);
				if (markdown.trim() === "") continue;
				blocks.push({line: range.start, markdown});
				shownTo = range.end;
			}
			if (blocks.length) sources.push({file, blocks});
		}
		return sources.sort((a, b) => a.file.basename.localeCompare(b.file.basename));
	}
}
