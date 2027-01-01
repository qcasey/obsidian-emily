import {Platform, debounce, setIcon} from "obsidian";
import type {WorkspaceLeaf} from "obsidian";
import type EmilyPlugin from "./main";

/**
 * Back and forward buttons in the tab bar, right of the left sidebar toggle.
 * Obsidian keeps its own pair in each note's title bar, so with the title bar
 * hidden they are gone; these stand in for them, and are hidden again (in
 * CSS) whenever the title bar is showing. Not on phones, which have no tab bar.
 */

const CLASS = "emily-nav-buttons";
/**
 * Tab bars along the top of the main area. The first is the top-left pane's,
 * which is where the sidebar toggle sits while the sidebar is closed.
 */
const TAB_BAR = ".workspace-split.mod-root .workspace-tabs.mod-top > .workspace-tab-header-container";

/** A leaf's navigation history: internal to Obsidian, so every use is guarded. */
interface LeafHistory {
	backHistory?: unknown[];
	forwardHistory?: unknown[];
	back?: () => unknown;
	forward?: () => unknown;
}

export class NavButtons {
	readonly refreshSoon: () => void;

	constructor(private plugin: EmilyPlugin) {
		this.refreshSoon = debounce(() => this.refresh(), 100, true);
	}

	register(): void {
		if (Platform.isPhone) return;
		const {plugin} = this;
		const {workspace} = plugin.app;
		// Where the buttons go can wait for the layout to settle; whether they are
		// greyed out can't, or they lag behind the note that just opened
		const changed = () => {
			this.updateState();
			this.refreshSoon();
		};
		plugin.registerEvent(workspace.on("layout-change", changed));
		plugin.registerEvent(workspace.on("active-leaf-change", changed));
		plugin.registerEvent(workspace.on("file-open", changed));
		// Rotating a tablet or resizing the window can change the bar's padding
		plugin.registerEvent(workspace.on("resize", this.refreshSoon));
		workspace.onLayoutReady(() => this.refresh());
		plugin.register(() => this.removeAll());
	}

	refresh(): void {
		if (Platform.isPhone) return;
		if (!this.plugin.settings.tabBarNavButtons) {
			this.removeAll();
			return;
		}
		const bar = document.querySelector<HTMLElement>(TAB_BAR);
		// Panes come and go; only the current top-left one keeps the buttons
		document.querySelectorAll<HTMLElement>(`.${CLASS}`).forEach(el => {
			if (el.parentElement !== bar) el.remove();
		});
		if (!bar) return;

		let group = bar.querySelector<HTMLElement>(`:scope > .${CLASS}`);
		if (!group) {
			group = bar.doc.createElement("div");
			group.addClass(CLASS);
			this.addButton(group, "arrow-left", "Navigate back", "back");
			this.addButton(group, "arrow-right", "Navigate forward", "forward");
		}
		// After the sidebar toggle when it's in this bar, and before the tabs either way
		const tabs = bar.querySelector(":scope > .workspace-tab-header-container-inner");
		if (tabs && group.nextElementSibling !== tabs) tabs.before(group);
		else if (!tabs && !group.parentElement) bar.prepend(group);

		this.updateState();

		// Once laid out, and again shortly after: right after the plugin loads its
		// stylesheet may not have been applied yet, and the first reading is off
		const placed = group;
		window.requestAnimationFrame(() => this.level(bar, placed));
		window.setTimeout(() => this.level(bar, placed), 600);
	}

	/**
	 * Line the arrows up with the bar's own icons. Those aren't centred in the
	 * bar: each platform and theme pads them differently (an iPad sets them
	 * lower than the middle), so the offset is measured rather than assumed.
	 */
	private level(bar: HTMLElement, group: HTMLElement): void {
		const own = group.querySelector("svg");
		const reference = Array.from(bar.querySelectorAll<SVGElement>(
			":scope > .sidebar-toggle-button svg, :scope > .workspace-tab-header-new-tab svg",
		)).find(svg => svg.getBoundingClientRect().height > 0);
		if (!own || !reference || !group.isConnected) return;

		const middle = (el: Element) => {
			const box = el.getBoundingClientRect();
			return box.top + box.height / 2;
		};
		const current = parseFloat(group.style.getPropertyValue("--emily-nav-shift")) || 0;
		// `own` is measured with the current shift applied, so take that back out
		const shift = Math.round((middle(reference) - (middle(own) - current)) * 2) / 2;
		if (shift !== current) group.setCssProps({"--emily-nav-shift": `${shift}px`});
	}

	/** Grey out whichever direction the current tab has no history in. */
	private updateState(): void {
		const history = this.history();
		document.querySelectorAll(`.${CLASS} .mod-back`)
			.forEach(el => el.toggleClass("is-disabled", !history?.backHistory?.length));
		document.querySelectorAll(`.${CLASS} .mod-forward`)
			.forEach(el => el.toggleClass("is-disabled", !history?.forwardHistory?.length));
	}

	private addButton(group: HTMLElement, icon: string, label: string, direction: "back" | "forward"): void {
		const button = group.createDiv({cls: `clickable-icon mod-${direction}`, attr: {"aria-label": label}});
		setIcon(button, icon);
		button.addEventListener("click", (evt) => {
			evt.preventDefault();
			this.go(direction);
		});
	}

	private go(direction: "back" | "forward"): void {
		const {app} = this.plugin;
		const leaf = this.leaf();
		const step = this.history()?.[direction];
		if (leaf && typeof step === "function") {
			step.call((leaf as unknown as {history: LeafHistory}).history);
		} else {
			// The command acts on the active tab, which is the same one unless a sidebar has the focus
			const commands = (app as unknown as {commands?: {executeCommandById?: (id: string) => unknown}}).commands;
			commands?.executeCommandById?.(direction === "back" ? "app:go-back" : "app:go-forward");
		}
		// The history has usually moved already; the events above cover it when it hasn't
		this.updateState();
	}

	/** The tab being read: the latest one used in the main area, whatever has the focus now. */
	private leaf(): WorkspaceLeaf | null {
		const {workspace} = this.plugin.app;
		return workspace.getMostRecentLeaf(workspace.rootSplit);
	}

	private history(): LeafHistory | undefined {
		return (this.leaf() as unknown as {history?: LeafHistory} | null)?.history;
	}

	private removeAll(): void {
		document.querySelectorAll(`.${CLASS}`).forEach(el => el.remove());
	}
}
