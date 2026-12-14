// The shift clock on the shifts page and the F74 shift bar read the same shift separately. A change made in one of them
// is announced in the window, so the other reads again at once instead of showing the old state until its next poll.
export const SHIFT_CHANGED = 'rs-shift-changed';
export function announceShiftChange() { window.dispatchEvent(new Event(SHIFT_CHANGED)); }
