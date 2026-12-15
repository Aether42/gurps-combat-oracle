import { usesTargetPicker } from "./maneuver-actions.mjs";

export class NativeTarget {
  #linked = null;
  #pending = null;

  reset() {
    this.#linked = this.#pending = null;
  }

  sync(user, model, apply, { initial = false, removed = null } = {}) {
    const { draft, pickerKey, pickSpellTarget, targets } = model;
    if (!pickerKey || !(pickSpellTarget || usesTargetPicker(draft.maneuver))) return;
    const current = pickSpellTarget ? draft.spellTargetId : draft.targetId;
    const selected = [...(user.targets ?? [])];
    if (selected.length === 0) {
      if (removed && this.#linked?.key === pickerKey && this.#linked.token === removed && current === removed.id) {
        this.reset();
        apply("");
      }
      return;
    }
    if (selected.length !== 1 || (initial && current)) return;
    const [token] = selected;
    if (!targets.some(row => row.token === token)) return;
    this.#linked = { key: pickerKey, token };
    if (current !== token.id) apply(token.id);
  }

  changed(user, localUser, token, targeted, read, apply) {
    if (user.id !== localUser.id) return;
    const key = read()?.pickerKey;
    if (!key) return;
    // Foundry can release the old target and add its replacement in the same operation.
    const pending = this.#pending = {};
    queueMicrotask(() => {
      if (pending !== this.#pending) return;
      this.#pending = null;
      const model = read();
      if (model?.pickerKey === key) this.sync(localUser, model, apply, { removed: targeted ? null : token });
    });
  }
}

export function releasePlannerFocus(element) {
  const active = element.ownerDocument.activeElement;
  if (element.contains(active) && active.matches("select, input[type=number], input[type=checkbox], button")) active.blur();
}
