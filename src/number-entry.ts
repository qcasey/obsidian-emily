import {Platform} from "obsidian";
import type {Editor} from "obsidian";

/**
 * Number keyboard for the value of a log entry on mobile.
 *
 * While a value is being typed, a hidden input with `inputmode="decimal"`
 * takes focus, which brings up the phone's dial-pad style number pad, and
 * forwards each keystroke into the note. That pad has no space or return
 * key, so a Done button takes over: docked full width on top of the
 * keyboard, where the editing toolbar sits, or a pill beside the cursor when
 * there's no on-screen keyboard (a hardware one, say). It adds the space and
 * hands focus back to the editor, and the normal keyboard with it. Tapping
 * the note, or (on keyboards that have them) typing a space or letter,
 * Enter, an arrow key or Escape, does the same. Focus moves between the two
 * without the keyboard closing, as long as it happens during the tap or
 * keystroke.
 */

/** A link picked on the armed line within this long starts number entry. */
const ARM_TTL_MS = 2 * 60_000;
/** Kept in the input so iOS still reports Backspace when nothing's been typed. */
const SENTINEL = "0";
const NUMBER_CHAR = /^[0-9.,-]$/;
const LOG_LINK_END = /^\s*\d{1,2}:\d{2}\s+\[\[[^\]]+\]\] ?$/;
/** Taller than this, `--keyboard-height` is an on-screen keyboard rather than a hardware keyboard's shortcut bar. */
const MIN_KEYBOARD_PX = 120;

/** Height of the on-screen keyboard, as Obsidian mobile reports it to CSS. */
function keyboardHeight(): number {
	return parseFloat(getComputedStyle(document.body).getPropertyValue("--keyboard-height")) || 0;
}

export class NumberEntry {
	private armed: {editor: Editor; line: number; at: number} | null = null;
	private stop: (() => void) | null = null;

	/** Expect a link to be picked on `editor`'s current line next. */
	arm(editor: Editor): void {
		this.armed = {editor, line: editor.getCursor().line, at: Date.now()};
	}

	/** Called after a link suggestion is inserted; starts number entry if armed for it. */
	linkInserted(editor: Editor): void {
		const armed = this.armed;
		this.armed = null;
		if (!armed || armed.editor !== editor || Date.now() - armed.at > ARM_TTL_MS) return;
		const cursor = editor.getCursor();
		if (cursor.line !== armed.line) return;
		const before = editor.getLine(cursor.line).slice(0, cursor.ch);
		if (!LOG_LINK_END.test(before)) return;
		if (!before.endsWith(" ")) {
			editor.replaceRange(" ", cursor);
			editor.setCursor({line: cursor.line, ch: cursor.ch + 1});
		}
		// Desktop keyboards have the digits already. Deferred because the
		// suggester hands focus back to the editor as it closes.
		if (Platform.isMobile) window.setTimeout(() => this.start(editor), 0);
	}

	/** Leave number entry, if active, without moving focus. */
	cancel(): void {
		this.stop?.();
	}

	private start(editor: Editor): void {
		this.cancel();
		const doc = document;
		const input = doc.createElement("input");
		input.type = "text";
		input.inputMode = "decimal";
		input.className = "emily-number-entry";
		input.setAttribute("autocomplete", "off");
		input.setAttribute("autocorrect", "off");
		input.setAttribute("enterkeyhint", "done");
		input.value = SENTINEL;
		doc.body.appendChild(input);

		const pill = doc.createElement("button");
		pill.className = "emily-number-entry-done";
		pill.textContent = "Done";
		pill.setAttribute("aria-label", "Done with the number");
		doc.body.appendChild(pill);
		const reposition = () => this.place(editor, input, pill);
		reposition();

		// The number pad slides up after focus and may differ in height from the
		// text keyboard, so the Done button re-docks whenever the keyboard changes
		const viewport = window.visualViewport;
		const observer = new MutationObserver(reposition);
		observer.observe(doc.documentElement, {attributes: true, attributeFilter: ["style", "class"]});
		observer.observe(doc.body, {attributes: true, attributeFilter: ["style", "class"]});
		viewport?.addEventListener("resize", reposition);
		window.addEventListener("resize", reposition);

		let done = false;
		const finish = (refocus: boolean) => {
			if (done) return;
			done = true;
			this.stop = null;
			// Focus the editor before the input goes, so the keyboard stays up
			if (refocus) editor.focus();
			observer.disconnect();
			viewport?.removeEventListener("resize", reposition);
			window.removeEventListener("resize", reposition);
			input.remove();
			pill.remove();
		};
		this.stop = () => finish(false);

		const insert = (text: string) => {
			editor.replaceSelection(text);
			reposition();
		};
		const backspace = () => {
			const cursor = editor.getCursor();
			const before = editor.getLine(cursor.line).slice(0, cursor.ch);
			// Never eat into the link; stop at the space after it
			if (LOG_LINK_END.test(before)) return;
			editor.replaceRange("", {line: cursor.line, ch: cursor.ch - 1}, cursor);
			reposition();
		};

		// Acts on pointerdown, before the tap can move focus and blur the input;
		// focusing the editor within the tap keeps the keyboard up
		pill.addEventListener("pointerdown", (e) => {
			e.preventDefault();
			insert(" ");
			finish(true);
		});

		input.addEventListener("beforeinput", (e: InputEvent) => {
			e.preventDefault();
			if (e.inputType.startsWith("delete")) {
				backspace();
			} else if (e.inputType === "insertLineBreak" || e.inputType === "insertParagraph") {
				finish(true);
			} else if (e.data) {
				if ([...e.data].every(c => NUMBER_CHAR.test(c))) {
					insert(e.data);
				} else {
					// A space or a letter ends the number; it lands in the note as usual
					insert(e.data);
					finish(true);
				}
			}
			input.value = SENTINEL;
		});
		input.addEventListener("keydown", (e: KeyboardEvent) => {
			if (e.key === "Enter" || e.key === "Escape" || e.key === "Tab" || e.key.startsWith("Arrow")) {
				e.preventDefault();
				finish(true);
			}
		});
		// Keyboard dismissed or the user tapped elsewhere
		input.addEventListener("blur", () => finish(false));

		input.focus({preventScroll: true});
		// Some keyboards only report a typed value once the selection is at the end
		input.value = SENTINEL;
	}

	/**
	 * Put the input over the cursor so focusing it doesn't scroll the note, and
	 * the Done button on top of the keyboard, or just after the cursor when
	 * there's no on-screen keyboard.
	 */
	private place(editor: Editor, input: HTMLInputElement, pill: HTMLElement): void {
		const cm = (editor as unknown as {cm?: {coordsAtPos?: (pos: number) => {left: number; top: number} | null; state?: {selection: {main: {head: number}}}}}).cm;
		const head = cm?.state?.selection.main.head;
		const coords = head !== undefined ? cm?.coordsAtPos?.(head) : null;
		const props = {
			"--emily-number-entry-top": `${coords?.top ?? 0}px`,
			"--emily-number-entry-left": `${coords?.left ?? 0}px`,
		};
		input.setCssProps(props);
		pill.setCssProps(props);
		pill.toggleClass("is-docked", keyboardHeight() >= MIN_KEYBOARD_PX);
	}
}
