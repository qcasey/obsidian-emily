import {Editor, MarkdownView, Plugin, WorkspaceLeaf, debounce, moment} from "obsidian";
import type {EditorPosition, MarkdownFileInfo} from "obsidian";
import {DEFAULT_SETTINGS} from "./types";
import type {EmilySettings} from "./types";
import {EmilySettingTab} from "./settings";
import {TrackingView, VIEW_TYPE_EMILY} from "./view";
import {JournalView, VIEW_TYPE_JOURNAL} from "./journal-view";
import {PlacesView, VIEW_TYPE_PLACES} from "./places-view";
import {PlaceLogImporter} from "./place-import";
import {renderEmbed} from "./embed";
import {DataService} from "./data-service";
import {FrequencyLinkSort} from "./suggest";
import {feelingsHighlightPlugin} from "./feelings-highlight";
import {toggleFeelingBraces} from "./feelings-braces";
import {timestampLinesPlugin} from "./timestamp-lines";
import {snippetEmbedShorthand} from "./snippet-embed";
import {ghostBullets} from "./ghost-bullets";
import {collapseCompleted} from "./collapse-completed";
import {patchFoldManager} from "./fold-properties";
import {dailyNotePathToDateKey, getDailyNotesConfig} from "./daily-notes";
import {registerEmilyUriHandler} from "./uri";
import {registerDailyPlaceholderFill} from "./fill-daily-placeholders";
import {TodoistService} from "./todoist/service";
import {GitignoreMenu} from "./gitignore";
import {RelativeTitles} from "./relative-title";
import {ImageRenamer} from "./image-rename";
import {QuickLogModal} from "./quick-log/modal";
import {insertDateTrigger, insertTimestampLink} from "./timestamp-insert";
import {dateStampsPlugin, markLeadingEmbeds, stampRenderedLinks} from "./date-stamps";
import type {DateStampOptions} from "./date-stamps";
import {dailyBasenameFormat} from "./date-links";
import {WrittenElsewhere} from "./written-elsewhere";
import {NavButtons} from "./nav-buttons";
import {showCalloutStyleMenu} from "./callout-style";
import {registerMenuFitting} from "./menu-position";
import {NumberEntry} from "./number-entry";
import {READY_CLASS, startupSnippetWriter, writeStartupSnippet} from "./startup-snippet";

export default class EmilyPlugin extends Plugin {
	settings: EmilySettings;
	todoist: TodoistService;
	relativeTitles: RelativeTitles;
	placeLog: PlaceLogImporter;
	writtenElsewhere: WrittenElsewhere;
	navButtons: NavButtons;
	readonly numberEntry = new NumberEntry();
	private journalRibbonEl: HTMLElement | null = null;
	private originalDailyNotesCallback: (() => unknown) | null = null;
	private freqSort: FrequencyLinkSort | null = null;
	private writeStartupSnippet: () => void = () => {};

	async onload() {
		await this.loadSettings();
		this.applyTimestampStyles();
		// Hands styling over from the startup snippet, which only applies before this class is set
		document.body.addClass(READY_CLASS);
		this.writeStartupSnippet = startupSnippetWriter(this.app, () => this.settings);
		this.todoist = new TodoistService(this);
		// Patched before the workspace is restored so notes reopened at startup load folded too
		this.register(patchFoldManager(this.app, () => this.settings.foldPropertiesByDefault));

		this.registerView(VIEW_TYPE_EMILY, (leaf) => new TrackingView(leaf, this));
		this.registerView(VIEW_TYPE_JOURNAL, (leaf) => new JournalView(leaf, this));
		this.registerView(VIEW_TYPE_PLACES, (leaf) => new PlacesView(leaf, this));

		this.registerEditorExtension(
			feelingsHighlightPlugin(() => this.settings.feelingsHighlight),
		);
		this.registerEditorExtension(
			timestampLinesPlugin(
				() => getDailyNotesConfig(this.app, this.settings).folder,
				() => this.settings.timestampTwelveHour,
			),
		);

		const dateStamps: DateStampOptions = {
			enabled: () => this.settings.dateStamps,
			align: () => this.settings.dateStampsAlign,
			format: () => dailyBasenameFormat(getDailyNotesConfig(this.app, this.settings).format),
		};
		this.registerEditorExtension(dateStampsPlugin(dateStamps));
		this.registerMarkdownPostProcessor((el) => {
			stampRenderedLinks(el, dateStamps);
			markLeadingEmbeds(el);
		});

		this.registerEditorExtension(snippetEmbedShorthand());
		this.registerEditorExtension(ghostBullets);
		this.registerEditorExtension(collapseCompleted);
		registerMenuFitting(this);

		this.addRibbonIcon("line-chart", "Open Emily tracker", () => {
			this.activateView();
		});

		this.addRibbonIcon("map-pin", "Open places", () => {
			void this.activatePlacesView();
		});

		this.updateJournalRibbon();

		this.addCommand({
			id: "open-tracking-chart",
			name: "Open tracking chart",
			callback: () => this.activateView(),
		});

		this.addCommand({
			id: "open-places",
			name: "Open places",
			icon: "map-pin",
			callback: () => void this.activatePlacesView(),
		});

		this.addCommand({
			id: "import-places-log",
			name: "Import places from log file",
			icon: "map-pin-plus",
			callback: () => void this.placeLog.run(true),
		});

		this.addCommand({
			id: "open-infinite-journal",
			name: "Open infinite journal",
			icon: "book-open",
			checkCallback: (checking) => {
				if (!this.settings.infiniteJournal) return false;
				if (!checking) void this.activateJournalView();
				return true;
			},
		});

		this.addCommand({
			id: "insert-timestamp-link",
			name: "Insert timestamp and link",
			icon: "clock",
			editorCallback: (editor: Editor, ctx: MarkdownView | MarkdownFileInfo) => {
				if (this.insertDateTriggerInstead(editor, ctx)) return;
				insertTimestampLink(editor, this.settings);
			},
		});

		this.addCommand({
			id: "insert-timestamp-link-number",
			name: "Insert timestamp and link, then a number",
			icon: "clock-9",
			editorCallback: (editor: Editor, ctx: MarkdownView | MarkdownFileInfo) => {
				if (this.insertDateTriggerInstead(editor, ctx)) return;
				insertTimestampLink(editor, this.settings);
				// Once a link is picked, the value is typed on the number keyboard
				this.numberEntry.arm(editor);
			},
		});

		this.addCommand({
			id: "quick-log",
			name: "Quick log",
			icon: "list-plus",
			callback: () => this.openQuickLog(),
		});

		this.addCommand({
			id: "show-feelings-wheel",
			name: "Show feelings wheel",
			icon: "heart",
			editorCallback: (editor: Editor) => {
				// Selected text gets braced in place; the wheel is for a bare cursor
				if (toggleFeelingBraces(editor)) return;
				void this.openFeelingsWheel(editor);
			},
		});

		this.addCommand({
			id: "set-callout-style",
			name: "Set callout style",
			icon: "quote",
			editorCallback: (editor: Editor) => showCalloutStyleMenu(this.app, editor),
		});

		this.addCommand({
			id: "select-log-line",
			name: "Select log line",
			icon: "text-select",
			editorCallback: (editor: Editor) => {
				const timeRe = /\d{2}:\d{2}/;
				const cursorLine = editor.getCursor().line;
				const lineCount = editor.lineCount();

				// Search upward (inclusive) for the first timestamp
				let startLine = -1;
				for (let i = cursorLine; i >= 0; i--) {
					if (timeRe.test(editor.getLine(i))) {
						startLine = i;
						break;
					}
				}
				if (startLine === -1) return;

				// Search forward from the line after startLine for the next timestamp
				let endLine = lineCount - 1;
				for (let i = startLine + 1; i < lineCount; i++) {
					if (timeRe.test(editor.getLine(i))) {
						endLine = i - 1;
						break;
					}
				}

				// Trim trailing empty lines
				while (endLine > startLine && editor.getLine(endLine).trim() === "") {
					endLine--;
				}

				const lastLineText = editor.getLine(endLine);
				editor.setSelection(
					{line: startLine, ch: 0},
					{line: endLine, ch: lastLineText.length},
				);
			},
		});

		this.addCommand({
			id: "refresh-todoist-export",
			name: "Refresh Todoist completed tasks for this day",
			icon: "refresh-cw",
			checkCallback: (checking) => {
				if (!this.todoist.enabled) return false;
				if (!checking) void this.todoist.refreshDay(this.activeDateKey(), true);
				return true;
			},
		});

		this.addCommand({
			id: "export-csv",
			name: "Export current view as CSV",
			checkCallback: (checking) => {
				const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_EMILY);
				if (leaves.length > 0) {
					if (!checking) {
						(leaves[0]?.view as TrackingView).exportCsv();
					}
					return true;
				}
				return false;
			},
		});

		this.addSettingTab(new EmilySettingTab(this.app, this));
		registerEmilyUriHandler(this);
		this.placeLog = new PlaceLogImporter(this);
		this.placeLog.register();
		new GitignoreMenu(this).register();
		this.relativeTitles = new RelativeTitles(this);
		this.relativeTitles.register();
		this.writtenElsewhere = new WrittenElsewhere(this);
		this.writtenElsewhere.register();
		this.navButtons = new NavButtons(this);
		this.navButtons.register();
		new ImageRenamer(this).register();
		registerDailyPlaceholderFill(this);

		this.freqSort = new FrequencyLinkSort(this.app, this);
		const freqSort = this.freqSort;
		this.register(() => freqSort.unpatch());
		// Patch after layout is ready so the native suggest is registered
		this.app.workspace.onLayoutReady(() => {
			freqSort.patchNativeSuggest();
			this.patchDailyNotesCommand();
			void writeStartupSnippet(this.app, this.settings);
		});
		this.registerEvent(
			this.app.metadataCache.on("resolved", () => {
				freqSort.rebuildFrequencyCache();
			})
		);

		this.registerMarkdownCodeBlockProcessor("emily", (source, el, ctx) => {
			renderEmbed(source, el, this.app, this.settings);
		});

		// Refresh a day's Todoist export when that day's note is opened
		this.registerEvent(
			this.app.workspace.on("file-open", (file) => {
				if (!file) return;
				const dateKey = dailyNotePathToDateKey(this.app, this.settings, file.path);
				if (dateKey) void this.todoist.refreshDay(dateKey);
			})
		);

		// Auto-embed on daily notes
		const dataService = new DataService(this.app, this.settings);
		this.registerEvent(
			this.app.workspace.on("file-open", debounce((file) => {
				if (!this.settings.autoEmbed || !file) return;
				if (!dataService.isDailyNote(file.path)) return;
				this.injectAutoEmbed(file.path);
			}, 300, true))
		);

		// Also re-inject when switching between edit/preview
		this.registerEvent(
			this.app.workspace.on("layout-change", debounce(() => {
				if (!this.settings.autoEmbed) return;
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (!view?.file) return;
				if (!dataService.isDailyNote(view.file.path)) return;
				this.injectAutoEmbed(view.file.path);
			}, 500, true))
		);
	}

	/**
	 * Open the feelings wheel over the current view, inserting the chosen
	 * emotions at `at`, or at the cursor when no position is given. Callers
	 * that know where the emotions belong should say so: the wheel is up for
	 * as long as it takes to choose, and the cursor can move meanwhile.
	 * `onFinish` runs once the overlay is on its way out, whether emotions
	 * were inserted or it was dismissed.
	 */
	async openFeelingsWheel(editor: Editor, options: {at?: EditorPosition; onFinish?: () => void} = {}): Promise<void> {
		const {at, onFinish} = options;
		// Loaded on first use so the wheel's code isn't evaluated at startup
		const {FeelingsOverlay} = await import("./feelings-overlay");
		const overlay = new FeelingsOverlay(
			editor,
			(emotions) => {
				const joined = emotions.join(", ");
				const raw = this.settings.insertBetweenBraces ? `{${joined}}` : joined;
				const cursor = at ?? editor.getCursor();
				const line = editor.getLine(cursor.line);
				const charBefore = cursor.ch > 0 ? line[cursor.ch - 1] : undefined;
				const needsSpace = charBefore !== undefined && charBefore !== " " && charBefore !== "\t";
				const text = needsSpace ? ` ${raw}` : raw;
				editor.replaceRange(text, cursor);
				const newCh = cursor.ch + text.length;
				editor.setCursor({line: cursor.line, ch: newCh});
				onFinish?.();
			},
			() => onFinish?.(),
			this.settings.feelingsWheelZoom,
			this.settings.feelingsWheel3d,
			{
				k: this.settings.rolodexK,
				floor: this.settings.rolodexFloor,
				peak: this.settings.rolodexPeak,
				resolution: this.settings.rolodexResolution,
				snap: this.settings.rolodexSnap,
				fontScale: this.settings.rolodexFontScale,
				fontCeiling: this.settings.rolodexFontCeiling,
				weightScale: this.settings.rolodexWeightScale,
			},
			{
				snap: this.settings.feelingsWheelSnap,
				friction: this.settings.feelingsWheelFriction,
				reach: this.settings.feelingsWheelReach,
			},
			this.settings.showWheelSettingsIcon
				? () => {
					// @ts-expect-error — Obsidian internal API
					this.app.setting.open();
					// @ts-expect-error — Obsidian internal API
					this.app.setting.openTabById("emily");
				}
				: undefined,
		);
		overlay.open();
	}

	/**
	 * Outside a daily note a log timestamp has no place, so the timestamp
	 * commands type the date picker's trigger there instead. True when that
	 * was done. An editor with no file is treated as the log.
	 */
	private insertDateTriggerInstead(editor: Editor, ctx: MarkdownView | MarkdownFileInfo): boolean {
		const trigger = this.settings.timestampElsewhereTrigger;
		const path = ctx.file?.path;
		if (!trigger || !path || dailyNotePathToDateKey(this.app, this.settings, path) !== null) return false;
		insertDateTrigger(editor, trigger);
		return true;
	}

	/** Redraw date chips everywhere after their settings change. */
	refreshDateStamps(): void {
		// Nudges every open editor so the decorations rebuild without a keystroke
		this.app.workspace.updateOptions();
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			if (leaf.view instanceof MarkdownView) leaf.view.previewMode.rerender(true);
		}
		this.writtenElsewhere.redrawAll();
	}

	/** Open the quick log, starting on the number pad when `topic` is given. */
	openQuickLog(topic: string | null = null): void {
		new QuickLogModal(this.app, this, topic?.trim() || null).open();
	}

	/** "YYYY-MM-DD" of the daily note in the active view, or today. */
	private activeDateKey(): string {
		const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
		const fromFile = file ? dailyNotePathToDateKey(this.app, this.settings, file.path) : null;
		return fromFile ?? moment().format("YYYY-MM-DD");
	}

	private injectAutoEmbed(filePath: string): void {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!view?.file || view.file.path !== filePath) return;

		const contentEl = view.contentEl;
		// Don't double-inject
		if (contentEl.querySelector(".emily-auto-embed")) return;

		const topics = this.settings.autoEmbedTopics
			? `topics: ${this.settings.autoEmbedTopics}`
			: "";

		const container = contentEl.createEl("div", {cls: "emily-auto-embed emily-embed"});
		container.style.position = "relative";
		renderEmbed(`days: 1\n${topics}\nlegend: true`, container, this.app, this.settings);
	}

	onunload() {
		this.numberEntry.cancel();
		document.body.style.removeProperty("--emily-timestamp-gap");
		document.body.removeClass("emily-timestamp-mono");
		document.body.removeClass("emily-timestamp-muted");
		document.body.removeClass("emily-tidy-embeds");
		document.body.removeClass(READY_CLASS);
		// Restore the core daily-notes command callback
		if (this.originalDailyNotesCallback) {
			const cmd = this.getDailyNotesCommand();
			if (cmd) cmd.callback = this.originalDailyNotesCallback;
			this.originalDailyNotesCallback = null;
		}
	}

	private getDailyNotesCommand(): {callback?: () => unknown} | undefined {
		const internals = this.app as unknown as {
			commands?: {commands?: Record<string, {callback?: () => unknown} | undefined>};
		};
		return internals.commands?.commands?.["daily-notes"];
	}

	/**
	 * Wrap the core "Open today's daily note" command so it opens the
	 * infinite journal instead when that setting is enabled. The wrapper
	 * checks settings at call time, so toggling needs no re-patch.
	 */
	private patchDailyNotesCommand(): void {
		const cmd = this.getDailyNotesCommand();
		if (!cmd?.callback || this.originalDailyNotesCallback) return;
		this.originalDailyNotesCallback = cmd.callback;
		cmd.callback = () => {
			if (this.settings.infiniteJournal && this.settings.journalReplaceDailyNote) {
				void this.activateJournalView();
			} else {
				this.originalDailyNotesCallback?.();
			}
		};
	}

	rebuildFrequencyCache(): void {
		this.freqSort?.rebuildFrequencyCache();
	}

	updateJournalRibbon(): void {
		if (this.settings.infiniteJournal && !this.journalRibbonEl) {
			this.journalRibbonEl = this.addRibbonIcon("book-open", "Open infinite journal", () => {
				void this.activateJournalView();
			});
		} else if (!this.settings.infiniteJournal && this.journalRibbonEl) {
			this.journalRibbonEl.remove();
			this.journalRibbonEl = null;
		}
	}

	refreshJournalViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_JOURNAL)) {
			(leaf.view as JournalView).refreshHeaders();
		}
	}

	async activateJournalView() {
		const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_JOURNAL);
		if (existing.length > 0) {
			const leaf = existing[0] as WorkspaceLeaf;
			await this.app.workspace.revealLeaf(leaf);
			(leaf.view as JournalView).scrollToToday();
			return;
		}

		const leaf = this.app.workspace.getLeaf("tab");
		await leaf.setViewState({type: VIEW_TYPE_JOURNAL, active: true});
		await this.app.workspace.revealLeaf(leaf);
	}

	async activatePlacesView() {
		const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_PLACES)[0];
		if (existing) {
			await this.app.workspace.revealLeaf(existing);
			return;
		}
		const leaf = this.app.workspace.getLeaf("tab");
		await leaf.setViewState({type: VIEW_TYPE_PLACES, active: true});
		await this.app.workspace.revealLeaf(leaf);
	}

	async activateView() {
		const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_EMILY);
		if (existing.length > 0) {
			this.app.workspace.revealLeaf(existing[0] as WorkspaceLeaf);
			return;
		}

		const leaf = this.app.workspace.getLeaf("tab");
		await leaf.setViewState({type: VIEW_TYPE_EMILY, active: true});
		this.app.workspace.revealLeaf(leaf);
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData() as Partial<EmilySettings>);
	}

	async saveSettings() {
		await this.saveData(this.settings);
		this.applyTimestampStyles();
		this.writeStartupSnippet();
	}

	/** Expose the settings that CSS acts on as classes and variables on the body element. */
	private applyTimestampStyles() {
		const gap = Math.max(0, this.settings.timestampLineGap || 0);
		document.body.style.setProperty("--emily-timestamp-gap", `${gap}em`);
		document.body.toggleClass("emily-timestamp-mono", this.settings.timestampMonospace);
		document.body.toggleClass("emily-timestamp-muted", this.settings.timestampMuted);
		document.body.toggleClass("emily-tidy-embeds", this.settings.tidyEmbeds);
	}
}
