export class MapRoute {
  #board;
  #overlay;
  #ghost;
  #listeners;
  #callbacks;
  #gesture = null;
  #finishedPointer = null;
  #previewFrame = null;

  start(callbacks) {
    this.stopEditing();
    this.#board = canvas.app.view;
    this.#callbacks = callbacks;
    this.#listeners = new AbortController();
    this.#board.classList.add("gco-plotting");
    // PIXI already listens in capture phase on the canvas. Intercept before events reach it.
    const window = this.#board.ownerDocument.defaultView;
    const options = { capture: true, signal: this.#listeners.signal };
    window.addEventListener("pointerdown", this.#onDown, options);
    window.addEventListener("pointermove", this.#onMove, options);
    window.addEventListener("pointerup", this.#onUp, options);
    window.addEventListener("pointercancel", this.#onCancel, options);
    window.addEventListener("click", this.#onClick, options);
    window.addEventListener("blur", this.#clearGesture, options);
    window.addEventListener("keydown", this.#onKey, options);
    this.#board.addEventListener("lostpointercapture", this.#onCancel, options);
  }

  stopEditing() {
    this.#listeners?.abort();
    this.#clearGesture();
    this.#board?.classList.remove("gco-plotting");
    this.#board = null;
    this.#callbacks = null;
    this.#finishedPointer = null;
  }

  #consume(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  #mapPoint(event) {
    if (this.#board.ownerDocument.elementFromPoint(event.clientX, event.clientY) !== this.#board) return null;
    const point = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
    return canvas.dimensions.rect.contains(point.x, point.y) ? point : null;
  }

  #onDown = event => {
    if (event.button !== 0) return;
    this.#finishedPointer = null;
    if (event.target !== this.#board) return;
    this.#consume(event);
    if (this.#gesture) return;
    const point = this.#mapPoint(event);
    if (!point) return;
    this.#gesture = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      offset: this.#callbacks.grabOffset(point), dragging: false, destination: null
    };
    this.#board.setPointerCapture(event.pointerId);
  };

  #destination(event) {
    const gesture = this.#gesture;
    gesture.dragging ||= Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) >= 4;
    const point = this.#mapPoint(event);
    if (!point || !gesture.dragging || !gesture.offset) return point;
    return { x: point.x + gesture.offset.x, y: point.y + gesture.offset.y };
  }

  #onMove = event => {
    if (this.#gesture?.id !== event.pointerId) return;
    this.#consume(event);
    this.#gesture.destination = this.#destination(event);
    if (!this.#gesture.dragging || this.#previewFrame !== null) return;
    this.#previewFrame = requestAnimationFrame(() => {
      this.#previewFrame = null;
      this.#callbacks.preview(this.#gesture.destination);
    });
  };

  #onUp = event => {
    if (this.#gesture?.id !== event.pointerId || event.button !== 0) return;
    this.#consume(event);
    const destination = this.#destination(event);
    this.#finishedPointer = event.pointerId;
    this.#clearGesture();
    if (destination) this.#callbacks.add(destination);
  };

  #onCancel = event => {
    if (this.#gesture?.id === event.pointerId) this.#clearGesture();
  };

  #clearGesture = () => {
    const gesture = this.#gesture;
    this.#gesture = null;
    if (this.#previewFrame !== null) cancelAnimationFrame(this.#previewFrame);
    this.#previewFrame = null;
    if (!gesture) return;
    if (this.#board.hasPointerCapture(gesture.id)) this.#board.releasePointerCapture(gesture.id);
    if (gesture.dragging) this.#callbacks.preview(null);
  };

  #onClick = event => {
    if (event.target === this.#board || (event.detail > 0 && event.pointerId === this.#finishedPointer)) {
      this.#consume(event);
    }
    this.#finishedPointer = null;
  };

  #onKey = event => {
    if (event.key !== "Escape") return;
    this.#consume(event);
    this.#callbacks.done();
  };

  draw(route, token) {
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

    const texture = token?.mesh?.texture;
    if (this.#ghost) this.#ghost.visible = false;
    if (!token) return;
    const { width, height } = token.document.getSize();
    const { x, y } = route.endpoint;
    if (texture && texture !== PIXI.Texture.EMPTY) {
      if (!this.#ghost) {
        this.#ghost = graphic.addChild(new PIXI.Sprite(texture));
        this.#ghost.anchor.set(0.5);
        this.#ghost.alpha = 0.5;
      }
      this.#ghost.texture = texture;
      this.#ghost.position.set(x, y);
      this.#ghost.width = width;
      this.#ghost.height = height;
      this.#ghost.visible = true;
    }
    graphic.lineStyle({ width: 2, color });
    graphic.drawRoundedRect(x - width / 2, y - height / 2, width, height, size);
  }

  clear() {
    if (this.#overlay && !this.#overlay.destroyed) this.#overlay.destroy({ children: true });
    this.#overlay = null;
    this.#ghost = null;
  }
}
