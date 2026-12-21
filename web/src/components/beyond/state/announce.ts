// One shared polite live region for the whole app, and an assertive one for
// what cannot wait.
//
// A status message cannot live inside the control it belongs to: descendant text
// joins that control's accessible name, so a failed Save would start announcing
// itself as "Save Failed". It also cannot be a per-component region, or a page
// with forty buttons carries forty live regions.
//
// BeyondProvider will take this over and render the node itself. Until then the
// module owns it, and the seam does not move when that happens.

export type Politeness = "polite" | "assertive";

const regions: Partial<Record<Politeness, HTMLElement>> = {};

type Batch = { lines: string[]; at: number; done: boolean };
const batches: Partial<Record<Politeness, Batch>> = {};
// How long a batch waits for its frame before a new one starts.
const STALE_MS = 250;

function ensureRegion(politeness: Politeness): HTMLElement | null {
    if (typeof document === "undefined") return null;
    const existing = regions[politeness];
    if (existing?.isConnected) return existing;
    const region = document.createElement("div");
    region.setAttribute("role", politeness === "assertive" ? "alert" : "status");
    region.setAttribute("aria-live", politeness);
    region.className = "sr-only";
    document.body.appendChild(region);
    return (regions[politeness] = region);
}

/**
 * Announce a transient message to assistive technology.
 *
 * The text is cleared first: repeating the same string into a live region is a
 * no-op in most screen readers, so failing twice in a row would be announced once.
 * "assertive" interrupts the screen reader: keep it for errors.
 */
export function announce(message: string, politeness: Politeness = "polite"): void {
    const node = ensureRegion(politeness);
    if (!node) return;
    const now = Date.now();
    // Messages before the next frame are read together, each on its own line, a repeat once.
    const open = batches[politeness];
    let batch: Batch;
    if (open && !open.done && now - open.at < STALE_MS) {
        batch = open;
        if (batch.lines.at(-1) !== message) batch.lines.push(message);
    } else {
        // A batch whose frame never came (a hidden tab) is left behind for a new one.
        batch = { lines: [message], at: now, done: false };
        batches[politeness] = batch;
        node.textContent = "";
    }
    // A frame, not a microtask: the clear has to be observed as its own mutation.
    // Every call asks for one, and the first to come writes the whole batch.
    requestAnimationFrame(() => {
        if (batch.done || batches[politeness] !== batch || !node.isConnected) return;
        batch.done = true;
        node.replaceChildren(...batch.lines.map((text) => {
            const line = document.createElement("div");
            line.textContent = text;
            return line;
        }));
    });
}
