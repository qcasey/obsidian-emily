import {EditorView, Decoration, DecorationSet, ViewPlugin, ViewUpdate, WidgetType} from "@codemirror/view";
import {Prec} from "@codemirror/state";
import type {Range} from "@codemirror/state";
import {syntaxTree} from "@codemirror/language";
import {Keymap, editorInfoField, editorLivePreviewField, moment} from "obsidian";
import {dateStampLabel, dateStampTooltip, findDateLinks, lineTextStart, linkDateKey} from "./date-links";
import type {Moment} from "./daily-notes";

/**
 * Draws links to daily notes as quiet date chips ("Dec 21") instead of blue
 * ISO dates. A date at the start or end of a line's text stamps the line: it
 * is drawn at the right edge of the line's first row, wherever it was typed,
 * and a repeat of the same date is dropped. Nothing in the note changes, and
 * the raw link shows again while the cursor is on it.
 *
 * Also marks list lines whose text opens with an embed, so CSS can seat the
 * embed beside the bullet instead of under an empty row.
 */

export const STAMP_CLASS = "emily-date-stamp";
export const STAMP_ALIGNED_CLASS = "emily-date-stamp-aligned";
export const STAMP_DUPLICATE_CLASS = "emily-date-stamp-duplicate";
/** On a list line whose text, once its stamps are set aside, begins with an embed. */
const EMBED_FIRST_CLASS = "emily-embed-first";

export interface DateStampOptions {
	enabled: () => boolean;
	/** Draw line stamps at the right edge. */
	align: () => boolean;
	/** Filename part of the daily note format. */
	format: () => string;
}

class StampWidget extends WidgetType {
	constructor(
		private label: string,
		private tooltip: string,
		private target: string,
		private aligned: boolean,
	) {
		super();
	}

	eq(other: StampWidget): boolean {
		return other.label === this.label && other.tooltip === this.tooltip
			&& other.target === this.target && other.aligned === this.aligned;
	}

	toDOM(view: EditorView): HTMLElement {
		const el = document.createElement("a");
		el.className = this.aligned ? `${STAMP_CLASS} ${STAMP_ALIGNED_CLASS}` : STAMP_CLASS;
		el.textContent = this.label;
		el.setAttribute("aria-label", this.tooltip);
		// Keeps the tap from also moving the cursor, which would bring the keyboard up on a tablet
		el.addEventListener("mousedown", (evt) => evt.preventDefault());
		el.addEventListener("click", (evt) => {
			evt.preventDefault();
			const info = view.state.field(editorInfoField, false);
			if (!info?.app) return;
			void info.app.workspace.openLinkText(this.target, info.file?.path ?? "", Keymap.isModEvent(evt));
		});
		return el;
	}

	ignoreEvent(): boolean {
		return true;
	}
}

const hidden = Decoration.replace({});
const embedFirst = Decoration.line({class: EMBED_FIRST_CLASS});
const embedLast = Decoration.line({class: "emily-embed-last"});
// The space typed after an embed. An embedded note is a block, so that space would open
// the next row and push its text out of line
const afterEmbedSpace = Decoration.mark({class: "emily-after-embed-space"});
const EMBED_THEN_SPACE_RE = /!\[\[([^\]|#]*)[^\]]*\]\]( +)(?=\S)/g;
const ENDS_WITH_EMBED_RE = /!\[\[[^\]]*\]\]\s*$/;
const LIST_LINE_RE = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s/;

function buildDecorations(view: EditorView, options: DateStampOptions, today: Moment): DecorationSet {
	const ranges: Range<Decoration>[] = [];
	const {doc, selection} = view.state;
	const format = options.format();
	const chips = options.enabled();
	const align = options.align();
	const tree = syntaxTree(view.state);
	const touched = (from: number, to: number) =>
		view.hasFocus && selection.ranges.some(r => r.from <= to && r.to > from);

	for (const {from, to} of view.visibleRanges) {
		let pos = from;
		while (pos <= to) {
			const line = doc.lineAt(pos);
			const textStart = lineTextStart(line.text);
			// Where the line's text begins once its leading stamps are drawn elsewhere
			let lead = textStart;
			// And where it ends, short of its trailing stamps
			let tail = line.text.length;

			for (const link of chips ? findDateLinks(line.text, format, align) : []) {
				const linkFrom = line.from + link.from;
				const linkTo = line.from + link.to;
				// The raw link shows while the cursor is in it or right after it, as Obsidian's
				// own links do. Right before it doesn't count: that is where the cursor rests
				// in a note just opened, and where Home puts it on a line a date starts
				if (touched(linkFrom, linkTo)) continue;
				// Only where the editor reads it as a link too: not in code, math or comments
				if (!/internal-link/.test(tree.resolveInner(linkFrom + 2, 1).name)) continue;

				const hideFrom = line.from + link.hideFrom;
				const hideTo = line.from + link.hideTo;
				if (link.role !== "inline" && link.hideFrom === lead) lead = link.hideTo;
				if (link.role === "duplicate") {
					ranges.push(hidden.range(hideFrom, hideTo));
					continue;
				}
				const date = moment(link.dateKey, "YYYY-MM-DD");
				const widget = new StampWidget(
					dateStampLabel(date, today),
					dateStampTooltip(date, today),
					link.target,
					link.role === "stamp",
				);
				if (link.role === "stamp" && link.hideFrom > textStart) {
					// Typed after the text, but drawn before it: floated right from there it
					// lands on the first row, the same place a stamp typed first does
					ranges.push(hidden.range(hideFrom, hideTo));
					tail = Math.min(tail, link.hideFrom);
					ranges.push(Decoration.widget({widget, side: 1}).range(line.from + textStart));
				} else {
					ranges.push(Decoration.replace({widget}).range(hideFrom, hideTo));
				}
			}

			// An embed is a block, so after a bullet it starts a new row and leaves the
			// bullet on an empty one. Not while the line is being edited: its raw text shows then
			const editing = view.hasFocus && selection.ranges.some(r => r.from <= line.to && r.to >= line.from);
			if (!editing && line.text.includes("![[")) {
				EMBED_THEN_SPACE_RE.lastIndex = 0;
				for (let m; (m = EMBED_THEN_SPACE_RE.exec(line.text));) {
					// Pictures and other files sit in the row like a word; only notes are blocks
					if (/\.(?!md$)\w+$/i.test(m[1] ?? "")) continue;
					if (!/embed/.test(tree.resolveInner(line.from + m.index + 1, 1).name)) continue;
					const end = line.from + m.index + m[0].length;
					ranges.push(afterEmbedSpace.range(end - (m[2] ?? "").length, end));
				}
			}
			if (LIST_LINE_RE.test(line.text) && !editing) {
				if (line.text.startsWith("![[", lead)) ranges.push(embedFirst.range(line.from));
				// Likewise the row left empty after an embed that ends the item
				if (ENDS_WITH_EMBED_RE.test(line.text.slice(0, tail))) ranges.push(embedLast.range(line.from));
			}

			if (line.to >= doc.length) break;
			pos = line.to + 1;
		}
	}
	return Decoration.set(ranges, true);
}

export function dateStampsPlugin(options: DateStampOptions) {
	// Obsidian hides a link's brackets with replacements of its own, starting where
	// ours does. Whichever comes first swallows the other, so ours has to outrank it
	return Prec.highest(ViewPlugin.fromClass(
		class {
			decorations: DecorationSet = Decoration.none;
			private key = "";

			constructor(view: EditorView) {
				this.rebuild(view);
			}

			update(update: ViewUpdate) {
				const key = this.stateKey(update.view);
				if (update.docChanged || update.viewportChanged || update.selectionSet || update.focusChanged
					|| key !== this.key
					// The syntax tree fills in after the text does
					|| syntaxTree(update.startState) !== syntaxTree(update.state)) {
					this.rebuild(update.view);
				}
			}

			/** Everything outside the document that changes what is drawn. */
			private stateKey(view: EditorView): string {
				const live = view.state.field(editorLivePreviewField, false) ?? false;
				return [live, options.enabled(), options.align(), options.format(), moment().format("YYYY-MM-DD")].join("|");
			}

			private rebuild(view: EditorView): void {
				this.key = this.stateKey(view);
				const live = view.state.field(editorLivePreviewField, false) ?? false;
				this.decorations = live ? buildDecorations(view, options, moment().startOf("day")) : Decoration.none;
			}
		},
		{decorations: (v) => v.decorations},
	));
}

/** Is everything before `node` in its parent something a line's text can follow: a task box, a bullet, space, another stamp? */
function onlyFurnitureBefore(node: Node): boolean {
	for (let prev = node.previousSibling; prev; prev = prev.previousSibling) {
		if (!isFurniture(prev, false)) return false;
	}
	return true;
}

/** Is everything after `node` in its parent something that can follow a line's text: space, another stamp, a nested list? */
function onlyFurnitureAfter(node: Node): boolean {
	for (let next = node.nextSibling; next; next = next.nextSibling) {
		if (!isFurniture(next, true)) return false;
	}
	return true;
}

function isFurniture(node: Node, after: boolean): boolean {
	if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").trim() === "";
	if (!(node instanceof HTMLElement)) return true;
	if (node.hasClass(STAMP_CLASS)) return true;
	if (after) return node.matches("ul, ol");
	return node.matches("input, .list-bullet, .list-collapse-indicator, .collapse-indicator");
}

/** Does the block hold any text of its own besides date stamps? */
function hasOwnText(block: HTMLElement): boolean {
	for (const node of Array.from(block.childNodes)) {
		if (node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "") return true;
		if (node instanceof HTMLElement && !node.hasClass(STAMP_CLASS)
			&& !node.matches("ul, ol, input, .list-bullet, .list-collapse-indicator, .collapse-indicator")) return true;
	}
	return false;
}

/**
 * The same chips for rendered markdown (reading view, embeds, and anything
 * else drawn with the markdown renderer).
 */
export function stampRenderedLinks(el: HTMLElement, options: DateStampOptions): void {
	if (!options.enabled()) return;
	const format = options.format();
	const today = moment().startOf("day");
	const stamps: HTMLElement[] = [];

	el.querySelectorAll<HTMLElement>("a.internal-link").forEach(link => {
		const href = link.getAttribute("data-href") ?? "";
		if (!href || /[#^]/.test(href)) return;
		const dateKey = linkDateKey(href, format);
		if (!dateKey) return;
		// A link given its own display text keeps it
		const text = (link.textContent ?? "").trim();
		if (text !== href && text !== href.split("/").pop()) return;

		const date = moment(dateKey, "YYYY-MM-DD");
		link.addClass(STAMP_CLASS);
		link.dataset.emilyDate = dateKey;
		link.setText(dateStampLabel(date, today));
		link.setAttribute("aria-label", dateStampTooltip(date, today));
		stamps.push(link);
	});
	if (!options.align()) return;

	const seen = new Map<HTMLElement, Set<string>>();
	for (const link of stamps) {
		const block = link.parentElement;
		if (!block || !block.matches("p, li")) continue;
		if (!(onlyFurnitureBefore(link) || onlyFurnitureAfter(link)) || !hasOwnText(block)) continue;
		const dates = seen.get(block) ?? new Set<string>();
		seen.set(block, dates);
		const dateKey = link.dataset.emilyDate ?? "";
		const duplicate = dates.has(dateKey);
		link.addClass(duplicate ? STAMP_DUPLICATE_CLASS : STAMP_ALIGNED_CLASS);
		dates.add(dateKey);
		// Floated right from the front of the block it lands on the first row, wherever it was typed
		if (!duplicate && !onlyFurnitureBefore(link)) {
			let anchor: ChildNode | null = block.firstChild;
			while (anchor && anchor !== link && isFurniture(anchor, false)) anchor = anchor.nextSibling;
			if (anchor !== link) block.insertBefore(link, anchor);
		}
	}
}

/** Reading view: mark the embed a list item's text opens with, as the editor marks its line. */
export function markLeadingEmbeds(el: HTMLElement): void {
	el.querySelectorAll<HTMLElement>("li > .internal-embed").forEach(embed => {
		for (let node = embed.previousSibling; node; node = node.previousSibling) {
			if (node instanceof HTMLElement
				? !node.matches(`.list-bullet, .list-collapse-indicator, input, .${STAMP_CLASS}`)
				: (node.textContent ?? "").trim() !== "") return;
		}
		embed.addClass(EMBED_FIRST_CLASS);
	});
}
