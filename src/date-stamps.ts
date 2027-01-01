import {EditorView, Decoration, DecorationSet, ViewPlugin, ViewUpdate, WidgetType} from "@codemirror/view";
import {Prec, RangeSetBuilder} from "@codemirror/state";
import {syntaxTree} from "@codemirror/language";
import {Keymap, editorInfoField, editorLivePreviewField, moment} from "obsidian";
import {dateStampLabel, dateStampTooltip, findDateLinks, linkDateKey} from "./date-links";
import type {Moment} from "./daily-notes";

/**
 * Draws links to daily notes as quiet date chips ("Dec 21") instead of blue
 * ISO dates. A date at the start or end of a line's text stamps the line: it
 * is drawn at the right edge, wherever it was typed, and a repeat of the same
 * date is dropped. Nothing in the note changes, and the raw link shows again
 * while the cursor is on it.
 */

export const STAMP_CLASS = "emily-date-stamp";
export const STAMP_ALIGNED_CLASS = "emily-date-stamp-aligned";
export const STAMP_DUPLICATE_CLASS = "emily-date-stamp-duplicate";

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

function buildDecorations(view: EditorView, options: DateStampOptions, today: Moment): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	const {doc, selection} = view.state;
	const format = options.format();
	const align = options.align();
	const tree = syntaxTree(view.state);

	for (const {from, to} of view.visibleRanges) {
		let pos = from;
		while (pos <= to) {
			const line = doc.lineAt(pos);
			for (const link of findDateLinks(line.text, format, align)) {
				const linkFrom = line.from + link.from;
				const linkTo = line.from + link.to;
				// The raw link shows while the cursor is in it or right after it, as Obsidian's
				// own links do. Right before it doesn't count: that is where the cursor rests
				// in a note just opened, and where Home puts it on a line a date starts
				if (view.hasFocus && selection.ranges.some(r => r.from <= linkTo && r.to > linkFrom)) continue;
				// Only where the editor reads it as a link too: not in code, math or comments
				if (!/internal-link/.test(tree.resolveInner(linkFrom + 2, 1).name)) continue;

				if (link.role === "duplicate") {
					builder.add(line.from + link.hideFrom, line.from + link.hideTo, hidden);
					continue;
				}
				const date = moment(link.dateKey, "YYYY-MM-DD");
				const widget = new StampWidget(
					dateStampLabel(date, today),
					dateStampTooltip(date, today),
					link.target,
					link.role === "stamp",
				);
				builder.add(line.from + link.hideFrom, line.from + link.hideTo, Decoration.replace({widget}));
			}
			if (line.to >= doc.length) break;
			pos = line.to + 1;
		}
	}
	return builder.finish();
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
				return [options.enabled() && live, options.align(), options.format(), moment().format("YYYY-MM-DD")].join("|");
			}

			private rebuild(view: EditorView): void {
				this.key = this.stateKey(view);
				const live = view.state.field(editorLivePreviewField, false) ?? false;
				this.decorations = options.enabled() && live
					? buildDecorations(view, options, moment().startOf("day"))
					: Decoration.none;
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
		link.addClass(dates.has(dateKey) ? STAMP_DUPLICATE_CLASS : STAMP_ALIGNED_CLASS);
		dates.add(dateKey);
	}
}
