import {App, MarkdownView, TFile, getFrontMatterInfo} from "obsidian";

interface FoldRange {
	from: number;
	to: number;
}

interface FoldInfo {
	folds: FoldRange[];
	lines: number;
}

interface FoldManager {
	load(file: TFile | null): FoldInfo | null;
}

/** Obsidian records collapsed properties as a fold that starts at line 0. */
const PROPERTIES_FOLD: FoldRange = {from: 0, to: 0};

/** Markdown views showing the file, including the one that is loading it right now. */
function viewsOf(app: App, file: TFile): MarkdownView[] {
	const views: MarkdownView[] = [];
	for (const leaf of app.workspace.getLeavesOfType("markdown")) {
		const view = leaf.view;
		if (view instanceof MarkdownView && view.file === file) views.push(view);
	}
	return views;
}

/**
 * Whether the note has properties to fold.
 *
 * A view asks for its folds right after it has been handed the note's text, so
 * that text is checked first. The metadata cache can't be trusted here: a note
 * created a moment ago, like today's daily note, isn't indexed yet when it opens.
 */
function hasFrontmatter(app: App, file: TFile, views: MarkdownView[]): boolean {
	if (views.length > 0) return views.some((view) => getFrontMatterInfo(view.getViewData()).exists);
	return app.metadataCache.getFileCache(file)?.frontmatterPosition !== undefined;
}

/**
 * Wraps Obsidian's fold manager so notes with frontmatter open with their
 * properties collapsed.
 *
 * While loading a file, Obsidian reads the stored folds synchronously and
 * collapses the metadata editor before anything is painted. Injecting the
 * properties fold at that point means the note is never drawn expanded, unlike
 * folding after `file-open`, which shows the properties for a moment first.
 *
 * Returns a function that restores the original fold manager.
 */
export function patchFoldManager(app: App, enabled: () => boolean): () => void {
	const manager = (app as App & {foldManager: FoldManager}).foldManager;
	// Captured unbound on purpose: it is invoked below with the manager as `this`.
	// eslint-disable-next-line @typescript-eslint/unbound-method
	const original = manager.load;

	manager.load = function (file) {
		const info = original.call(this, file);
		if (!enabled() || !file) return info;
		if (info?.folds.some((fold) => fold.from === 0)) return info;
		const views = viewsOf(app, file);
		if (!hasFrontmatter(app, file, views)) return info;
		return {
			folds: [PROPERTIES_FOLD, ...(info?.folds ?? [])],
			lines: info?.lines ?? views[0]?.editor.lineCount() ?? 0,
		};
	};

	return () => {
		if (manager.load !== original) manager.load = original;
	};
}
