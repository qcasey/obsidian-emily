import {App, Modal, Notice, moment, setIcon} from "obsidian";
import type EmilyPlugin from "../main";
import {recentTopics, topicUnit} from "./recent";
import type {RecentTopic} from "./recent";
import {appendLogLine, formatLogLine} from "./write";

/** Topics shown as buttons on the first step; the rest are a search away. */
const TOP_TOPICS = 9;
const PAD_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"];

/**
 * Log a tracked value without the keyboard: pick a topic, tap the value on a
 * number pad, optionally add a reason, and it's appended to today's log as
 * `HH:MM [[Topic]] value reason`. Opened with a topic, it starts on the pad.
 */
export class QuickLogModal extends Modal {
	/** Taken when the modal opens, so a slow reason doesn't shift the time. */
	private readonly time = moment().format("HH:mm");
	private topics: RecentTopic[] = [];
	private value = "";

	constructor(app: App, private plugin: EmilyPlugin, private topic: string | null = null) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("emily-quick-log");
		if (this.topic) {
			this.showPad(this.topic);
			// Fills in the unit and last value once the recent topics are read
			void this.loadTopics().then(() => { if (this.topic) this.showPad(this.topic, true); });
		} else {
			this.setTitle("Log");
			this.contentEl.createDiv({cls: "emily-ql-loading", text: "Loading topics…"});
			void this.loadTopics().then(() => this.showTopics());
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private async loadTopics(): Promise<void> {
		this.topics = await recentTopics(this.app, this.plugin.settings);
	}

	private showTopics(): void {
		this.topic = null;
		this.modalEl.onkeydown = null;
		this.titleEl.empty();
		this.setTitle("Log");
		const {contentEl} = this;
		contentEl.empty();

		const grid = contentEl.createDiv({cls: "emily-ql-topics"});
		const renderGrid = (filter: string) => {
			grid.empty();
			const q = filter.trim().toLowerCase();
			const matches = q
				? this.topics.filter(t => t.name.toLowerCase().includes(q))
				: this.topics.slice(0, TOP_TOPICS);
			for (const t of matches) {
				const btn = grid.createEl("button", {cls: "emily-ql-topic", text: t.name});
				btn.addEventListener("click", () => this.showPad(t.name));
			}
			const exact = this.topics.some(t => t.name.toLowerCase() === q);
			if (q && !exact) {
				const name = filter.trim();
				const btn = grid.createEl("button", {cls: "emily-ql-topic mod-new", text: `New: ${name}`});
				btn.addEventListener("click", () => this.showPad(name));
			}
			if (!grid.hasChildNodes()) grid.createDiv({cls: "emily-ql-empty", text: "Type a topic to log"});
		};

		// Not focused on open, so the keyboard stays down on mobile
		const search = contentEl.createEl("input", {
			cls: "emily-ql-search",
			attr: {type: "text", placeholder: "Other topic…", enterkeyhint: "go"},
		});
		search.addEventListener("input", () => renderGrid(search.value));
		search.addEventListener("keydown", (e) => {
			if (e.key !== "Enter") return;
			e.preventDefault();
			const first = grid.querySelector<HTMLButtonElement>(".emily-ql-topic");
			first?.click();
		});
		renderGrid("");
	}

	/** The number pad for `topic`. `keep` re-renders without clearing what's typed. */
	private showPad(topic: string, keep = false): void {
		this.topic = topic;
		const reasonBefore = keep ? this.contentEl.querySelector<HTMLInputElement>(".emily-ql-reason")?.value ?? "" : "";
		if (!keep) this.value = "";
		const recent = this.topics.find(t => t.name === topic);
		const unit = recent?.unit ?? topicUnit(this.app, topic);

		this.titleEl.empty();
		this.setTitle("");
		const title = this.titleEl.createDiv({cls: "emily-ql-title"});
		const back = title.createEl("button", {cls: "emily-ql-back clickable-icon", attr: {"aria-label": "Choose another topic"}});
		setIcon(back, "chevron-left");
		back.addEventListener("click", () => {
			if (this.topics.length === 0) void this.loadTopics().then(() => this.showTopics());
			else this.showTopics();
		});
		title.createSpan({text: topic});
		title.createSpan({cls: "emily-ql-time", text: this.time});

		const {contentEl} = this;
		contentEl.empty();

		const display = contentEl.createDiv({cls: "emily-ql-display"});
		const valueEl = display.createSpan({cls: "emily-ql-value"});
		if (unit) display.createSpan({cls: "emily-ql-unit", text: unit});

		const chips = contentEl.createDiv({cls: "emily-ql-chips"});
		if (recent) {
			const last = chips.createEl("button", {cls: "emily-ql-chip", text: `Last: ${recent.lastValue}${unit ? ` ${unit}` : ""}`});
			last.addEventListener("click", () => { this.value = String(recent.lastValue); update(); });
		}

		const pad = contentEl.createDiv({cls: "emily-ql-pad"});
		for (const key of PAD_KEYS) {
			const btn = pad.createEl("button", {cls: "emily-ql-key"});
			if (key === "back") {
				setIcon(btn, "delete");
				btn.setAttr("aria-label", "Delete");
			} else {
				btn.setText(key);
			}
			btn.addEventListener("click", () => this.press(key, update));
		}

		const reason = contentEl.createEl("input", {
			cls: "emily-ql-reason",
			attr: {type: "text", placeholder: "Reason (optional)", enterkeyhint: "done"},
		});
		reason.value = reasonBefore;
		reason.addEventListener("keydown", (e) => {
			if (e.key === "Enter") {
				e.preventDefault();
				void this.submit(reason.value);
			}
		});

		const logBtn = contentEl.createEl("button", {cls: "emily-ql-submit mod-cta", text: "Log"});
		logBtn.addEventListener("click", () => void this.submit(reason.value));

		const update = () => {
			valueEl.setText(this.value || "0");
			valueEl.toggleClass("is-empty", !this.value);
			logBtn.disabled = !this.value || this.value === "-";
		};
		update();

		// A hardware keyboard (desktop, iPad) can type the value straight in
		this.modalEl.onkeydown = (e: KeyboardEvent) => {
			if (e.target === reason || e.target instanceof HTMLInputElement) return;
			if (/^[0-9.]$/.test(e.key)) this.press(e.key, update);
			else if (e.key === "Backspace") this.press("back", update);
			else if (e.key === "Enter") void this.submit(reason.value);
			else return;
			e.preventDefault();
		};
	}

	private press(key: string, update: () => void): void {
		if (key === "back") this.value = this.value.slice(0, -1);
		else if (key === "." && this.value.includes(".")) return;
		else if (this.value.length < 8) this.value = key === "." && !this.value ? "0." : this.value + key;
		update();
	}

	private async submit(reason: string): Promise<void> {
		const value = this.value.replace(/\.$/, "");
		if (!this.topic || !value) return;
		const line = formatLogLine(this.time, this.topic, value, reason);
		try {
			await appendLogLine(this.app, this.plugin.settings, line);
			new Notice(`Logged ${this.topic} ${value}`);
			this.close();
		} catch (e) {
			console.error("Emily: quick log failed", e);
			new Notice(`Couldn't log: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
}
