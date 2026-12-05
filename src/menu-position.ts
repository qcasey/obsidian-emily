import {Platform} from "obsidian";
import type {Plugin} from "obsidian";

/** Room left between a menu and whatever it would otherwise touch. */
const MARGIN = 8;
/** A menu this close to the window's top-left corner was opened with no position, like the share sheet's import menu. */
const CORNER = 24;

/**
 * The bottom of the area a menu can be seen in: above the on-screen keyboard
 * (which the visual viewport excludes) and above the editing toolbar resting on it.
 */
function visibleBottom(): number {
	const viewport = window.visualViewport;
	let bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
	for (const toolbar of Array.from(document.querySelectorAll<HTMLElement>(".mobile-toolbar"))) {
		const box = toolbar.getBoundingClientRect();
		if (box.height > 0 && box.top > 0 && box.top < bottom) bottom = box.top;
	}
	return bottom;
}

function visibleTop(): number {
	return window.visualViewport?.offsetTop ?? 0;
}

/**
 * Move an open menu so it can be seen. A menu that would run under the
 * keyboard flips to open above the point it was opened from, or if there's no
 * room there either, is pushed up just enough to fit. A menu stuck in the
 * top-left corner is centered.
 */
export function fitMenu(menu: HTMLElement) {
	const box = menu.getBoundingClientRect();
	if (box.height === 0) return;
	const top = visibleTop();
	const bottom = visibleBottom();

	if (box.left < CORNER && box.top < CORNER) {
		const width = window.visualViewport?.width ?? window.innerWidth;
		menu.style.left = `${Math.max(MARGIN, (width - box.width) / 2)}px`;
		menu.style.top = `${Math.max(top + MARGIN, top + (bottom - top - box.height) / 2)}px`;
		return;
	}

	if (box.bottom <= bottom - MARGIN) return;
	// Menus open just below the cursor, so flipping over the line it's on means
	// going up by about a line as well as by the menu's own height
	const lineHeight = parseFloat(getComputedStyle(document.body).fontSize) * 1.6;
	const flipped = box.top - lineHeight - box.height - MARGIN;
	const pushed = bottom - MARGIN - box.height;
	menu.style.top = `${Math.max(top + MARGIN, flipped >= top + MARGIN ? flipped : pushed)}px`;
}

/**
 * On tablets, Obsidian places popover menus as if the keyboard weren't there,
 * so the Heading button's menu and others open underneath it, and menus with
 * no position open in the corner. Each menu is refitted as it appears.
 */
export function registerMenuFitting(plugin: Plugin) {
	if (!Platform.isTablet) return;
	const observer = new MutationObserver((mutations) => {
		for (const mutation of mutations) {
			for (const node of Array.from(mutation.addedNodes)) {
				if (node instanceof HTMLElement && node.classList.contains("menu")) {
					// After Obsidian has placed it
					requestAnimationFrame(() => fitMenu(node));
				}
			}
		}
	});
	observer.observe(document.body, {childList: true});
	plugin.register(() => observer.disconnect());
}
