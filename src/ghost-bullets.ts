import {EditorView, Decoration, DecorationSet, WidgetType} from "@codemirror/view";
import {EditorState, RangeSetBuilder, StateField} from "@codemirror/state";
import type {Text} from "@codemirror/state";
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
			const pos = view.posAtDOM(el);
			const prefix = this.prefix();
			view.dispatch({
				changes: {from: pos, insert: `${prefix}\n`},
				selection: {anchor: pos + prefix.length},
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
	const marker = line.querySelector<HTMLElement>(".task-list-item-checkbox, .list-bullet, .cm-formatting-list");
	if (!marker) return;
	const offset = marker.getBoundingClientRect().left - el.getBoundingClientRect().left;
	if (offset > 0) el.style.paddingInlineStart = `${offset}px`;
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
 * written until then. Live Preview only.
 *
 * Block widgets can't come from a view plugin, so this is a state field.
 */
export const ghostBulletsField = StateField.define<DecorationSet>({
	create: buildDecorations,
	update(decorations, tr) {
		const modeChanged = tr.startState.field(editorLivePreviewField, false) !== tr.state.field(editorLivePreviewField, false);
		if (tr.docChanged || modeChanged) return buildDecorations(tr.state);
		return decorations;
	},
	provide: (field) => EditorView.decorations.from(field),
});
