// Shared by the local application and offline Studio OS prototypes. The light DOM
// always contains the exact formatted result. Only the decorative shadow moves.
(() => {
  if (typeof window === 'undefined' || !window.customElements || customElements.get('rs-readout')) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const active = new Set();
  const formats = new Map();
  let frame = 0;
  const duration = 560;

  function numberParts(text) {
    const match = /^([+−-]?)([\d.\u00a0\u202f ]+)(?:,(\d+))?([^\d]*)$/u.exec(text);
    if (!match) return null;
    const whole = match[2].trim().replace(/\D/g, '');
    const fraction = match[3] || '';
    const value = Number(whole + fraction) * (['−','-'].includes(match[1]) ? -1 : 1);
    if (!whole || fraction.length > 2 || !Number.isSafeInteger(value) || whole.length > 9) return null;
    return {value, precision:fraction.length, signed:Boolean(match[1]), suffix:text.match(/[^\d]*$/u)[0]};
  }
  function numericFormat(locale, precision) {
    const key = locale + precision;
    if (!formats.has(key)) formats.set(key, new Intl.NumberFormat(locale, {
      minimumFractionDigits:precision, maximumFractionDigits:precision
    }));
    return formats.get(key);
  }
  const style = document.createElement('style');
  style.textContent = `
    :host {font-variant-numeric:tabular-nums}
    :host([rolling]) {display:inline-grid;vertical-align:baseline;white-space:nowrap}
    .exact,.face {grid-area:1/1}
    :host([rolling]) .exact {opacity:0}
    .face {display:none;pointer-events:none;user-select:none}
    :host([rolling]) .face {display:inline-flex;align-items:baseline;justify-content:flex-end}
    i {position:relative;display:inline-block;width:1ch;height:1em;line-height:1em;align-self:center;overflow:hidden;font-style:normal}
    i::before {content:attr(data-digit) "\\a" attr(data-next);position:absolute;inset:0 0 auto;line-height:1em;text-align:center;white-space:pre;transform:translateY(var(--shift))}
    samp {font:inherit;white-space:pre}
    @media print,(prefers-reduced-motion:reduce){:host([rolling]) .exact{opacity:1}:host([rolling]) .face{display:none}}
  `;
  function animate(time) {
    frame = 0;
    for (const counter of active) counter.tick(time);
    if (active.size) frame = requestAnimationFrame(animate);
  }
  function settleAll() {
    for (const counter of active) counter.settle();
    cancelAnimationFrame(frame); frame = 0;
  }
  reduced.addEventListener('change', () => { if (reduced.matches) settleAll(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) settleAll(); });
  window.addEventListener('pagehide', settleAll);

  class RollingReadout extends HTMLElement {
    constructor() {
      super();
      const root = this.attachShadow({mode:'open'});
      this.face = document.createElement('span');
      this.face.className = 'face';
      this.face.setAttribute('aria-hidden', 'true');
      const exact = document.createElement('span');
      exact.className = 'exact';exact.append(document.createElement('slot'));
      root.append(style.cloneNode(true), exact, this.face);
      this.observer = new MutationObserver(() => this.refresh());
    }
    connectedCallback() {
      this.observer.observe(this, {subtree:true, childList:true, characterData:true});
      this.refresh();
    }
    disconnectedCallback() {
      this.observer.disconnect(); this.settle(); this.previous = null;
    }
    settle() {
      active.delete(this);
      this.removeAttribute('rolling'); this.face.replaceChildren();
      if (this.target) this.shown = this.target.value;
    }
    refresh() {
      const text = this.textContent;
      if (text === this.previous) return;
      const previous = this.target;
      const initial = this.previous == null || this.previous === '';
      this.previous = text;
      this.target = numberParts(text);
      if (!this.target || (initial && this.hasAttribute('exact-on-open')) || reduced.matches || document.hidden || !this.getClientRects().length ||
          this.closest('[data-motion-paused="true"]')) {
        this.settle(); return;
      }
      this.start = !initial && previous?.precision === this.target.precision ? this.shown : 0;
      if (this.start === this.target.value) { this.settle(); return; }
      this.started = performance.now();
      this.format = numericFormat(this.closest('[lang]')?.lang?.startsWith('de') ? 'de-DE' : 'ru-RU', this.target.precision);
      this.setAttribute('rolling', '');
      active.add(this); this.tick(this.started);
      if (!frame && active.size) frame = requestAnimationFrame(animate);
    }
    tick(now) {
      const progress = Math.min(1, Math.max(0, (now - this.started) / duration));
      if (progress === 1 || !this.isConnected || this.closest('[hidden]')) { this.settle(); return; }
      // Start and finish at rest; the frame timestamp controls progress at any refresh rate.
      const eased = progress * progress * (3 - 2 * progress);
      this.shown = this.start + (this.target.value - this.start) * eased;
      const magnitude = Math.abs(this.shown);
      const sign = this.shown < 0 ? '−' : this.target.signed && this.shown > 0 ? '+' : '';
      const chars = Array.from(sign + this.format.format(Math.floor(magnitude) / 10 ** this.target.precision) + this.target.suffix);
      let place = chars.filter(c => /\d/.test(c)).length - 1;
      chars.forEach((char, index) => {
        const digit = /\d/.test(char);
        const tag = digit ? 'i' : 'samp';
        let cell = this.face.children[index];
        if (cell?.localName !== tag) {
          const replacement = document.createElement(tag);
          if (cell) cell.replaceWith(replacement); else this.face.append(replacement);
          cell = replacement;
        }
        if (!digit) { if (cell.textContent !== char) cell.textContent = char; return; }
        const unit = 10 ** place--;
        // Higher columns carry only as the less significant column passes nine.
        const fraction = Math.max(0, magnitude % unit - (unit - 1));
        if (cell.dataset.digit !== char) {
          cell.dataset.digit = char;
          cell.dataset.next = String((Number(char) + 1) % 10);
        }
        const offset = (-fraction).toFixed(3) + 'em';
        if (cell.style.getPropertyValue('--shift') !== offset) cell.style.setProperty('--shift', offset);
      });
      while (this.face.children.length > chars.length) this.face.lastElementChild.remove();
    }
  }
  customElements.define('rs-readout', RollingReadout);
  // The custom element is also usable alone from React. These two helpers serve plain HTML reports.
  function numbers(holder, text) {
    text = String(text);
    if (holder.textContent === text && holder.childElementCount) return;
    const old = Array.from(holder.children);
    const parts = text.split(/([+−-]?\d+(?:[.\u00a0\u202f]\d{3})*(?:,\d+)?|—)/u);
    if (holder.childNodes.length === parts.length && old.length === (parts.length - 1) / 2) {
      parts.forEach((part,i) => {
        const node = holder.childNodes[i];
        if (node.textContent !== part) node.textContent = part;
      });
      return;
    }
    holder.replaceChildren(...parts.map((part,i) => {
      if (i % 2 === 0) return document.createTextNode(part);
      const counter = document.createElement('rs-readout');counter.textContent = part;return counter;
    }));
  }
  window.ReSchuheReadout = {numbers, settleAll};
})();
