import {Prec, RangeSetBuilder} from "@codemirror/state";
import {Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate} from "@codemirror/view";

/**
 * Obsidian's editor styles a lone `[like this]` as a link, though it goes
 * nowhere. Mark each such span so styles.css can draw it as ordinary text.
 *
 * Left alone: `[[wikilinks]]`, `[text](url)`, `[text][ref]`, `[ref]: url`
 * definitions, footnotes `[^1]`, callout headers `[!note]`, and task boxes.
 */
const SINGLE_BRACKET_RE = /(?<![[\\\]])\[(?![[^!])([^[\]\n]+)\](?![[(:\]])/g;

const plainMark = Decoration.mark({class: "emily-plain-bracket"});

function buildDecorations(view: EditorView): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	for (const {from, to} of view.visibleRanges) {
		const text = view.state.doc.sliceString(from, to);
		SINGLE_BRACKET_RE.lastIndex = 0;
		let match: RegExpExecArray | null;
		while ((match = SINGLE_BRACKET_RE.exec(text)) !== null) {
			// A one-character box after a list marker is a task, not text
			if (match[1]!.length === 1 && /^\s*(?:[-*+]|\d+[.)])\s+$/.test(lineBefore(text, match.index))) continue;
			const start = from + match.index;
			builder.add(start, start + match[0].length, plainMark);
		}
	}
	return builder.finish();
}

function lineBefore(text: string, index: number): string {
	return text.slice(text.lastIndexOf("\n", index - 1) + 1, index);
}

/**
 * Highest precedence so this mark wraps Obsidian's link spans rather than
 * sitting inside them, letting the CSS reach the `.cm-link` children.
 */
export const plainBrackets = Prec.highest(
	ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;

			constructor(view: EditorView) {
				this.decorations = buildDecorations(view);
			}

			update(update: ViewUpdate) {
				if (update.docChanged || update.viewportChanged) {
					this.decorations = buildDecorations(update.view);
				}
			}
		},
		{decorations: (v) => v.decorations},
	),
);
