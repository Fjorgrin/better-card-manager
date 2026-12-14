import { MODULE_ID, t, esc, getSetting, registry } from "./constants.mjs";
import * as S from "./stacks.mjs";
import * as api from "./api.mjs";
import { openMenu } from "./menu.mjs";
import { showZoom, hidePreview } from "./reveal.mjs";

/**
 * The hand dock: a bar above the hotbar showing the user's hand as a fan of cards,
 * with a deck selector and a one-click Draw button.
 */
export class HandDock {
  constructor() {
    /** @type {HTMLElement|null} */
    this.element = null;
    this.known = new Map(); // handId -> Set of card ids already shown
    this.render = foundry.utils.debounce(this._render.bind(this), 60);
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
    const parent = document.getElementById("ui-bottom");
    if ( !parent ) return;
    if ( !this.element ) {
      this.element = document.createElement("section");
      this.element.id = "bcm-dock";
      this.#activateListeners(this.element);
    }
    if ( this.element.parentElement !== parent ) parent.prepend(this.element);

    const state = this.state;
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
    this.element.style.maxWidth = state.width ? "96vw" : "";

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
      <div class="bcm-resize" data-tooltip="${t("Dock.Resize")}" data-tooltip-direction="UP">
        <i class="fa-solid fa-up-right-and-down-left-from-center"></i></div>
      <div class="bcm-dock-cards">${cardsHTML}${empty ? `<div class="bcm-dock-empty">${empty}</div>` : ""}</div>`;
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

  /**
   * Drag the corner handle: right/left changes the width (the dock stays centred, so it grows on both sides),
   * up/down changes the card height (the dock is anchored at the bottom, so it grows upwards).
   * @param {PointerEvent} event
   */
  #onResizeStart(event) {
    if ( event.button !== 0 ) return;
    event.preventDefault();
    event.stopPropagation();
    game.tooltip?.deactivate?.();
    const el = this.element;
    const start = {
      x: event.clientX,
      y: event.clientY,
      width: el.getBoundingClientRect().width,
      height: Number(getSetting("dockCardHeight")) || HandDock.DEFAULT_CARD_HEIGHT
    };
    let width = start.width;
    let height = start.height;
    el.classList.add("resizing");

    const onMove = ev => {
      width = Math.clamp(start.width + ((ev.clientX - start.x) * 2), HandDock.MIN_WIDTH, window.innerWidth * 0.96);
      const maxHeight = Math.min(HandDock.MAX_CARD_HEIGHT, window.innerHeight * 0.6);
      height = Math.round(Math.clamp(start.height - (ev.clientY - start.y), HandDock.MIN_CARD_HEIGHT, maxHeight));
      el.style.width = `${Math.round(width)}px`;
      el.style.maxWidth = "96vw";
      el.style.setProperty("--bcm-card-height", `${height}px`);
    };
    const onUp = async () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      el.classList.remove("resizing");
      await game.settings.set(MODULE_ID, "dockCardHeight", height);
      await this.setState({width: Math.round(width)});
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

  #activateListeners(root) {
    root.addEventListener("pointerdown", event => {
      if ( event.target.closest(".bcm-resize") ) this.#onResizeStart(event);
    });
    root.addEventListener("dblclick", event => {
      if ( event.target.closest(".bcm-resize") ) this.#onResizeReset(event);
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
