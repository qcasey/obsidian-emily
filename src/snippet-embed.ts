import {EditorView, ViewUpdate} from "@codemirror/view";
import type {ChangeSpec, Extension, Text} from "@codemirror/state";

/** The alias that styles.css turns into a one-line snippet. */
const SNIPPET_ALIAS = "...";

/** `!![[target]]` with no alias of its own. */
const SHORTHAND = /!!\[\[([^[\]|]+)\]\]/g;

/**
 * Typing shorthand for snippet embeds: `!![[note#^block]]` is rewritten to
 * `![[note#^block|...]]` once the cursor is out of the brackets, whether the
 * link was typed by hand or picked from the suggester. Only the lines the
 * cursor is on or has just left are looked at, so opening a note never edits it.
 */
export function snippetEmbedShorthand(): Extension {
	return EditorView.updateListener.of((update: ViewUpdate) => {
		if (!update.docChanged && !update.selectionSet) return;
		if (update.view.composing) return;
		// Undoing the rewrite must not trigger it again
		if (update.transactions.some((tr) => tr.isUserEvent("undo") || tr.isUserEvent("redo"))) return;

		const {state} = update;
		const head = state.selection.main.head;
		const lines = new Set([
			state.doc.lineAt(head).number,
			state.doc.lineAt(update.changes.mapPos(update.startState.selection.main.head)).number,
		]);

		const changes: ChangeSpec[] = [];
		for (const number of lines) {
			const line = state.doc.line(number);
			if (!line.text.includes("!![[") || inFencedCode(state.doc, number)) continue;
			for (const match of line.text.matchAll(SHORTHAND)) {
				const from = line.from + match.index;
				const to = from + match[0].length;
				if (head > from && head < to) continue; // still being typed
				if (inInlineCode(line.text, match.index)) continue;
				changes.push({from, to: from + 1}, {from: to - 2, insert: `|${SNIPPET_ALIAS}`});
			}
		}
		if (changes.length) update.view.dispatch({changes});
	});
}

/** Whether the line sits inside a ``` or ~~~ block. Only run for lines that hold the shorthand. */
function inFencedCode(doc: Text, lineNumber: number): boolean {
	let fence: string | null = null;
	for (let n = 1; n < lineNumber; n++) {
		const marker = /^\s*(`{3,}|~{3,})/.exec(doc.line(n).text)?.[1];
		if (!marker) continue;
		if (fence === null) fence = marker;
		else if (marker.startsWith(fence)) fence = null;
	}
	return fence !== null;
}

/** Whether an odd number of backticks comes before `index`, i.e. it's inside `inline code`. */
function inInlineCode(text: string, index: number): boolean {
	return (text.slice(0, index).split("`").length - 1) % 2 === 1;
}
