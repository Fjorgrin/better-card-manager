import { MODULE_ID, t, esc, getSetting, registry } from "./constants.mjs";
import * as S from "./stacks.mjs";
import * as api from "./api.mjs";
import { openMenu } from "./menu.mjs";
import { showZoom, hidePreview } from "./reveal.mjs";

/**
 * The hand dock: a panel showing the user's hand as a fan of cards, with a deck selector and a one-click Draw button.
 * It starts docked above the hotbar. Moving it (drag its bar) or resizing it (drag its bottom-right corner) turns it
 * into a floating panel placed by its top-left corner, like a window; double-clicking its bar docks it again.
 */
export class HandDock {
  constructor() {
    /** @type {HTMLElement|null} */
    this.element = null;
    this.known = new Map(); // handId -> Set of card ids already shown
    this.render = foundry.utils.debounce(this._render.bind(this), 60);
    window.addEventListener("resize", foundry.utils.debounce(() => this.element && this.render(), 150));
  }

  /** Is the dock a floating panel (placed by its top-left corner) rather than docked above the hotbar? */
  static isFloating(state) {
    return Number.isFinite(state?.left) && Number.isFinite(state?.top);
  }

  /* -------------------------------------------- */
  /*  State                                       */
  /* -------------------------------------------- */

  get state() {
    return foundry.utils.deepClone(game.settings.get(MODULE_ID, "dockState") ?? {});
  }

  async setState(changes) {
    const state = foundry.utils.mergeObject(this.state, changes);
    await game.settings.set(MODULE_ID, "dockState", state);
    this.render();
  }

  get hands() {
    return S.handsForUser(game.user);
  }

  get hand() {
    const hands = this.hands;
    return hands.find(h => h.id === this.state.handId) ?? hands[0] ?? null;
  }

  get decks() {
    return S.drawableDecks(game.user);
  }

  get deck() {
    const decks = this.decks;
    return decks.find(d => d.id === this.state.deckId) ?? decks[0] ?? null;
  }

  toggleVisible() {
    game.settings.set(MODULE_ID, "showDock", !getSetting("showDock"));
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  _render() {
    if ( !getSetting("showDock") ) {
      this.element?.remove();
      this.element = null;
      return;
    }
    const state = this.state;
    const floating = HandDock.isFloating(state);
    const parent = document.getElementById(floating ? "interface" : "ui-bottom");
    if ( !parent ) return;
    if ( !this.element ) {
      this.element = document.createElement("section");
      this.element.id = "bcm-dock";
      this.#activateListeners(this.element);
    }
    if ( this.element.parentElement !== parent ) {
      if ( floating ) parent.append(this.element);
      else parent.prepend(this.element);
    }
    this.element.classList.toggle("floating", floating);
    const hands = this.hands;
    const hand = this.hand;
    const decks = this.decks;
    const deck = this.deck;
    const cards = hand ? hand.cards.contents.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)) : [];

    // Track which cards are new since the last render, to animate them
    let known = hand ? this.known.get(hand.id) : null;
    const firstRender = !known;
    if ( hand && !known ) this.known.set(hand.id, known = new Set());

    this.element.classList.toggle("collapsed", !!state.collapsed);
    this.element.style.setProperty("--bcm-card-height", `${Number(getSetting("dockCardHeight")) || 130}px`);
    this.element.style.width = state.width ? `${state.width}px` : "";
    this.element.style.maxWidth = state.width ? (floating ? "none" : "96vw") : "";

    // Header
    const handControl = (hands.length > 1)
      ? `<select data-field="hand" data-tooltip="${t("Dock.ChooseHand")}">${hands.map(h =>
        `<option value="${h.id}" ${h === hand ? "selected" : ""}>${esc(h.name)}</option>`).join("")}</select>`
      : `<span class="bcm-dock-title">${esc(hand?.name ?? t("Dock.NoHand"))}</span>`;
    let deckControl = "";
    if ( decks.length ) {
      const mode = S.deckSettings(deck).mode;
      const drawLabel = mode === "reveal" ? t("Dock.Reveal") : t("Dock.Draw");
      const drawIcon = mode === "reveal" ? "fa-solid fa-wand-sparkles" : "fa-solid fa-hand-holding";
      deckControl = `
        <select data-field="deck" data-tooltip="${t("Dock.ChooseDeck")}">${decks.map(d =>
          `<option value="${d.id}" ${d === deck ? "selected" : ""}>${esc(d.name)} (${d.availableCards.length})</option>`).join("")}</select>
        <button type="button" class="bcm-draw" data-action="draw" data-tooltip="${t("Dock.DrawHint")}">
          <i class="${drawIcon}"></i> ${drawLabel}</button>`;
    }

    // Cards, laid out as a fan
    const n = cards.length;
    // Fan: rotation and arc grow with the number of cards and scale with the card size
    const half = Math.max((n - 1) / 2, 1);
    const maxRot = Math.min(10, n * 1.5);
    const cardsHTML = cards.map((card, i) => {
      const rel = (i - ((n - 1) / 2)) / half; // -1 ... 1
      const style = `--rot:${(rel * maxRot).toFixed(2)}deg;--lift:calc(var(--bcm-card-height) * ${(rel * rel * 0.05).toFixed(3)})`;
      const isNew = !firstRender && !known.has(card.id);
      const name = card.face === null ? t("Menu.FaceDownCard") : card.name;
      return `<div class="bcm-dock-card${isNew ? " bcm-new" : ""}" draggable="true" data-card-id="${card.id}"
        style="${style}" data-tooltip="${esc(name)}" data-tooltip-direction="UP"><img src="${esc(card.img)}" alt="" draggable="false"></div>`;
    }).join("");
    if ( hand ) for ( const c of cards ) known.add(c.id);

    let empty = "";
    if ( !hand ) empty = game.user.isGM ? t("Dock.NoHandGM") : t("Dock.NoHandPlayer");
    else if ( !n ) empty = t("Dock.EmptyHand");

    this.element.innerHTML = `
      <header class="bcm-dock-bar">
        <button type="button" class="bcm-icon" data-action="collapse" data-tooltip="${t(state.collapsed ? "Dock.Expand" : "Dock.Collapse")}">
          <i class="fa-solid fa-chevron-${state.collapsed ? "up" : "down"}"></i></button>
        <i class="fa-solid fa-cards bcm-dock-icon"></i>
        ${handControl}
        <span class="bcm-dock-count" data-tooltip="${t("Dock.CardCount")}">${n}</span>
        <span class="bcm-spacer"></span>
        ${deckControl}
        <button type="button" class="bcm-icon" data-action="table" data-tooltip="${t("Dock.TableTools")}">
          <i class="fa-solid fa-table-cells-large"></i></button>
        ${game.user.isGM ? `<button type="button" class="bcm-icon" data-action="manager" data-tooltip="${t("Controls.Manager")}">
          <i class="fa-solid fa-sliders"></i></button>` : ""}
        <button type="button" class="bcm-icon" data-action="hide" data-tooltip="${t("Dock.Hide")}">
          <i class="fa-solid fa-xmark"></i></button>
      </header>
      <div class="bcm-resize" role="separator" aria-label="${t("Dock.Resize")}"></div>
      <div class="bcm-dock-cards">${cardsHTML}${empty ? `<div class="bcm-dock-empty">${empty}</div>` : ""}</div>`;
    this.#place(floating ? state : null);
  }

  /**
   * Position a floating dock, kept inside the interface (the window may have been resized since it was saved).
   * @param {{left: number, top: number}|null} position  Null for a docked dock.
   */
  #place(position) {
    const el = this.element;
    if ( !position ) {
      el.style.left = el.style.top = "";
      return;
    }
    const container = el.parentElement;
    const maxLeft = Math.max(0, container.clientWidth - el.offsetWidth);
    const maxTop = Math.max(0, container.clientHeight - el.offsetHeight);
    el.style.left = `${Math.round(Math.clamp(position.left, 0, maxLeft))}px`;
    el.style.top = `${Math.round(Math.clamp(position.top, 0, maxTop))}px`;
  }

  /* -------------------------------------------- */
  /*  Listeners                                   */
  /* -------------------------------------------- */

  #cardFromElement(el) {
    const id = el?.closest("[data-card-id]")?.dataset.cardId;
    return id ? this.hand?.cards.get(id) ?? null : null;
  }

  /* -------------------------------------------- */
  /*  Resizing                                    */
  /* -------------------------------------------- */

  static MIN_WIDTH = 320;
  static MIN_CARD_HEIGHT = 60;
  static MAX_CARD_HEIGHT = 400;
  static DEFAULT_CARD_HEIGHT = 130;

  /** Interface pixels per screen pixel (the UI scale setting can zoom the interface). */
  #scale() {
    const el = this.element;
    if ( !el?.offsetWidth ) return 1;
    return (el.getBoundingClientRect().width / el.offsetWidth) || 1;
  }

  /**
   * Turn a docked dock into a floating panel at the same place on screen.
   * @returns {{left: number, top: number}}  Its position in the interface, in CSS pixels.
   */
  #detach() {
    const el = this.element;
    const iface = document.getElementById("interface");
    const scale = this.#scale();
    const rect = el.getBoundingClientRect();
    const frame = iface.getBoundingClientRect();
    const position = {left: (rect.left - frame.left) / scale, top: (rect.top - frame.top) / scale};
    if ( !el.classList.contains("floating") ) {
      el.style.width = `${el.offsetWidth}px`;
      el.classList.add("floating");
      iface.append(el);
      el.style.left = `${position.left}px`;
      el.style.top = `${position.top}px`;
    }
    return position;
  }

  /**
   * Drag the bottom-right corner handle, like a window: the top-left corner stays where it is, the right edge follows
   * the pointer (width) and the bottom edge follows the pointer (card size).
   * @param {PointerEvent} event
   */
  #onResizeStart(event) {
    if ( event.button !== 0 ) return;
    event.preventDefault();
    event.stopPropagation();
    game.tooltip?.deactivate?.();
    const el = this.element;
    const scale = this.#scale();
    const position = this.#detach();
    const container = el.parentElement;
    const startCard = Number(getSetting("dockCardHeight")) || HandDock.DEFAULT_CARD_HEIGHT;

    // How much the dock grows for each pixel of card height (padding and the fan arc scale with the cards)
    const startHeight = el.offsetHeight;
    el.style.setProperty("--bcm-card-height", `${startCard + 20}px`);
    const growth = Math.max(0.5, (el.offsetHeight - startHeight) / 20);
    el.style.setProperty("--bcm-card-height", `${startCard}px`);

    const start = {x: event.clientX, y: event.clientY, width: el.offsetWidth};
    const maxWidth = Math.max(HandDock.MIN_WIDTH, container.clientWidth - position.left - 4);
    const room = container.clientHeight - position.top - startHeight - 4;
    const maxCard = Math.max(startCard, Math.min(HandDock.MAX_CARD_HEIGHT, startCard + (room / growth)));
    let width = start.width;
    let card = startCard;
    el.classList.add("resizing");

    const onMove = ev => {
      width = Math.clamp(start.width + ((ev.clientX - start.x) / scale), HandDock.MIN_WIDTH, maxWidth);
      card = Math.round(Math.clamp(startCard + ((ev.clientY - start.y) / scale / growth),
        HandDock.MIN_CARD_HEIGHT, maxCard));
      el.style.width = `${Math.round(width)}px`;
      el.style.maxWidth = "none";
      el.style.setProperty("--bcm-card-height", `${card}px`);
    };
    const onUp = async () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      el.classList.remove("resizing");
      await game.settings.set(MODULE_ID, "dockCardHeight", card);
      await this.setState({width: Math.round(width), left: Math.round(position.left), top: Math.round(position.top)});
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  /** Double-click on the handle: back to the automatic width and the default card size. */
  async #onResizeReset(event) {
    event.preventDefault();
    event.stopPropagation();
    await game.settings.set(MODULE_ID, "dockCardHeight", HandDock.DEFAULT_CARD_HEIGHT);
    await this.setState({width: null});
  }

  /**
   * Drag the bar (outside its buttons and menus) to move the dock anywhere on screen.
   * @param {PointerEvent} event
   */
  #onMoveStart(event) {
    if ( event.button !== 0 ) return;
    if ( event.target.closest("button, select, input, a, label, [data-action], [data-field]") ) return;
    const el = this.element;
    const scale = this.#scale();
    const startX = event.clientX;
    const startY = event.clientY;
    let origin = null;
    let position = null;

    const onMove = ev => {
      const dx = (ev.clientX - startX) / scale;
      const dy = (ev.clientY - startY) / scale;
      if ( !origin ) {
        if ( Math.hypot(dx, dy) < 4 ) return; // a click, not a drag
        game.tooltip?.deactivate?.();
        origin = this.#detach();
        el.classList.add("moving");
      }
      const container = el.parentElement;
      position = {
        left: Math.clamp(origin.left + dx, 0, Math.max(0, container.clientWidth - el.offsetWidth)),
        top: Math.clamp(origin.top + dy, 0, Math.max(0, container.clientHeight - el.offsetHeight))
      };
      el.style.left = `${Math.round(position.left)}px`;
      el.style.top = `${Math.round(position.top)}px`;
    };
    const onUp = async () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if ( !position ) return;
      el.classList.remove("moving");
      await this.setState({left: Math.round(position.left), top: Math.round(position.top), width: el.offsetWidth});
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  /** Double-click on the bar: dock it again above the hotbar. */
  async #onDockReset(event) {
    if ( event.target.closest("button, select, input, a, label, [data-action], [data-field]") ) return;
    event.preventDefault();
    await this.setState({left: null, top: null});
  }

  #activateListeners(root) {
    root.addEventListener("pointerdown", event => {
      if ( event.target.closest(".bcm-resize") ) this.#onResizeStart(event);
      else if ( event.target.closest(".bcm-dock-bar") ) this.#onMoveStart(event);
    });
    root.addEventListener("dblclick", event => {
      if ( event.target.closest(".bcm-resize") ) this.#onResizeReset(event);
      else if ( event.target.closest(".bcm-dock-bar") ) this.#onDockReset(event);
    });

    root.addEventListener("click", event => {
      const button = event.target.closest("[data-action]");
      if ( button ) return this.#onAction(event, button.dataset.action);
      const card = this.#cardFromElement(event.target);
      if ( card ) showZoom(card.face === null ? {img: card.img, name: t("Menu.FaceDownCard")} : S.frontData(card));
    });

    root.addEventListener("change", event => {
      const field = event.target.dataset.field;
      if ( field === "hand" ) this.setState({handId: event.target.value});
      else if ( field === "deck" ) this.setState({deckId: event.target.value});
    });

    root.addEventListener("contextmenu", event => {
      const card = this.#cardFromElement(event.target);
      if ( !card ) return;
      event.preventDefault();
      event.stopPropagation();
      game.tooltip?.deactivate?.();
      this.#openCardMenu(card, {x: event.clientX, y: event.clientY});
    });

    root.addEventListener("dragstart", event => {
      const card = this.#cardFromElement(event.target);
      if ( !card ) return;
      game.tooltip?.deactivate?.();
      hidePreview();
      event.dataTransfer.setData("text/plain", JSON.stringify(card.toDragData()));
      event.dataTransfer.effectAllowed = "move";
      const img = event.target.closest("[data-card-id]")?.querySelector("img");
      if ( img ) event.dataTransfer.setDragImage(img, img.width / 2, img.height / 2);
      event.target.closest("[data-card-id]")?.classList.add("dragging");
    });

    root.addEventListener("dragend", event => {
      event.target.closest?.("[data-card-id]")?.classList.remove("dragging");
    });

    root.addEventListener("dragover", event => {
      event.preventDefault();
      root.classList.add("bcm-drop-target");
    });

    root.addEventListener("dragleave", event => {
      if ( !root.contains(event.relatedTarget) ) root.classList.remove("bcm-drop-target");
    });

    root.addEventListener("drop", event => this.#onDrop(event));
  }

  async #onAction(event, action) {
    switch ( action ) {
      case "collapse":
        return this.setState({collapsed: !this.state.collapsed});
      case "hide":
        return game.settings.set(MODULE_ID, "showDock", false);
      case "table":
        return canvas.ready ? canvas[MODULE_ID]?.activate() : null;
      case "manager":
        return registry.openManager?.();
      case "draw": {
        let count = 1;
        if ( event.shiftKey && (S.deckSettings(this.deck).mode !== "reveal") ) {
          count = await foundry.applications.api.DialogV2.prompt({
            window: {title: t("Dialog.DrawManyTitle")},
            content: `<div class="form-group"><label>${t("Dialog.HowMany")}</label>
              <input type="number" name="count" value="2" min="1" step="1" autofocus></div>`,
            ok: {label: t("Dock.Draw"), callback: (ev, button) => Number(button.form.elements.count.value) || 1},
            rejectClose: false
          });
          if ( !count ) return;
        }
        return api.drawFromDeck(this.deck, this.hand, {count});
      }
    }
  }

  async #onDrop(event) {
    event.preventDefault();
    this.element?.classList.remove("bcm-drop-target");
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if ( data?.type !== "Card" ) return;
    const card = await fromUuid(data.uuid);
    const hand = this.hand;
    if ( !card || !hand ) return;

    // Re-order inside the same hand
    if ( card.parent === hand ) {
      const target = this.#cardFromElement(event.target);
      if ( !target || (target === card) ) return;
      const siblings = hand.cards.filter(c => c.id !== card.id);
      const updates = foundry.utils.performIntegerSort(card, {target, siblings})
        .map(u => ({_id: u.target.id, sort: u.update.sort}));
      return hand.updateEmbeddedDocuments("Card", updates);
    }
    return api.moveCards([card], {type: "hand", id: hand.id});
  }

  #openCardMenu(card, position) {
    const hasDeck = !!S.sourceDeck(card);
    const canTable = canvas.ready && !!canvas.scene;
    const items = [
      {icon: "fa-solid fa-magnifying-glass", label: t("Menu.View"),
        onClick: () => showZoom(S.frontData(card))},
      {icon: "fa-solid fa-bolt", label: t("Menu.Activate"),
        onClick: () => api.activateCard(card)},
      {icon: "fa-solid fa-bolt-lightning", label: t("Menu.ActivateDiscard"), visible: hasDeck,
        onClick: () => api.activateCard(card, {then: "discard"})},
      "-",
      {icon: "fa-solid fa-table", label: t("Menu.PlayToTable"), visible: canTable,
        onClick: () => api.placeOnTable(card)},
      {icon: "fa-solid fa-eye-slash", label: t("Menu.PlayFaceDown"), visible: canTable,
        onClick: () => api.placeOnTable(card, {faceDown: true})},
      {icon: "fa-solid fa-bullhorn", label: t("Menu.ShowEveryone"),
        onClick: () => api.showToEveryone(card)},
      "-",
      {icon: "fa-solid fa-gift", label: t("Menu.Give"), submenu: true,
        onClick: () => openMenu(api.giveMenuItems([card]), position, {title: t("Menu.GiveTitle")})},
      {icon: "fa-solid fa-trash-can", label: t("Menu.Discard"), visible: hasDeck,
        onClick: () => api.moveCards([card], {type: "discard"})},
      {icon: "fa-solid fa-box-archive", label: t("Menu.ReturnToDeck"), visible: hasDeck,
        onClick: () => api.moveCards([card], {type: "origin"})}
    ];
    openMenu(items, position, {title: S.frontData(card).name});
  }
}
