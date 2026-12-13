export class MapRoute {
  #board;
  #overlay;
  #add;
  #done;

  start(add, done) {
    this.stopEditing();
    this.#board = canvas.app.view;
    this.#add = add;
    this.#done = done;
    this.#board.classList.add("gco-plotting");
    this.#board.addEventListener("pointerdown", this.#onPoint, true);
    this.#board.addEventListener("pointerup", this.#suppressClick, true);
    this.#board.addEventListener("click", this.#suppressClick, true);
    window.addEventListener("keydown", this.#onKey, true);
  }

  stopEditing() {
    this.#board?.classList.remove("gco-plotting");
    this.#board?.removeEventListener("pointerdown", this.#onPoint, true);
    this.#board?.removeEventListener("pointerup", this.#suppressClick, true);
    this.#board?.removeEventListener("click", this.#suppressClick, true);
    window.removeEventListener("keydown", this.#onKey, true);
    this.#board = null;
  }

  #suppressClick = event => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    return true;
  };

  #onPoint = event => {
    if (!this.#suppressClick(event)) return;
    const point = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
    if (canvas.dimensions.rect.contains(point.x, point.y)) this.#add(point);
  };

  #onKey = event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.#done();
  };

  draw(route) {
    if (!route || !canvas.interface) {
      this.clear();
      return;
    }
    if (!this.#overlay?.parent) {
      this.#overlay = new PIXI.Graphics();
      this.#overlay.name = "gurps-combat-oracle-path";
      this.#overlay.eventMode = "none";
      canvas.interface.addChild(this.#overlay);
    }
    const graphic = this.#overlay;
    const color = route.reason ? 0xe78877 : 0xf0bd79;
    const size = Math.max(4, canvas.grid.size / 12);
    graphic.clear();
    graphic.lineStyle({ width: Math.max(3, size / 2), color, alpha: 0.9 });
    const [start, ...steps] = route.line ?? route.centers;
    graphic.moveTo(start.x, start.y);
    for (const point of steps) graphic.lineTo(point.x, point.y);
    graphic.lineStyle({ width: 2, color: 0x211910 });
    graphic.beginFill(color);
    for (const point of route.centers.slice(1)) graphic.drawCircle(point.x, point.y, size);
    graphic.endFill();
  }

  clear() {
    if (this.#overlay && !this.#overlay.destroyed) this.#overlay.destroy();
    this.#overlay = null;
  }
}
