import type {Text} from "@codemirror/state";

/** Indent, marker (`-`, `*`, `+`, `1.`, `1)`), an optional task box, then the item's text. */
export const LIST_ITEM_RE = /^(\s*)([-*+]|\d+[.)])(?:\s+\[.\])?(?:\s+(.*))?$/;
/** A task item, capturing what's in its box. */
export const TASK_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[(.)\]/;
export const FENCE_RE = /^\s*(```|~~~)/;

/**
 * The raw value of a frontmatter property, read from the editor's text so it
 * reacts as it's typed (the metadata cache lags behind). The key's case is
 * ignored and it may be quoted. Undefined when the property isn't set.
 */
export function frontmatterValue(doc: Text, key: string): string | undefined {
	if (doc.lines < 2 || doc.line(1).text.trim() !== "---") return undefined;
	const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const re = new RegExp(`^["']?${escaped}["']?:\\s*(.*?)\\s*$`, "i");
	for (let n = 2; n <= doc.lines; n++) {
		const text = doc.line(n).text;
		if (text.trim() === "---") return undefined;
		const match = re.exec(text);
		if (match) return match[1];
	}
	return undefined;
}

/** First line after the frontmatter, so its YAML lists aren't mistaken for markdown ones. */
export function bodyStartLine(doc: Text): number {
	if (doc.line(1).text.trim() !== "---") return 1;
	for (let n = 2; n <= doc.lines; n++) {
		if (doc.line(n).text.trim() === "---") return n + 1;
	}
	return doc.lines + 1;
}
