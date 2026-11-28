import {Menu, Notice, Plugin, TAbstractFile, TFolder} from "obsidian";

/**
 * "Ignore in .gitignore" / "Remove from .gitignore" entries for the file
 * explorer's menus. Entries go in `<vault>/.gitignore` as paths anchored to
 * the vault root. Git reads a .gitignore relative to its own folder, so this
 * stays correct even when the vault is a subfolder of a larger repo.
 */

const GITIGNORE = ".gitignore";

/** Escape a vault path into a gitignore pattern anchored at the vault root. */
export function toPattern(file: TAbstractFile): string {
	// Anchoring with "/" also keeps a leading "#" or "!" from being special
	let pattern = "/" + file.path.replace(/[\\*?[]/g, "\\$&");
	if (file instanceof TFolder) {
		pattern += "/";
	} else {
		// Git drops trailing spaces unless they're escaped
		pattern = pattern.replace(/ +$/, (m) => "\\ ".repeat(m.length));
	}
	return pattern;
}

/** A .gitignore line as git sees it: no CR, no unescaped trailing spaces. */
function normalizeLine(line: string): string {
	return line.replace(/\r$/, "").replace(/([^\\])[ \t]+$|^[ \t]+$/, "$1");
}

/** Lines that would ignore exactly this item: anchored or not, slash or not. */
function equivalentLines(pattern: string): Set<string> {
	const bare = pattern.replace(/^\//, "").replace(/\/$/, "");
	const forms = new Set([`/${bare}`, `/${bare}/`]);
	// Without the leading slash, only a single-segment name means the same thing
	if (!bare.includes("/")) {
		forms.add(bare);
		forms.add(`${bare}/`);
	}
	return forms;
}

export class GitignoreMenu {
	/** Normalized lines of .gitignore, refreshed whenever a menu opens. */
	private lines = new Set<string>();

	constructor(private plugin: Plugin) {}

	register(): void {
		const {workspace} = this.plugin.app;
		this.plugin.registerEvent(
			workspace.on("file-menu", (menu, file) => this.addItems(menu, [file])),
		);
		this.plugin.registerEvent(
			workspace.on("files-menu", (menu, files) => this.addItems(menu, files)),
		);
		workspace.onLayoutReady(() => void this.refresh());
	}

	/**
	 * Menus are built synchronously, so the label comes from the cached
	 * lines. Opening a menu also re-reads the file so edits made elsewhere
	 * show up next time, and the click handlers re-read before writing.
	 */
	private addItems(menu: Menu, files: TAbstractFile[]): void {
		void this.refresh();
		const targets = files.filter((f) => f.path !== "/" && f.path !== GITIGNORE);
		if (targets.length === 0) return;

		const allIgnored = targets.every((f) => this.isIgnored(toPattern(f)));
		const count = targets.length > 1 ? ` ${targets.length} items` : "";
		menu.addItem((item) => {
			item.setSection("action");
			if (allIgnored) {
				item.setTitle(`Remove${count} from .gitignore`)
					.setIcon("eye")
					.onClick(() => void this.remove(targets));
			} else {
				item.setTitle(`Ignore${count} in .gitignore`)
					.setIcon("eye-off")
					.onClick(() => void this.add(targets));
			}
		});
	}

	private isIgnored(pattern: string): boolean {
		for (const form of equivalentLines(pattern)) {
			if (this.lines.has(form)) return true;
		}
		return false;
	}

	private async read(): Promise<string> {
		const {adapter} = this.plugin.app.vault;
		return (await adapter.exists(GITIGNORE)) ? adapter.read(GITIGNORE) : "";
	}

	private async refresh(text?: string): Promise<void> {
		try {
			text ??= await this.read();
			this.lines = new Set(text.split("\n").map(normalizeLine));
		} catch (e) {
			console.error("Emily: couldn't read .gitignore", e);
		}
	}

	private async add(files: TAbstractFile[]): Promise<void> {
		try {
			const text = await this.read();
			await this.refresh(text);
			const patterns = files.map(toPattern).filter((p) => !this.isIgnored(p));
			if (patterns.length === 0) {
				new Notice("Already in .gitignore");
				return;
			}

			const eol = text.includes("\r\n") ? "\r\n" : "\n";
			const sep = text === "" || text.endsWith("\n") ? "" : eol;
			const next = text + sep + patterns.join(eol) + eol;
			await this.plugin.app.vault.adapter.write(GITIGNORE, next);
			await this.refresh(next);

			const label = patterns.length === 1 ? patterns[0] : `${patterns.length} items`;
			const paths = files.map((f) => shellQuote(f.path)).join(" ");
			new Notice(
				`Added ${label} to .gitignore.\n\nIf git already tracks it, untrack it with:\ngit rm -r --cached ${paths}`,
				10000,
			);
		} catch (e) {
			console.error("Emily: couldn't update .gitignore", e);
			new Notice("Couldn't update .gitignore");
		}
	}

	private async remove(files: TAbstractFile[]): Promise<void> {
		try {
			const text = await this.read();
			const drop = new Set<string>();
			for (const f of files) {
				for (const form of equivalentLines(toPattern(f))) drop.add(form);
			}

			const lines = text.split("\n");
			const kept = lines.filter((line) => !drop.has(normalizeLine(line)));
			if (kept.length === lines.length) {
				new Notice("Not listed in .gitignore");
				await this.refresh(text);
				return;
			}

			const next = kept.join("\n");
			await this.plugin.app.vault.adapter.write(GITIGNORE, next);
			await this.refresh(next);
			const removed = lines.length - kept.length;
			new Notice(`Removed ${removed} ${removed === 1 ? "entry" : "entries"} from .gitignore`);
		} catch (e) {
			console.error("Emily: couldn't update .gitignore", e);
			new Notice("Couldn't update .gitignore");
		}
	}
}

/** Single-quote a path for the suggested shell command when it needs it. */
function shellQuote(path: string): string {
	return /^[\w./-]+$/.test(path) ? path : `'${path.replace(/'/g, `'\\''`)}'`;
}
