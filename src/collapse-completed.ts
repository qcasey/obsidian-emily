import {EditorView, Decoration, DecorationSet, WidgetType} from "@codemirror/view";
import {EditorState, RangeSetBuilder, StateEffect, StateField} from "@codemirror/state";
import type {Extension, Text} from "@codemirror/state";
import {editorLivePreviewField} from "obsidian";
import {FENCE_RE, LIST_ITEM_RE, TASK_RE, bodyStartLine, frontmatterValue} from "./note-text";

/** Notes opt in with this property: how many completed tasks stay visible, or true for the default. */
export const COLLAPSE_COMPLETED_PROPERTY = "Collapse Completed";
const DEFAULT_VISIBLE = 5;
/** Folding away a single task would trade one line for another, so at least this many are hidden. */
const MIN_HIDDEN = 2;

/** How many completed tasks the note keeps visible, or null if it hasn't opted in. */
function visibleCount(doc: Text): number | null {
	const value = frontmatterValue(doc, COLLAPSE_COMPLETED_PROPERTY);
	if (value === undefined) return null;
	if (/^(true|yes)$/i.test(value)) return DEFAULT_VISIBLE;
	const n = Number(value);
	return Number.isInteger(n) && n >= 0 ? n : null;
}

/** A list's trailing run of completed tasks past the visible ones. */
interface Fold {
	/** Start of the list's first line, which identifies the list while it's expanded. */
	key: number;
	/** Start of the first hidden task's line. */
	from: number;
	/** End of the list's last line. */
	to: number;
	hidden: number;
}

function indentOf(text: string): number {
	return /^\s*/.exec(text)![0].length;
}

/**
 * Find each list's trailing run of completed tasks. A task's sub-items belong
 * to it, so only top-level items are counted, and the run has to reach the
 * end of the list: one open task below it and nothing folds.
 */
function findFolds(doc: Text, visible: number): Fold[] {
	const folds: Fold[] = [];
	let inFence = false;
	let n = bodyStartLine(doc);

	while (n <= doc.lines) {
		const text = doc.line(n).text;
		if (FENCE_RE.test(text)) inFence = !inFence;
		if (inFence || !LIST_ITEM_RE.test(text)) {
			n++;
			continue;
		}

		// A list: its items, plus anything indented under them, until a blank or outdented line
		const base = indentOf(text);
		const groups: {line: number; done: boolean}[] = [];
		let last = n;
		for (let m = n; m <= doc.lines; m++) {
			const lineText = doc.line(m).text;
			if (lineText.trim() === "" || FENCE_RE.test(lineText)) break;
			const indent = indentOf(lineText);
			const isItem = LIST_ITEM_RE.test(lineText);
			if (indent < base || (indent === base && !isItem)) break;
			if (isItem && indent === base) {
				const box = TASK_RE.exec(lineText)?.[1];
				groups.push({line: m, done: box !== undefined && box !== " "});
			}
			last = m;
		}

		let run = 0;
		while (run < groups.length && groups[groups.length - 1 - run]!.done) run++;
		const hidden = run - visible;
		if (hidden >= MIN_HIDDEN) {
			const first = groups[groups.length - hidden]!;
			folds.push({key: doc.line(n).from, from: doc.line(first.line).from, to: doc.line(last).to, hidden});
		}
		n = last + 1;
	}
	return folds;
}

/** Expands or collapses the list whose first line starts at this position. */
const toggleFold = StateEffect.define<number>();

/** Lists the reader has expanded, by the start of their first line. */
const expandedLists = StateField.define<readonly number[]>({
	create: () => [],
	update(keys, tr) {
		let next = tr.docChanged ? keys.map((k) => tr.changes.mapPos(k)) : keys;
		for (const effect of tr.effects) {
			if (!effect.is(toggleFold)) continue;
			next = next.includes(effect.value) ? next.filter((k) => k !== effect.value) : [...next, effect.value];
		}
		return next;
	},
});

class FoldRowWidget extends WidgetType {
	constructor(
		private readonly key: number,
		private readonly hidden: number,
		private readonly expanded: boolean,
	) {
		super();
	}

	eq(other: FoldRowWidget): boolean {
		return other.key === this.key && other.hidden === this.hidden && other.expanded === this.expanded;
	}

	toDOM(view: EditorView): HTMLElement {
		const el = document.createElement("div");
		el.className = "emily-fold-row";
		el.setAttribute("role", "button");
		el.toggleClass("is-expanded", this.expanded);
		const label = this.expanded ? `Hide ${this.hidden} completed` : `${this.hidden} more completed`;
		el.createSpan({cls: "emily-fold-label", text: label});
		el.addEventListener("mousedown", (e) => e.preventDefault());
		el.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			view.dispatch({effects: toggleFold.of(this.key)});
		});
		requestAnimationFrame(() => alignToList(el));
		return el;
	}

	ignoreEvent(): boolean {
		return true;
	}
}

/** Start the row's text where the list's markers are. */
function alignToList(el: HTMLElement) {
	const line = el.previousElementSibling ?? el.nextElementSibling;
	if (!(line instanceof HTMLElement)) return;
	const marker = line.querySelector<HTMLElement>(".task-list-item-checkbox, .list-bullet");
	if (!marker) return;
	const offset = marker.getBoundingClientRect().left - el.getBoundingClientRect().left;
	el.style.paddingInlineStart = `${Math.max(0, offset)}px`;
}

function buildDecorations(state: EditorState): DecorationSet {
	if (!state.field(editorLivePreviewField, false)) return Decoration.none;
	const visible = visibleCount(state.doc);
	if (visible === null) return Decoration.none;

	const expanded = state.field(expandedLists, false) ?? [];
	const selection = state.selection.main;
	const builder = new RangeSetBuilder<Decoration>();
	for (const fold of findFolds(state.doc, visible)) {
		// The cursor landing inside, from search or undo, shows the tasks rather than hiding where it is
		const cursorInside = selection.to >= fold.from && selection.from <= fold.to;
		if (expanded.includes(fold.key) || cursorInside) {
			const widget = new FoldRowWidget(fold.key, fold.hidden, true);
			builder.add(fold.to, fold.to, Decoration.widget({widget, block: true, side: 1}));
		} else {
			const widget = new FoldRowWidget(fold.key, fold.hidden, false);
			builder.add(fold.from, fold.to, Decoration.replace({widget, block: true}));
		}
	}
	return builder.finish();
}

/**
 * In notes with a `Collapse Completed` property, folds the completed tasks at
 * the end of each list past the first few into a "12 more completed" row that
 * expands them. Live Preview only; nothing in the note changes.
 *
 * Block decorations can't come from a view plugin, so this is a state field.
 */
const foldsField = StateField.define<DecorationSet>({
	create: buildDecorations,
	update(decorations, tr) {
		const modeChanged = tr.startState.field(editorLivePreviewField, false) !== tr.state.field(editorLivePreviewField, false);
		const toggled = tr.effects.some((e) => e.is(toggleFold));
		if (tr.docChanged || tr.selection || modeChanged || toggled) return buildDecorations(tr.state);
		return decorations;
	},
	provide: (field) => EditorView.decorations.from(field),
});

export const collapseCompleted: Extension = [expandedLists, foldsField];
