export class TargetHighlight {
  #token;
  #ring;

  show(token) {
    if (token !== this.#token) {
      this.clear();
      this.#token = token;
    }
    if (token) this.refresh(token);
  }

  refresh(token, flags) {
    if (token !== this.#token || token.destroyed) return;
    if (!this.#ring?.parent) {
      // Follow the token's movement and inherit its visibility.
      this.#ring = token.addChild(new PIXI.Graphics());
      this.#ring.name = "gurps-combat-oracle-draft-target";
      this.#ring.eventMode = "none";
    } else if (flags && !flags.refreshSize && !flags.refreshShape) return;

    const { w, h } = token;
    const size = Math.min(w, h);
    const inset = size * 0.075;
    const stroke = Math.min(size * 0.045, 5);
    const ring = this.#ring;
    ring.clear();
    ring.lineStyle(stroke * 2, 0x211910);
    ring.drawEllipse(w / 2, h / 2, w / 2 - inset, h / 2 - inset);
    ring.lineStyle(stroke, 0xf0bd79);
    ring.drawEllipse(w / 2, h / 2, w / 2 - inset, h / 2 - inset);
  }

  clear() {
    if (this.#ring && !this.#ring.destroyed) this.#ring.destroy();
    this.#ring = null;
    this.#token = undefined;
  }
}
