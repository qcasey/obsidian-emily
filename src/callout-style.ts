import {App, Editor, Menu} from "obsidian";
import type {EditorView} from "@codemirror/view";

/** Obsidian's built-in callout types. */
/** Ordered to match the list menu, which follows the number row; the rest keep Obsidian's order. */
const CALLOUTS: {type: string; icon: string}[] = [
	{type: "example", icon: "list"},
	{type: "danger", icon: "zap"},
	{type: "tip", icon: "flame"},
	{type: "success", icon: "check"},
	{type: "quote", icon: "quote"},
	{type: "warning", icon: "alert-triangle"},
	{type: "question", icon: "help-circle"},
	{type: "note", icon: "pencil"},
	{type: "abstract", icon: "clipboard-list"},
	{type: "info", icon: "info"},
	{type: "todo", icon: "check-circle-2"},
	{type: "failure", icon: "x"},
	{type: "bug", icon: "bug"},
];

/**
 * Names for the List Callouts plugin's default markers, paired with the callout
 * type whose color is closest, so both menus speak the same language.
 */
const LIST_CALLOUT_NAMES: Record<string, {type: string; icon: string}> = {
	"@": {type: "tip", icon: "flame"},
	"$": {type: "success", icon: "check"},
	"?": {type: "question", icon: "help-circle"},
	"&": {type: "warning", icon: "alert-triangle"},
	"!": {type: "danger", icon: "zap"},
	"~": {type: "example", icon: "list"},
	"%": {type: "quote", icon: "quote"},
};

/** The List Callouts plugin's defaults, used when it isn't loaded. */
const DEFAULT_LIST_CALLOUTS: ListCallout[] = [
	{char: "&", color: "255, 214, 0"},
	{char: "?", color: "255, 145, 0"},
	{char: "!", color: "255, 23, 68"},
	{char: "~", color: "124, 77, 255"},
	{char: "@", color: "0, 184, 212"},
	{char: "$", color: "0, 200, 83"},
	{char: "%", color: "158, 158, 158"},
];

interface ListCallout {
	char: string;
	color: string;
}

/** Indent and marker, then an optional task box, of a list item. */
const LIST_PREFIX_RE = /^(\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?)/;
/** `> [!type]` with an optional fold sign, at the start of a callout's first line. */
const CALLOUT_HEADER_RE = /^(\s*>\s*\[!)([^\]]*)(\][+-]?)/;

function capitalize(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/** List markers in the order they sit on the keyboard's number row; any others follow. */
const NUMBER_ROW_ORDER = "~!@$%&";

function byNumberRow(callouts: ListCallout[]): ListCallout[] {
	const rank = (c: ListCallout) => {
		const i = NUMBER_ROW_ORDER.indexOf(c.char);
		return i === -1 ? NUMBER_ROW_ORDER.length : i;
	};
	// Stable sort, so markers off the number row keep the plugin's order
	return [...callouts].sort((a, b) => rank(a) - rank(b));
}

/** The markers the List Callouts plugin is set up with, custom ones included. */
function listCallouts(app: App): ListCallout[] {
	const plugin = (app as App & {plugins?: {plugins?: Record<string, {settings?: unknown}>}})
		.plugins?.plugins?.["obsidian-list-callouts"];
	const settings = plugin?.settings;
	if (!Array.isArray(settings)) return DEFAULT_LIST_CALLOUTS;
	const valid = (settings as unknown[]).filter((s): s is ListCallout => {
		const entry = s as Partial<ListCallout> | null;
		return typeof entry?.char === "string" && entry.char !== "" && typeof entry.color === "string";
	});
	return valid.length ? valid : DEFAULT_LIST_CALLOUTS;
}

/**
 * The color the theme gives each callout type, read off a hidden sample
 * callout so themes and snippets that recolor callouts are followed. Themes
 * store it either as a color or as bare "r, g, b" numbers.
 */
function calloutColors(types: string[]): Map<string, string> {
	const colors = new Map<string, string>();
	const probe = document.body.createDiv({cls: "callout emily-callout-probe"});
	for (const type of types) {
		probe.setAttribute("data-callout", type);
		const value = getComputedStyle(probe).getPropertyValue("--callout-color").trim();
		if (value) colors.set(type, /^\d/.test(value) ? `rgb(${value})` : value);
	}
	probe.remove();
	return colors;
}

/** Color an item's icon, the way the callout or list callout itself is colored. */
function tint(item: unknown, color: string) {
	const dom = (item as {dom?: HTMLElement}).dom;
	const icon = dom?.querySelector<HTMLElement>(".menu-item-icon");
	if (icon) icon.style.color = color;
}

/** Where to open the menu: under the cursor, or the middle of the screen if that's unknown. */
function menuPosition(editor: Editor): {x: number; y: number} {
	const cm = (editor as Editor & {cm?: EditorView}).cm;
	const coords = cm?.coordsAtPos(cm.state.selection.main.head);
	if (coords) return {x: coords.left, y: coords.bottom};
	return {x: window.innerWidth / 2, y: window.innerHeight / 2};
}

/** Add, change or remove the list callout marker on a list item. */
function setListCallout(editor: Editor, line: number, prefixLength: number, chars: string[], char: string | null) {
	const text = editor.getLine(line);
	const rest = text.slice(prefixLength);
	const current = chars.find((c) => rest.startsWith(`${c} `) || rest === c);
	const removeLength = current ? Math.min(rest.length, current.length + 1) : 0;
	const insert = char ? `${char} ` : "";
	editor.replaceRange(insert, {line, ch: prefixLength}, {line, ch: prefixLength + removeLength});
	const cursor = editor.getCursor();
	if (cursor.line === line && cursor.ch <= prefixLength + removeLength) {
		editor.setCursor({line, ch: prefixLength + insert.length});
	}
}

/**
 * Turn the selected lines into a callout of `type`, or change the type if the
 * cursor's line already starts one. A single line becomes the callout's title;
 * several become its body.
 */
function setCallout(editor: Editor, type: string) {
	const from = editor.getCursor("from");
	const to = editor.getCursor("to");
	const first = editor.getLine(from.line);

	const header = CALLOUT_HEADER_RE.exec(first);
	if (header) {
		const start = header[1]!.length;
		editor.replaceRange(type, {line: from.line, ch: start}, {line: from.line, ch: start + header[2]!.length});
		return;
	}

	if (from.line === to.line) {
		const prefix = `> [!${type}] `;
		editor.replaceRange(prefix, {line: from.line, ch: 0});
		editor.setCursor({line: from.line, ch: prefix.length + first.length});
		return;
	}

	const lines: string[] = [];
	for (let n = from.line; n <= to.line; n++) lines.push(`> ${editor.getLine(n)}`);
	const end = {line: to.line, ch: editor.getLine(to.line).length};
	editor.replaceRange(`> [!${type}]\n${lines.join("\n")}`, {line: from.line, ch: 0}, end);
}

/**
 * Like the Heading button: shows the callout types, colored, and applies the
 * one picked. Inside a list item it offers the List Callouts plugin's markers
 * under the same names instead, and puts the marker at the front of the item.
 */
export function showCalloutStyleMenu(app: App, editor: Editor) {
	const menu = new Menu();
	const cursor = editor.getCursor();
	const listPrefix = LIST_PREFIX_RE.exec(editor.getLine(cursor.line));

	if (listPrefix) {
		const callouts = byNumberRow(listCallouts(app));
		const chars = callouts.map((c) => c.char);
		const prefixLength = listPrefix[1]!.length;
		for (const callout of callouts) {
			const named = LIST_CALLOUT_NAMES[callout.char];
			menu.addItem((item) => {
				item.setTitle(named ? `${capitalize(named.type)}  ${callout.char}` : callout.char)
					.setIcon(named?.icon ?? "circle")
					.onClick(() => setListCallout(editor, cursor.line, prefixLength, chars, callout.char));
				tint(item, `rgb(${callout.color})`);
			});
		}
		menu.addSeparator();
		menu.addItem((item) => item
			.setTitle("None")
			.setIcon("eraser")
			.onClick(() => setListCallout(editor, cursor.line, prefixLength, chars, null)));
	} else {
		const colors = calloutColors(CALLOUTS.map((c) => c.type));
		for (const callout of CALLOUTS) {
			menu.addItem((item) => {
				item.setTitle(capitalize(callout.type))
					.setIcon(callout.icon)
					.onClick(() => setCallout(editor, callout.type));
				const color = colors.get(callout.type);
				if (color) tint(item, color);
			});
		}
	}

	menu.showAtPosition(menuPosition(editor));
}
