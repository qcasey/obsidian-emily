import {MarkdownView, Notice, TFile, normalizePath} from "obsidian";
import type EmilyPlugin from "./main";
import {suggestImageName} from "./ai-vision";

/**
 * Gives images pasted or dropped into a note a descriptive name from an AI
 * model, in place of "Pasted image 20261128…" or "IMG_1234". Only images
 * that show up while this device is editing the note that links them are
 * renamed, so images arriving through sync are left alone. Links follow the
 * rename through Obsidian's file manager.
 */

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "heic"]);

/** Names cameras, phones and Obsidian give images that say nothing about them. */
const GENERIC_NAME = /^(pasted image|image|img|screenshot|screen shot|photo|pxl|dsc|dcim|untitled|file)[\s_-]?[\d\s_.:-]*(at[\d\s_.:apm-]*)?$|^[\d\s_.:-]+$|^[0-9a-f-]{20,}$/i;

/** Longest side of the copy sent to the model; plenty to describe an image. */
const MAX_SIDE = 1024;
/** Obsidian writes the file before it inserts the link, so wait for both. */
const LINK_WAIT_MS = 1500;

export class ImageRenamer {
	private ready = false;
	private inFlight = new Set<string>();

	constructor(private plugin: EmilyPlugin) {}

	register(): void {
		const {plugin} = this;
		// The vault reports every existing file as created while it loads
		plugin.app.workspace.onLayoutReady(() => { this.ready = true; });
		plugin.registerEvent(plugin.app.vault.on("create", (file) => {
			if (!this.ready || !plugin.settings.aiRenameImages) return;
			if (!(file instanceof TFile) || !isGenericImage(file)) return;
			window.setTimeout(() => void this.maybeRename(file), LINK_WAIT_MS);
		}));
	}

	private async maybeRename(file: TFile): Promise<void> {
		if (this.inFlight.has(file.path) || !this.linkedFromActiveNote(file)) return;
		this.inFlight.add(file.path);
		try {
			const jpeg = await this.downscale(file);
			if (!jpeg) return;
			const name = await suggestImageName(this.plugin.app, jpeg);
			// Skip if the file was removed or renamed by hand meanwhile
			if (!name || this.plugin.app.vault.getAbstractFileByPath(file.path) !== file) return;
			await this.plugin.app.fileManager.renameFile(file, this.availablePath(file, name));
		} catch (e) {
			console.error("Emily: AI image rename failed", e);
			new Notice(`Couldn't name the image with AI: ${e instanceof Error ? e.message : String(e)}`);
		} finally {
			this.inFlight.delete(file.path);
		}
	}

	private linkedFromActiveNote(file: TFile): boolean {
		const editor = this.plugin.app.workspace.getActiveViewOfType(MarkdownView)?.editor;
		if (!editor) return false;
		const text = editor.getValue();
		return text.includes(file.name) || text.includes(encodeURI(file.name));
	}

	/** The image as a base64 JPEG no larger than MAX_SIDE, or null if it can't be decoded. */
	private async downscale(file: TFile): Promise<string | null> {
		const data = await this.plugin.app.vault.readBinary(file);
		let bitmap: ImageBitmap;
		try {
			bitmap = await createImageBitmap(new Blob([data]));
		} catch {
			return null;
		}
		const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(bitmap.width * scale));
		canvas.height = Math.max(1, Math.round(bitmap.height * scale));
		const ctx = canvas.getContext("2d");
		if (!ctx) return null;
		// JPEG has no transparency; keep transparent screenshots legible
		ctx.fillStyle = "#fff";
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		bitmap.close();
		return canvas.toDataURL("image/jpeg", 0.8).split(",")[1] ?? null;
	}

	/** `name` beside the original, with " 2", " 3"… if that's taken. */
	private availablePath(file: TFile, name: string): string {
		const folder = file.parent && !file.parent.isRoot() ? `${file.parent.path}/` : "";
		const {vault} = this.plugin.app;
		for (let n = 1; ; n++) {
			const path = normalizePath(`${folder}${name}${n > 1 ? ` ${n}` : ""}.${file.extension}`);
			if (!vault.getAbstractFileByPath(path)) return path;
		}
	}
}

function isGenericImage(file: TFile): boolean {
	return IMAGE_EXTENSIONS.has(file.extension.toLowerCase()) && GENERIC_NAME.test(file.basename.trim());
}
