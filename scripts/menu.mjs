/**
 * A minimal context menu opened at the cursor position.
 * Kept independent from the core ContextMenu class, whose item format changed between v13 and v14.
 *
 * @typedef BCMMenuItem
 * @property {string} label          Item label (may contain trusted HTML).
 * @property {string} [icon]         Font Awesome classes.
 * @property {boolean} [visible]     Hide the item when false.
 * @property {boolean} [disabled]    Show the item greyed out.
 * @property {boolean} [submenu]     Keep the menu chain open: onClick opens another menu.
 * @property {(event: Event) => void} [onClick]
 */

let current = null;

export function closeMenu() {
  if ( !current ) return;
  current.cleanup();
  current.el.remove();
  current = null;
}

/**
 * @param {Array<BCMMenuItem|"-">} items
 * @param {{x: number, y: number}} position   Client coordinates.
 * @param {object} [options]
 * @param {string} [options.title]
 */
export function openMenu(items, {x, y}, {title} = {}) {
  closeMenu();
  const el = document.createElement("nav");
  el.className = "bcm-menu";
  if ( title ) {
    const header = document.createElement("div");
    header.className = "bcm-menu-title";
    header.textContent = title;
    el.append(header);
  }
  let lastWasSeparator = true;
  for ( const item of items ) {
    if ( item === "-" ) {
      if ( lastWasSeparator ) continue;
      el.append(Object.assign(document.createElement("hr"), {className: "bcm-menu-sep"}));
      lastWasSeparator = true;
      continue;
    }
    if ( item.visible === false ) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bcm-menu-item";
    button.disabled = !!item.disabled;
    button.innerHTML = `<i class="${item.icon ?? "fa-solid fa-circle"} fa-fw"></i><span>${item.label}</span>`
      + (item.submenu ? `<i class="fa-solid fa-caret-right bcm-menu-caret"></i>` : "");
    button.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
      item.onClick?.(event);
    });
    el.append(button);
    lastWasSeparator = false;
  }
  if ( el.lastElementChild?.tagName === "HR" ) el.lastElementChild.remove();

  document.body.append(el);
  const rect = el.getBoundingClientRect();
  const left = Math.min(x, window.innerWidth - rect.width - 8);
  const top = Math.min(y, window.innerHeight - rect.height - 8);
  el.style.left = `${Math.max(8, left)}px`;
  el.style.top = `${Math.max(8, top)}px`;

  const onPointer = event => {
    if ( !el.contains(event.target) ) closeMenu();
  };
  const onKey = event => {
    if ( event.key !== "Escape" ) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    closeMenu();
  };
  setTimeout(() => {
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
  }, 0);
  current = {
    el,
    cleanup: () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
    }
  };
  return el;
}
