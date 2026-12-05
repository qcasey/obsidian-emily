import {EditorView, Decoration, DecorationSet, WidgetType} from "@codemirror/view";
import {Annotation, ChangeSet, EditorState, RangeSetBuilder, StateField, Transaction} from "@codemirror/state";
import type {Extension, Text, TransactionSpec} from "@codemirror/state";
import {editorLivePreviewField} from "obsidian";

/** Notes opt in with this property set to true. */
export const GHOST_BULLETS_PROPERTY = "Infinite Lists";

/** The key may be quoted; case is ignored so "infinite lists" works too. */
const PROPERTY_RE = new RegExp(`^["']?${GHOST_BULLETS_PROPERTY}["']?:\\s*(true|yes)\\s*$`, "i");
/** Indent, marker (`-`, `*`, `+`, `1.`, `1)`), an optional task box, then the item's text. */
const LIST_ITEM_RE = /^(\s*)([-*+]|\d+[.)])(?:\s+\[.\])?(?:\s+(.*))?$/;
const TASK_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[.\]/;
const FENCE_RE = /^\s*(```|~~~)/;

/** Does the frontmatter set the opt-in property? Read from the text so it reacts as it's typed. */
function optedIn(doc: Text): boolean {
	if (doc.lines < 2 || doc.line(1).text.trim() !== "---") return false;
	for (let n = 2; n <= doc.lines; n++) {
		const text = doc.line(n).text;
		if (text.trim() === "---") return false;
		if (PROPERTY_RE.test(text)) return true;
	}
	return false;
}

/** Skip past the frontmatter so its YAML lists aren't mistaken for markdown ones. */
function bodyStartLine(doc: Text): number {
	if (doc.line(1).text.trim() !== "---") return 1;
	for (let n = 2; n <= doc.lines; n++) {
		if (doc.line(n).text.trim() === "---") return n + 1;
	}
	return doc.lines + 1;
}

/** Set on the transaction that turns an unused item back into a ghost. */
const ghostReturned = Annotation.define<boolean>();

/** Does this line hold a list item, and is anything typed after its marker? */
function itemText(text: string): string | null {
	const match = LIST_ITEM_RE.exec(text);
	return match ? (match[3] ?? "").trim() : null;
}

/**
 * The change that removes an empty item at the top of a list, so the list's
 * ghost shows in its place again. `pos` is any position on the item's line and
 * `head` is where the cursor is going: the item stays while the cursor is on it.
 *
 * Only an item a ghost could stand in for is removed: the first of its list,
 * with a real item under it, in a note that has opted in.
 */
function returnToGhost(state: EditorState, pos: number, head: number | null): ChangeSet | null {
	const doc = state.doc;
	const line = doc.lineAt(pos);
	if (head !== null && head >= line.from && head <= line.to) return null;
	if (itemText(line.text) !== "") return null;
	if (line.number > 1 && itemText(doc.line(line.number - 1).text) !== null) return null;
	if (line.number === doc.lines || !itemText(doc.line(line.number + 1).text)) return null;
	if (!state.field(editorLivePreviewField, false) || !optedIn(doc)) return null;
	return state.changes({from: line.from, to: line.to + 1});
}

/** Neither making nor removing the item is something to undo; only what's typed into it is. */
function returnSpec(changes: ChangeSet): TransactionSpec {
	return {changes, annotations: [ghostReturned.of(true), Transaction.addToHistory.of(false)]};
}

/** When the cursor moves off an empty item at the top of a list, remove it again. */
const returnOnLeave = EditorState.transactionFilter.of((tr) => {
	if (tr.docChanged || !tr.selection || tr.annotation(ghostReturned)) return tr;
	const changes = returnToGhost(tr.startState, tr.startState.selection.main.head, tr.newSelection.main.head);
	if (!changes) return tr;
	return [tr, {...returnSpec(changes), sequential: true}];
});

/** Leaving the editor altogether, such as for another note, counts as moving off it too. */
const returnOnBlur = EditorView.domEventHandlers({
	blur(_event, view) {
		const changes = returnToGhost(view.state, view.state.selection.main.head, null);
		if (changes) view.dispatch(returnSpec(changes));
	},
});

class GhostItemWidget extends WidgetType {
	constructor(
		private readonly indent: string,
		private readonly marker: string,
		private readonly task: boolean,
	) {
		super();
	}

	eq(other: GhostItemWidget): boolean {
		return other.indent === this.indent && other.marker === this.marker && other.task === this.task;
	}

	/** The new item's text before the cursor. */
	private prefix(): string {
		return `${this.indent}${this.marker} ${this.task ? "[ ] " : ""}`;
	}

	toDOM(view: EditorView): HTMLElement {
		const el = document.createElement("div");
		el.className = "emily-ghost-item";
		el.setAttribute("aria-label", this.task ? "New task" : "New item");
		if (this.task) {
			const box = el.createEl("input", {type: "checkbox", cls: "task-list-item-checkbox"});
			box.tabIndex = -1;
		} else if (/\d/.test(this.marker)) {
			el.createSpan({cls: "emily-ghost-number", text: this.marker});
		} else {
			el.createSpan({cls: "emily-ghost-dot"});
		}

		// Keep the editor's focus and selection where they are until the tap completes
		el.addEventListener("mousedown", (e) => e.preventDefault());
		el.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			let pos = view.posAtDOM(el);
			// An unused item from another ghost goes back first
			const previous = returnToGhost(view.state, view.state.selection.main.head, null);
			if (previous) {
				view.dispatch(returnSpec(previous));
				pos = previous.mapPos(pos);
			}
			const prefix = this.prefix();
			view.dispatch({
				changes: {from: pos, insert: `${prefix}\n`},
				selection: {anchor: pos + prefix.length},
				annotations: Transaction.addToHistory.of(false),
				userEvent: "input",
			});
			view.focus();
		});

		requestAnimationFrame(() => alignToNextItem(el));
		return el;
	}

	ignoreEvent(): boolean {
		return true;
	}
}

/** Line the ghost marker up with the marker of the list's first real item. */
function alignToNextItem(el: HTMLElement) {
	const line = el.nextElementSibling;
	if (!(line instanceof HTMLElement)) return;
	// The bullet itself, not the formatting span around it, which starts at the indent
	const marker = line.querySelector<HTMLElement>(".list-bullet")
		?? line.querySelector<HTMLElement>(".task-list-item-checkbox")
		?? line.querySelector<HTMLElement>(".cm-formatting-list");
	const ghost = el.firstElementChild;
	if (!marker || !(ghost instanceof HTMLElement)) return;
	const markerBox = marker.getBoundingClientRect();
	// The ghost's width is taken from the real marker rather than measured: the
	// plugin's stylesheet can load after this runs, leaving the ghost unsized.
	let width = markerBox.width;
	if (marker.classList.contains("list-bullet")) {
		// Obsidian draws the bullet's dot as ::after; copy its size so the two match
		const dot = getComputedStyle(marker, "::after");
		width = parseFloat(dot.width) || 5;
		ghost.style.width = `${width}px`;
		ghost.style.height = `${parseFloat(dot.height) || width}px`;
	}
	// Center on the marker, since the dot sits in the middle of the bullet's box
	const offset = markerBox.left + markerBox.width / 2 - width / 2 - el.getBoundingClientRect().left;
	el.style.paddingInlineStart = `${Math.max(0, offset)}px`;
}

function buildDecorations(state: EditorState): DecorationSet {
	if (!state.field(editorLivePreviewField, false)) return Decoration.none;
	const doc = state.doc;
	if (!optedIn(doc)) return Decoration.none;

	const builder = new RangeSetBuilder<Decoration>();
	let inFence = false;
	let prevIsItem = false;
	for (let n = bodyStartLine(doc); n <= doc.lines; n++) {
		const line = doc.line(n);
		if (FENCE_RE.test(line.text)) {
			inFence = !inFence;
			prevIsItem = false;
			continue;
		}
		if (inFence) continue;
		const match = LIST_ITEM_RE.exec(line.text);
		// A list starts where an item follows a line that isn't one
		if (match && !prevIsItem) {
			const [, indent = "", marker = "", rest = ""] = match;
			// An empty first item is already a place to type, such as one just made from the ghost
			if (rest.trim() !== "") {
				const widget = new GhostItemWidget(indent, marker, TASK_RE.test(line.text));
				builder.add(line.from, line.from, Decoration.widget({widget, block: true, side: -1}));
			}
		}
		prevIsItem = match !== null;
	}
	return builder.finish();
}

/**
 * In notes with `Infinite Lists: true`, shows a faded, empty item above the
 * first item of every list, matching the list's marker and whether it holds
 * tasks. Tapping it adds a real item there with the cursor in it. Nothing is
 * written until then, and if the cursor leaves an empty item at the top of a
 * list, the item is removed and the ghost shows again. Live Preview only.
 *
 * Block widgets can't come from a view plugin, so this is a state field.
 */
const ghostBulletsField = StateField.define<DecorationSet>({
	create: buildDecorations,
	update(decorations, tr) {
		const modeChanged = tr.startState.field(editorLivePreviewField, false) !== tr.state.field(editorLivePreviewField, false);
		if (tr.docChanged || modeChanged) return buildDecorations(tr.state);
		return decorations;
	},
	provide: (field) => EditorView.decorations.from(field),
});

export const ghostBullets: Extension = [ghostBulletsField, returnOnLeave, returnOnBlur];
