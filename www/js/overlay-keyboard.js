// The backing screens keep rendering while custom overlays are open. Keep ordinary
// Tab navigation inside these overlays without changing pointer or Back behavior.
const activeBindings = new WeakMap();
const keyboardTargets = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]';

function visibleTabStops(overlay) {
    return Array.from(overlay.querySelectorAll(keyboardTargets)).filter(element =>
        element.tabIndex >= 0
        && !element.matches(':disabled')
        && !element.closest('[hidden], [inert], [aria-hidden="true"]')
        && element.getClientRects().length
        && getComputedStyle(element).visibility === 'visible'
    );
}

export function focusNamedOverlay(overlay, heading, shouldContainFocus = () => true) {
    if (!overlay || !heading || !overlay.classList.contains('active')) return;
    if (!activeBindings.has(overlay)) {
        overlay.addEventListener('keydown', event => {
            if (event.key !== 'Tab' || event.defaultPrevented || !overlay.classList.contains('active') || !activeBindings.get(overlay)?.()) return;
            const stops = visibleTabStops(overlay);
            const position = stops.indexOf(document.activeElement);
            if (position >= 0 && (event.shiftKey ? position > 0 : position < stops.length - 1)) return;
            event.preventDefault();
            (stops[event.shiftKey ? stops.length - 1 : 0] || heading).focus({ preventScroll: true });
        });
    }
    activeBindings.set(overlay, shouldContainFocus);
    // Keep the named title out of the normal Tab sequence but announce it on entry.
    heading.focus({ preventScroll: true });
}
