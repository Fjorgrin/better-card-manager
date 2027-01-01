import { MODULE_ID, t, getSetting, registry } from "./constants.mjs";
import * as S from "./stacks.mjs";
import * as api from "./api.mjs";
import { canControlTableCard, canRevealTableCard, canPeekTableCard, canMoveStack } from "./ops.mjs";
import { openMenu } from "./menu.mjs";
import { showPreview, hidePreview, showZoom } from "./reveal.mjs";

const { InteractionLayer } = foundry.canvas.layers;
const { MouseInteractionManager } = foundry.canvas.interaction;

/**
 * The card table: a dedicated canvas layer which draws the cards of the current scene's table pile.
 * Cards stay real Card documents (in a BCM-managed pile per scene); their position, rotation, z-order
 * and lock state are stored in flags.bcm.table.
 */
export class CardTableLayer extends InteractionLayer {

  /** @type {Map<string, TableCard>} */
  cards = new Map();

  /** @type {Set<string>} Ids of the selected cards. */
  selected = new Set();

  /** @type {Map<string, TableStack>} Decks and piles placed on this table, by stack id. */
  stacks = new Map();

  static get layerOptions() {
    return foundry.utils.mergeObject(super.layerOptions, {name: MODULE_ID, zIndex: 450});
  }

  static prepareSceneControls() {
    return {
      name: MODULE_ID,
      order: 12,
      title: "BCM.Controls.Group",
      layer: MODULE_ID,
      icon: "fa-solid fa-cards",
      visible: true,
      activeTool: "cards",
      onChange: (event, active) => {
        if ( active ) canvas[MODULE_ID]?.activate();
      },
      onToolChange: () => {},
      tools: {
        // Not named "select": the core canvas draws its own selection box for a tool with that name
        cards: {
          name: "cards",
          order: 1,
          title: "BCM.Controls.Select",
          icon: "fa-solid fa-hand-pointer"
        },
        faceDown: {
          name: "faceDown",
          order: 5,
          title: "BCM.Controls.FaceDown",
          icon: "fa-solid fa-eye-slash",
          toggle: true,
          active: !!getSetting("playFaceDown"),
          onChange: (event, active) => game.settings.set(MODULE_ID, "playFaceDown", active)
        },
        dock: {
          name: "dock",
          order: 2,
          title: "BCM.Controls.Dock",
          icon: "fa-solid fa-hand",
          button: true,
          onChange: () => registry.dock?.toggleVisible()
        },
        manager: {
          name: "manager",
          order: 3,
          title: "BCM.Controls.Manager",
          icon: "fa-solid fa-sliders",
          button: true,
          visible: game.user.isGM,
          onChange: () => registry.openManager?.()
        },
        clear: {
          name: "clear",
          order: 4,
          title: "BCM.Controls.Clear",
          icon: "fa-solid fa-broom",
          button: true,
          visible: game.user.isGM,
          onChange: () => api.clearTable()
        }
      }
    };
  }

  /** The table pile of the scene being viewed. */
  get pile() {
    return S.getTablePile(canvas.scene);
  }

  get selectedCards() {
    return [...this.selected].map(id => this.cards.get(id)).filter(Boolean);
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @override */
  async _draw(options) {
    this.cards.clear();
    this.stacks.clear();
    this.selected.clear();
    this.cardContainer = this.addChild(new PIXI.Container());
    this.cardContainer.sortableChildren = true;
    await this.syncAll();
  }

  /** @override */
  async _tearDown(options) {
    hidePreview();
    this._box = null;
    this._boxGraphics = null;
    this.cards.clear();
    this.stacks.clear();
    this.selected.clear();
    this.dropTarget = null;
    this.cardContainer = null;
    return super._tearDown(options);
  }

  /** Keep the texts of the decks and piles on the table readable after the view turned. */
  orientTexts() {
    for ( const stack of this.stacks.values() ) stack.orientText();
  }

  /** Re-create the drawn cards from the table pile of the current scene. */
  async syncAll() {
    if ( !this.cardContainer ) return;
    const pile = this.pile;
    const wanted = new Set();
    const promises = [];
    for ( const card of pile?.cards ?? [] ) {
      if ( !card.getFlag(MODULE_ID, "table") ) continue;
      wanted.add(card.id);
      promises.push(this.syncCard(card));
    }
    for ( const id of [...this.cards.keys()] ) if ( !wanted.has(id) ) this.removeCard(id);

    // Decks and piles placed on this scene
    const wantedStacks = new Set();
    for ( const stack of S.placedStacks(canvas.scene) ) {
      wantedStacks.add(stack.id);
      promises.push(this.syncStack(stack));
    }
    for ( const id of [...this.stacks.keys()] ) if ( !wantedStacks.has(id) ) this.removeStack(id);
    await Promise.all(promises);
  }

  async syncStack(stack) {
    if ( !this.cardContainer ) return;
    let obj = this.stacks.get(stack.id);
    if ( !obj ) {
      obj = new TableStack(this, stack);
      this.stacks.set(stack.id, obj);
      this.cardContainer.addChild(obj);
    } else obj.stack = stack;
    await obj.refresh();
  }

  removeStack(id) {
    const obj = this.stacks.get(id);
    if ( !obj ) return;
    if ( obj.hovered ) hidePreview();
    if ( this.dropTarget === obj ) this.dropTarget = null;
    obj.destroy({children: true});
    this.stacks.delete(id);
  }

  /**
   * The deck or pile under a point of the scene, if any.
   * @param {{x: number, y: number}} point   Scene coordinates.
   * @param {TableStack} [exclude]
   * @returns {TableStack|null}
   */
  stackAt(point, exclude) {
    const objs = [...this.stacks.values()].filter(o => (o !== exclude) && !o.destroyed)
      .sort((a, b) => b.zIndex - a.zIndex);
    return objs.find(o => o.containsPoint(point)) ?? null;
  }

  /**
   * The deck or pile that cards dropped at a point would go into: the top stack there, if the user can use it.
   * A deck the user cannot draw from (or its discard pile) is not a drop target: the cards land on the table.
   * @param {{x: number, y: number}} point
   * @param {TableStack} [exclude]
   * @returns {TableStack|null}
   */
  dropTargetAt(point, exclude) {
    const obj = this.stackAt(point, exclude);
    return obj?.usable ? obj : null;
  }

  /** Highlight the deck or pile a dragged card would be dropped into. */
  setDropTarget(obj) {
    if ( this.dropTarget === obj ) return;
    const previous = this.dropTarget;
    this.dropTarget = obj ?? null;
    previous?.refreshFrame();
    obj?.refreshFrame();
  }

  async syncCard(card) {
    if ( !this.cardContainer ) return;
    if ( !card.getFlag(MODULE_ID, "table") ) return this.removeCard(card.id);
    let obj = this.cards.get(card.id);
    if ( !obj ) {
      obj = new TableCard(this, card);
      this.cards.set(card.id, obj);
      this.cardContainer.addChild(obj);
    } else obj.card = card;
    await obj.refresh();
  }

  removeCard(id) {
    const obj = this.cards.get(id);
    if ( !obj ) return;
    this.selected.delete(id);
    if ( obj.hovered ) hidePreview();
    obj.destroy({children: true});
    this.cards.delete(id);
  }

  /** Hook handler: a Card was created, updated or deleted somewhere. */
  onCardChange(card, action) {
    if ( !this.cardContainer ) return;
    this.onStackContentChange(card.parent);
    const pile = this.pile;
    if ( !pile || (card.parent !== pile) ) {
      // A card that left the table is deleted from the pile, which is handled below.
      return;
    }
    if ( action === "delete" ) this.removeCard(card.id);
    else this.syncCard(card);
  }

  /** Hook handler: the cards inside a deck or pile changed, so its count or top card may have too. */
  onStackContentChange(stack) {
    this.stacks.get(stack?.id)?.refresh();
  }

  /* -------------------------------------------- */
  /*  Selection                                   */
  /* -------------------------------------------- */

  select(obj, {additive = false} = {}) {
    if ( !additive ) this.releaseAll();
    this.selected.add(obj.card.id);
    obj.setSelected(true);
  }

  release(obj) {
    this.selected.delete(obj.card.id);
    obj.setSelected(false);
  }

  releaseAll() {
    for ( const id of this.selected ) this.cards.get(id)?.setSelected(false);
    this.selected.clear();
  }

  /* -------------------------------------------- */
  /*  Bulk actions                                */
  /* -------------------------------------------- */

  movable(objs) {
    return objs.filter(o => canControlTableCard(game.user, o.card));
  }

  /**
   * The cards the user can flip, take, give or discard (see canRevealTableCard).
   * @param {TableCard[]} objs
   * @param {object} [options]
   * @param {boolean} [options.warn=false]  Tell the user when other players' face-down cards were left out
   * @returns {TableCard[]}
   */
  revealable(objs, {warn = false} = {}) {
    const allowed = objs.filter(o => canRevealTableCard(game.user, o.card));
    if ( warn && objs.some(o => canControlTableCard(game.user, o.card) && !canRevealTableCard(game.user, o.card)) ) {
      ui.notifications.warn(t("Notify.FaceDownProtected"));
    }
    return allowed;
  }

  async rotate(objs, delta) {
    const updates = this.movable(objs).map(o => ({id: o.card.id, rotation: (o.data.rotation ?? 0) + delta}));
    return api.updateTable(updates);
  }

  /** Lowest and highest z-order on the table, cards and stacks together. */
  sortRange() {
    let min = 0;
    let max = 0;
    for ( const o of [...this.cards.values(), ...this.stacks.values()] ) {
      min = Math.min(min, o.data.sort ?? 0);
      max = Math.max(max, o.data.sort ?? 0);
    }
    return {min, max};
  }

  async bringToFront(objs) {
    const {max} = this.sortRange();
    const sorted = this.movable(objs).sort((a, b) => (a.data.sort ?? 0) - (b.data.sort ?? 0));
    return api.updateTable(sorted.map((o, i) => ({id: o.card.id, sort: max + 1 + i})));
  }

  async sendToBack(objs) {
    const {min} = this.sortRange();
    const sorted = this.movable(objs).sort((a, b) => (a.data.sort ?? 0) - (b.data.sort ?? 0));
    return api.updateTable(sorted.map((o, i) => ({id: o.card.id, sort: min - sorted.length + i})));
  }

  async setLocked(objs, locked) {
    return api.updateTable(objs.map(o => ({id: o.card.id, locked})));
  }

  /** Context menu for the selected cards. */
  openCardMenu(objs, position) {
    const cards = objs.map(o => o.card);
    const single = cards.length === 1 ? cards[0] : null;
    const anyLocked = objs.some(o => o.data.locked);
    const canActivate = !!single && canRevealTableCard(game.user, single);
    const canPeek = !!single && ((single.face !== null) || canPeekTableCard(game.user, single));
    const canMove = this.movable(objs).length > 0;
    // Cards the user can flip or take off the table; the others in the selection are left where they are
    const usable = this.revealable(objs).map(o => o.card);
    const act = fn => () => fn(this.revealable(objs, {warn: true}).map(o => o.card));
    const canUse = usable.length > 0;
    const haveDeck = canUse && usable.every(c => S.sourceDeck(c));
    const title = single ? (single.face === null ? t("Menu.FaceDownCard") : single.name)
      : t("Menu.SelectedCount", {count: cards.length});
    const items = [
      {icon: "fa-solid fa-bolt", label: t("Menu.Activate"), visible: canActivate,
        onClick: () => api.activateCard(single)},
      {icon: "fa-solid fa-bolt-lightning", label: t("Menu.ActivateDiscard"),
        visible: canActivate && !!S.sourceDeck(single), onClick: () => api.activateCard(single, {then: "discard"})},
      "-",
      {icon: "fa-solid fa-repeat", label: t("Menu.Flip"), visible: canUse, onClick: act(api.flipCards)},
      {icon: "fa-solid fa-rotate-right", label: t("Menu.RotateRight"), visible: canMove,
        onClick: () => this.rotate(objs, 90)},
      {icon: "fa-solid fa-rotate-left", label: t("Menu.RotateLeft"), visible: canMove,
        onClick: () => this.rotate(objs, -90)},
      {icon: "fa-solid fa-magnifying-glass", label: t("Menu.View"),
        visible: canPeek, onClick: () => showZoom({...S.frontData(single), reversed: S.isReversed(single)})},
      {icon: "fa-solid fa-bullhorn", label: t("Menu.ShowEveryone"),
        visible: !!single && (single.face !== null), onClick: () => api.showToEveryone(single)},
      "-",
      {icon: "fa-solid fa-hand", label: t("Menu.TakeToHand"), visible: canUse, onClick: act(api.takeToHand)},
      {icon: "fa-solid fa-gift", label: t("Menu.Give"), submenu: true, visible: canUse,
        onClick: act(list => openMenu(api.giveMenuItems(list), position, {title: t("Menu.GiveTitle")}))},
      {icon: "fa-solid fa-trash-can", label: t("Menu.Discard"), visible: haveDeck,
        onClick: act(list => api.moveCards(list, {type: "discard"}))},
      {icon: "fa-solid fa-box-archive", label: t("Menu.ReturnToDeck"), visible: haveDeck,
        onClick: act(list => api.moveCards(list, {type: "origin"}))},
      "-",
      {icon: "fa-solid fa-arrow-up", label: t("Menu.BringFront"), visible: canMove,
        onClick: () => this.bringToFront(objs)},
      {icon: "fa-solid fa-arrow-down", label: t("Menu.SendBack"), visible: canMove,
        onClick: () => this.sendToBack(objs)},
      {icon: anyLocked ? "fa-solid fa-lock-open" : "fa-solid fa-lock",
        label: anyLocked ? t("Menu.Unlock") : t("Menu.Lock"),
        visible: game.user.isGM, onClick: () => this.setLocked(objs, !anyLocked)}
    ];
    openMenu(items, position, {title});
  }

  /** Context menu of a deck or pile on the table. */
  openStackMenu(obj, position) {
    const stack = obj.stack;
    const isDeck = stack.type === "deck";
    const isGM = game.user.isGM;
    const canMove = canMoveStack(game.user, stack, obj.data);
    const canRemove = isGM || stack.testUserPermission(game.user, "OWNER") || (obj.data.placedBy === game.user.id);
    const top = obj.top;
    const beside = {x: obj.x + (obj.w * 1.15), y: obj.y};
    const items = [];
    if ( isDeck ) {
      const settings = S.deckSettings(stack);
      const canDraw = S.canUserDraw(stack, game.user);
      const hand = registry.dock?.hand ?? S.findHand(game.user.id);
      items.push(
        {icon: settings.mode === "reveal" ? "fa-solid fa-wand-sparkles" : "fa-solid fa-hand-holding",
          label: settings.mode === "reveal" ? t("Menu.DrawReveal") : t("Menu.DrawToHand"),
          visible: canDraw && !!top, onClick: () => api.drawFromDeck(stack, hand)},
        ...api.tableChoices(getSetting("playFaceDown") ? "Menu.DrawToTableFaceUp" : "Menu.DrawToTable",
          "Menu.DrawToTableFaceDown").map(c => ({icon: c.icon, label: c.label, visible: canDraw && !!top,
          onClick: () => api.drawToTable(stack, {...beside, faceDown: c.faceDown})})),
        "-",
        {icon: "fa-solid fa-shuffle", label: t("Manager.Shuffle"),
          visible: isGM || stack.testUserPermission(game.user, "OWNER"),
          onClick: () => api.request("shuffle", {deckId: stack.id})},
        {icon: "fa-solid fa-share-nodes", label: t("Menu.Deal"), visible: isGM,
          onClick: () => registry.dealDialog?.(stack)},
        {icon: "fa-solid fa-hand-point-right", label: t("Menu.ForceDraw"), visible: isGM && !!top,
          onClick: () => registry.forceDrawDialog?.(stack)},
        {icon: "fa-solid fa-gear", label: t("Manager.DeckSettings"), visible: isGM,
          onClick: () => registry.openDeckSettings?.(stack)},
        {icon: "fa-solid fa-trash-can-arrow-up", label: t("Menu.PlaceDiscard"), visible: isGM,
          onClick: () => api.placeDiscardAt(stack, {x: obj.x + (obj.w * 1.3), y: obj.y})}
      );
    } else {
      const deck = game.cards.get(stack.getFlag(MODULE_ID, "discardOf"));
      items.push(
        {icon: "fa-solid fa-hand", label: t("Menu.TakeTop"), visible: !!top && obj.canPull(game.user),
          onClick: () => api.takeToHand([top])},
        {icon: "fa-solid fa-magnifying-glass", label: t("Menu.ViewTop"), visible: !!top && (top.face !== null),
          onClick: () => showZoom(S.frontData(top))},
        {icon: "fa-solid fa-folder-open", label: t("Menu.OpenPile"),
          visible: stack.testUserPermission(game.user, "OBSERVER"), onClick: () => stack.sheet.render(true)},
        {icon: "fa-solid fa-arrows-rotate", label: t("Menu.ShuffleBack"),
          visible: !!deck && !!stack.cards.size && S.canUserDraw(deck, game.user),
          onClick: () => api.shuffleBack(stack)}
      );
    }
    items.push(
      "-",
      {icon: "fa-solid fa-arrow-up", label: t("Menu.BringFront"), visible: canMove,
        onClick: () => api.updateStack(stack, {sort: this.sortRange().max + 1})},
      {icon: "fa-solid fa-arrow-down", label: t("Menu.SendBack"), visible: canMove,
        onClick: () => api.updateStack(stack, {sort: this.sortRange().min - 1})},
      {icon: obj.data.locked ? "fa-solid fa-lock-open" : "fa-solid fa-lock",
        label: obj.data.locked ? t("Menu.Unlock") : t("Menu.Lock"), visible: isGM,
        onClick: () => api.updateStack(stack, {locked: !obj.data.locked})},
      {icon: "fa-solid fa-xmark", label: t("Menu.RemoveFromTable"), visible: canRemove,
        onClick: () => api.removeStackFromTable(stack)},
      "-",
      {icon: "fa-solid fa-circle-info", label: t(isDeck ? "Menu.DeckHint" : "Menu.PileHint"), disabled: true}
    );
    openMenu(items, position, {title: `${stack.name} · ${t("Menu.CardsCount", {count: obj.count})}`});
  }

  /* -------------------------------------------- */
  /*  Layer events                                */
  /* -------------------------------------------- */

  /** @override */
  _deactivate() {
    this.releaseAll();
    hidePreview();
  }

  /** @override */
  _onClickLeft(event) {
    this.releaseAll();
  }

  /** @override */
  _canDragLeftStart(user, event) {
    return true;
  }

  /** Start a selection box on empty space. */
  _onDragLeftStart(event) {
    const origin = event.interactionData.origin;
    this._box = {x: origin.x, y: origin.y, additive: event.shiftKey || event.ctrlKey || event.metaKey};
    this._boxGraphics ??= this.addChild(new PIXI.Graphics());
    this._boxGraphics.clear();
  }

  _onDragLeftMove(event) {
    if ( !this._box ) return;
    const dest = event.interactionData.destination;
    const r = this.#boxRect(dest);
    const g = this._boxGraphics;
    g.clear();
    g.lineStyle(2, 0xff9829, 0.9).beginFill(0xff9829, 0.08).drawRect(r.x, r.y, r.width, r.height).endFill();
  }

  _onDragLeftDrop(event) {
    if ( !this._box ) return;
    const r = this.#boxRect(event.interactionData.destination);
    if ( !this._box.additive ) this.releaseAll();
    for ( const obj of this.cards.values() ) {
      if ( r.contains(obj.x, obj.y) ) this.select(obj, {additive: true});
    }
    this._onDragLeftCancel(event);
  }

  _onDragLeftCancel(event) {
    this._box = null;
    this._boxGraphics?.clear();
  }

  #boxRect(dest) {
    const {x, y} = this._box;
    return new PIXI.Rectangle(Math.min(x, dest.x), Math.min(y, dest.y), Math.abs(dest.x - x), Math.abs(dest.y - y));
  }

  /** @override */
  _onDeleteKey(event) {
    if ( !this.selected.size ) return false;
    const cards = this.revealable(this.selectedCards, {warn: true}).map(o => o.card).filter(c => S.sourceDeck(c));
    if ( cards.length ) api.moveCards(cards, {type: "discard"});
    return true;
  }

  /** @override */
  _onDismissKey(event) {
    if ( !this.selected.size ) return false;
    this.releaseAll();
    return true;
  }

  /** @override */
  _onSelectAllKey(event) {
    for ( const obj of this.cards.values() ) this.select(obj, {additive: true});
    return true;
  }
}

/* -------------------------------------------- */
/*  Card display object                         */
/* -------------------------------------------- */

const DOCK_HIGHLIGHT = "bcm-drop-target";

function isOverDock(event) {
  const dock = document.getElementById("bcm-dock");
  if ( !dock || dock.classList.contains("hidden") ) return false;
  const x = event.clientX ?? event.nativeEvent?.clientX;
  const y = event.clientY ?? event.nativeEvent?.clientY;
  if ( (x === undefined) || (y === undefined) ) return false;
  const r = dock.getBoundingClientRect();
  return (x >= r.left) && (x <= r.right) && (y >= r.top) && (y <= r.bottom);
}

/**
 * A card drawn on the table. It is a plain PIXI container driven by a core MouseInteractionManager,
 * so clicks, double-clicks, right-clicks and drags behave like other canvas objects.
 */
class TableCard extends PIXI.Container {
  constructor(layer, card) {
    super();
    this.layer = layer;
    this.card = card;
    this.hovered = false;
    this.selected = false;
    this.initialized = false;
    this.w = 0;
    this.h = 0;
    this._src = null;
    this._drag = null;

    this.shadow = this.addChild(new PIXI.Graphics());
    this.sprite = this.addChild(new PIXI.Sprite(PIXI.Texture.EMPTY));
    this.sprite.anchor.set(0.5);
    this.frame = this.addChild(new PIXI.Graphics());
    this.lockBadge = this.addChild(new PIXI.Graphics());

    this.eventMode = "static";
    this.cursor = "pointer";

    this.mouse = new MouseInteractionManager(this, canvas.stage, {
      dragLeftStart: user => canControlTableCard(user, this.card)
    }, {
      hoverIn: this._onHoverIn,
      hoverOut: this._onHoverOut,
      clickLeft: this._onClickLeft,
      unclickLeft: event => event.stopPropagation(),
      unclickRight: event => event.stopPropagation(),
      clickLeft2: this._onClickLeft2,
      clickRight: this._onClickRight,
      dragLeftStart: this._onDragLeftStart,
      dragLeftMove: this._onDragLeftMove,
      dragLeftDrop: this._onDragLeftDrop,
      dragLeftCancel: this._onDragLeftCancel,
      dragRightStart: event => canvas._onDragRightStart(event),
      dragRightMove: event => canvas._onDragRightMove(event),
      dragRightDrop: event => canvas._onDragRightDrop(event),
      dragRightCancel: event => canvas._onDragRightCancel(event)
    });
    this.mouse.activate();
  }

  /** The table data of this card. */
  get data() {
    return this.card.getFlag(MODULE_ID, "table") ?? {};
  }

  /** Grid-based size of the card: explicit card/deck dimensions, otherwise the image aspect ratio. */
  #computeSize(texture) {
    const grid = canvas.grid.size;
    const height = Number(getSetting("tableCardHeight")) || 2;
    const source = S.sourceDeck(this.card);
    const cw = this.card.width ?? source?.width;
    const ch = this.card.height ?? source?.height;
    if ( cw && ch ) {
      const scale = (height * grid) / (ch * grid);
      return {w: cw * grid * scale, h: height * grid};
    }
    const ratio = (texture?.valid && texture.height) ? (texture.width / texture.height) : (2 / 3);
    return {w: height * grid * ratio, h: height * grid};
  }

  async refresh() {
    const data = this.data;
    const src = this.card.img;
    if ( src !== this._src ) {
      this._src = src;
      let texture = null;
      try {
        texture = await foundry.canvas.loadTexture(src);
      } catch(err) {
        console.warn(`${MODULE_ID} | Could not load card image ${src}`, err);
      }
      if ( this.destroyed || (this._src !== src) ) return;
      this.sprite.texture = texture ?? PIXI.Texture.WHITE;
    }
    if ( this.destroyed ) return;
    const {w, h} = this.#computeSize(this.sprite.texture);
    this.w = w;
    this.h = h;
    this.sprite.width = w;
    this.sprite.height = h;
    this.hitArea = new PIXI.Rectangle(-w / 2, -h / 2, w, h);
    this.zIndex = data.sort ?? 0;
    this.#drawShadow();
    this.#drawFrame();
    this.#drawLock(!!data.locked);

    const x = data.x ?? 0;
    const y = data.y ?? 0;
    const angle = data.rotation ?? 0;
    if ( this._drag ) return;
    if ( !this.initialized ) {
      this.position.set(x, y);
      this.angle = angle;
      this.initialized = true;
      return;
    }
    // Animate towards the new state, rotating along the shortest arc
    let delta = ((angle - this.angle) % 360 + 540) % 360 - 180;
    const targetAngle = this.angle + delta;
    const name = `${MODULE_ID}.card.${this.card.id}`;
    const Anim = foundry.canvas.animation.CanvasAnimation;
    Anim.terminateAnimation(name);
    Anim.animate([
      {parent: this, attribute: "x", to: x},
      {parent: this, attribute: "y", to: y},
      {parent: this, attribute: "angle", to: targetAngle}
    ], {name, duration: 220, context: this});
  }

  setSelected(selected) {
    this.selected = selected;
    if ( !this.destroyed ) this.#drawFrame();
  }

  #drawShadow() {
    const {w, h} = this;
    const r = Math.min(w, h) * 0.05;
    this.shadow.clear();
    this.shadow.beginFill(0x000000, 0.35).drawRoundedRect((-w / 2) + 5, (-h / 2) + 7, w, h, r).endFill();
  }

  #drawFrame() {
    const {w, h} = this;
    const r = Math.min(w, h) * 0.05;
    this.frame.clear();
    if ( this.selected ) this.frame.lineStyle(4, 0xff9829, 1).drawRoundedRect(-w / 2, -h / 2, w, h, r);
    else if ( this.hovered ) this.frame.lineStyle(2, 0xffffff, 0.9).drawRoundedRect(-w / 2, -h / 2, w, h, r);
  }

  #drawLock(locked) {
    const g = this.lockBadge;
    g.clear();
    if ( !locked ) return;
    const s = Math.max(10, Math.min(this.w, this.h) * 0.12);
    const cx = (this.w / 2) - s;
    const cy = (-this.h / 2) + s;
    g.beginFill(0x000000, 0.7).drawCircle(cx, cy, s * 0.9).endFill();
    g.lineStyle(Math.max(2, s * 0.15), 0xffffff, 1);
    g.drawRect(cx - (s * 0.4), cy - (s * 0.05), s * 0.8, s * 0.55);
    g.arc(cx, cy - (s * 0.05), s * 0.28, Math.PI, 0);
  }

  /* -------------------------------------------- */
  /*  Interaction callbacks (this = TableCard)    */
  /* -------------------------------------------- */

  _onHoverIn(event) {
    this.hovered = true;
    this.#drawFrame();
    // A face-down card shows its back to everyone, GM included: hovering never reveals it
    // (the GM and who played it can still look at it on purpose with "Look closer" in its menu)
    if ( this.card.face !== null ) showPreview({...S.frontData(this.card), reversed: S.isReversed(this.card)});
    else showPreview({img: this.card.img, name: t("Menu.FaceDownCard")});
  }

  _onHoverOut(event) {
    this.hovered = false;
    if ( !this.destroyed ) this.#drawFrame();
    hidePreview();
  }

  _onClickLeft(event) {
    event.stopPropagation();
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    if ( additive ) {
      if ( this.selected ) this.layer.release(this);
      else this.layer.select(this, {additive: true});
    }
    else if ( !this.selected ) this.layer.select(this);
  }

  _onClickLeft2(event) {
    event.stopPropagation();
    if ( !this.selected ) this.layer.select(this);
    api.flipCards(this.layer.revealable(this.layer.selectedCards, {warn: true}).map(o => o.card));
  }

  _onClickRight(event) {
    event.stopPropagation();
    if ( !this.selected ) this.layer.select(this);
    hidePreview();
    const x = event.clientX ?? event.nativeEvent?.clientX ?? 0;
    const y = event.clientY ?? event.nativeEvent?.clientY ?? 0;
    this.layer.openCardMenu(this.layer.selectedCards, {x, y});
  }

  _onDragLeftStart(event) {
    if ( !this.selected ) this.layer.select(this);
    hidePreview();
    const objs = this.layer.movable(this.layer.selectedCards);
    const origin = event.interactionData.origin;
    const drag = {origin: {x: origin.x, y: origin.y}, items: objs.map(o => ({o, x: o.x, y: o.y, z: o.zIndex}))};
    for ( const item of drag.items ) {
      item.o._drag = drag;
      item.o.alpha = 0.85;
      item.o.zIndex = 1e6 + item.z;
    }
    this._dragGroup = drag;
  }

  _onDragLeftMove(event) {
    const drag = this._dragGroup;
    if ( !drag ) return;
    const dest = event.interactionData.destination;
    const dx = dest.x - drag.origin.x;
    const dy = dest.y - drag.origin.y;
    for ( const {o, x, y} of drag.items ) o.position.set(x + dx, y + dy);
    const overDock = isOverDock(event);
    document.getElementById("bcm-dock")?.classList.toggle(DOCK_HIGHLIGHT, overDock);
    this.layer.setDropTarget(overDock ? null : this.layer.dropTargetAt(dest));
  }

  async _onDragLeftDrop(event) {
    const drag = this._dragGroup;
    this._dragGroup = null;
    if ( !drag ) return;
    const overDock = isOverDock(event);
    document.getElementById("bcm-dock")?.classList.remove(DOCK_HIGHLIGHT);
    this.layer.setDropTarget(null);
    for ( const item of drag.items ) {
      item.o._drag = null;
      item.o.alpha = 1;
      item.o.zIndex = item.z;
    }
    // Dropped onto the hand dock, or onto a deck or pile on the table: the cards leave the table
    const dest = event.interactionData?.destination;
    const target = (dest && !overDock) ? this.layer.dropTargetAt(dest) : null;
    if ( overDock || target ) {
      for ( const {o, x, y} of drag.items ) if ( !o.destroyed ) o.position.set(x, y);
      const cards = this.layer.revealable(drag.items.map(i => i.o), {warn: true}).map(o => o.card);
      if ( !cards.length ) return;
      if ( overDock ) await api.takeToHand(cards);
      else await api.dropCardsOnStack(cards, target.stack);
      return;
    }

    // Use the release point, not the last move event, so fast drags land where the pointer is
    if ( dest ) {
      const dx = dest.x - drag.origin.x;
      const dy = dest.y - drag.origin.y;
      for ( const {o, x, y} of drag.items ) o.position.set(x + dx, y + dy);
    }
    const updates = drag.items.map(({o}) => ({id: o.card.id, x: o.x, y: o.y}));
    const result = await api.updateTable(updates);
    if ( !result ) for ( const {o, x, y} of drag.items ) if ( !o.destroyed ) o.position.set(x, y);
  }

  _onDragLeftCancel(event) {
    const drag = this._dragGroup;
    this._dragGroup = null;
    document.getElementById("bcm-dock")?.classList.remove(DOCK_HIGHLIGHT);
    this.layer.setDropTarget(null);
    if ( !drag ) return;
    for ( const {o, x, y, z} of drag.items ) {
      if ( o.destroyed ) continue;
      o._drag = null;
      o.alpha = 1;
      o.zIndex = z;
      o.position.set(x, y);
    }
  }

  /** @override */
  destroy(options) {
    if ( this.card ) foundry.canvas.animation.CanvasAnimation.terminateAnimation(`${MODULE_ID}.card.${this.card.id}`);
    return super.destroy(options);
  }
}

/* -------------------------------------------- */
/*  Deck or pile display object                 */
/* -------------------------------------------- */

const TextClass = () => foundry.canvas.containers?.PreciseText ?? PIXI.Text;

/**
 * A deck or a pile placed on the table. A deck shows its back, a pile shows its top card.
 * Both show their thickness, name and card count.
 * Drag: take the top card (drop it on the table or on the hand dock). Shift+drag: move the stack.
 * Double-click: draw (deck) or take the top card (pile).
 */
class TableStack extends PIXI.Container {
  constructor(layer, stack) {
    super();
    this.layer = layer;
    this.stack = stack;
    this.hovered = false;
    this.initialized = false;
    this.w = 0;
    this.h = 0;
    this._src = undefined;
    this._drag = null;

    this.thickness = this.addChild(new PIXI.Graphics());
    this.sprite = this.addChild(new PIXI.Sprite(PIXI.Texture.EMPTY));
    this.sprite.anchor.set(0.5);
    this.outline = this.addChild(new PIXI.Graphics());
    this.frame = this.addChild(new PIXI.Graphics());
    this.badge = this.addChild(new PIXI.Graphics());
    const Text = TextClass();
    this.countText = this.addChild(new Text("", {fontFamily: "Signika", fontSize: 24, fontWeight: "bold",
      fill: 0x1b1208}));
    this.countText.anchor.set(0.5);
    this.label = this.addChild(new Text("", {fontFamily: "Signika", fontSize: 20, fill: 0xffffff,
      stroke: 0x000000, strokeThickness: 4, align: "center"}));
    this.label.anchor.set(0.5, 0);
    this.lockBadge = this.addChild(new PIXI.Graphics());

    this.eventMode = "static";
    this.cursor = "grab";

    this.mouse = new MouseInteractionManager(this, canvas.stage, {}, {
      hoverIn: this._onHoverIn,
      hoverOut: this._onHoverOut,
      clickLeft: this._onClickLeft,
      clickLeft2: this._onClickLeft2,
      clickRight: this._onClickRight,
      unclickLeft: event => event.stopPropagation(),
      unclickRight: event => event.stopPropagation(),
      dragLeftStart: this._onDragLeftStart,
      dragLeftMove: this._onDragLeftMove,
      dragLeftDrop: this._onDragLeftDrop,
      dragLeftCancel: this._onDragLeftCancel,
      dragRightStart: event => canvas._onDragRightStart(event),
      dragRightMove: event => canvas._onDragRightMove(event),
      dragRightDrop: event => canvas._onDragRightDrop(event),
      dragRightCancel: event => canvas._onDragRightCancel(event)
    });
    this.mouse.activate();
  }

  get data() {
    return S.placementOf(this.stack, canvas.scene) ?? {};
  }

  get isDeck() {
    return this.stack.type === "deck";
  }

  get count() {
    return this.isDeck ? this.stack.availableCards.length : this.stack.cards.size;
  }

  get top() {
    return S.topCard(this.stack);
  }

  /** Can the current user do anything with this stack? If not, it is only shown (no menu, no drag, no drop). */
  get usable() {
    return S.canUseStack(this.stack, game.user);
  }

  /** Can the user take the top card of this stack? */
  canPull(user) {
    if ( user.isGM ) return true;
    if ( this.isDeck ) return S.canUserDraw(this.stack, user);
    if ( this.stack.getFlag(MODULE_ID, "discardOf") ) return S.canUseStack(this.stack, user);
    return this.stack.testUserPermission(user, "OWNER");
  }

  /** Is a point of the scene inside this stack? */
  containsPoint(point) {
    const local = this.toLocal(new PIXI.Point(point.x, point.y), canvas.stage);
    return this.hitArea?.contains(local.x, local.y) ?? false;
  }

  /** The image shown: the deck back, or the top card of a pile. */
  #displaySrc() {
    const top = this.top;
    if ( this.isDeck ) {
      return this.stack.img || top?.back?.img || this.stack.cards.contents[0]?.back?.img || "icons/svg/card-hand.svg";
    }
    return top?.img ?? null;
  }

  async refresh() {
    const data = this.data;
    const src = this.#displaySrc();
    if ( src !== this._src ) {
      this._src = src;
      let texture = null;
      if ( src ) {
        try {
          texture = await foundry.canvas.loadTexture(src);
        } catch(err) {
          console.warn(`${MODULE_ID} | Could not load stack image ${src}`, err);
        }
      }
      if ( this.destroyed || (this._src !== src) ) return;
      this.sprite.texture = texture ?? PIXI.Texture.EMPTY;
    }
    if ( this.destroyed ) return;

    // Size: like the cards on the table
    const grid = canvas.grid.size;
    const height = (Number(getSetting("tableCardHeight")) || 2) * grid;
    const tex = this.sprite.texture;
    const ratio = (tex?.valid && tex.height && (tex !== PIXI.Texture.EMPTY)) ? (tex.width / tex.height) : (2 / 3);
    const w = this.w = height * ratio;
    const h = this.h = height;
    this.sprite.width = w;
    this.sprite.height = h;
    const count = this.count;
    this.sprite.visible = !!src;
    this.sprite.alpha = count ? 1 : 0.35;

    // Thickness: a few offset layers below, more for bigger stacks
    const layers = count ? Math.min(6, Math.ceil(count / 8)) : 0;
    const r = Math.min(w, h) * 0.05;
    const step = Math.max(2, h * 0.012);
    this.thickness.clear();
    this.thickness.beginFill(0x000000, 0.35).drawRoundedRect((-w / 2) + 6 + (layers * step), (-h / 2) + 8 + (layers * step), w, h, r).endFill();
    for ( let i = layers; i > 0; i-- ) {
      this.thickness.lineStyle(1, 0x000000, 0.6).beginFill(i % 2 ? 0x3a3344 : 0x2c2634)
        .drawRoundedRect((-w / 2) + (i * step), (-h / 2) + (i * step), w, h, r).endFill();
    }

    // Empty pile or deck: dashed-looking outline
    this.outline.clear();
    if ( !count ) {
      this.outline.lineStyle(3, 0xffffff, 0.5);
      const dash = Math.max(8, h * 0.05);
      for ( let x = -w / 2; x < w / 2; x += dash * 2 ) {
        this.outline.moveTo(x, -h / 2).lineTo(Math.min(x + dash, w / 2), -h / 2);
        this.outline.moveTo(x, h / 2).lineTo(Math.min(x + dash, w / 2), h / 2);
      }
      for ( let y = -h / 2; y < h / 2; y += dash * 2 ) {
        this.outline.moveTo(-w / 2, y).lineTo(-w / 2, Math.min(y + dash, h / 2));
        this.outline.moveTo(w / 2, y).lineTo(w / 2, Math.min(y + dash, h / 2));
      }
    }

    // Count badge and name
    const br = Math.max(14, h * 0.09);
    this.badge.clear();
    this.badge.lineStyle(2, 0x000000, 0.6).beginFill(0xff9829).drawCircle((w / 2) - (br * 0.6), (h / 2) - (br * 0.6), br).endFill();
    this.countText.text = String(count);
    this.countText.style.fontSize = Math.round(br * 1.1);
    this.countText.position.set((w / 2) - (br * 0.6), (h / 2) - (br * 0.6));
    this.label.text = this.stack.name;
    this.label.style.fontSize = Math.round(Math.max(14, h * 0.075));
    this.label.style.wordWrap = true;
    this.label.style.wordWrapWidth = w * 1.6;
    this._thick = layers * step;
    this.orientText();

    this.hitArea = new PIXI.Rectangle(-w / 2, -h / 2, w + (layers * step), h + (layers * step));
    this.zIndex = data.sort ?? 0;
    this.refreshFrame();
    this.#drawLock(!!data.locked);

    if ( this._drag?.mode === "move" ) return;
    const x = data.x ?? 0;
    const y = data.y ?? 0;
    const angle = data.rotation ?? 0;
    if ( !this.initialized ) {
      this.position.set(x, y);
      this.angle = angle;
      this.initialized = true;
      return;
    }
    const name = `${MODULE_ID}.stack.${this.stack.id}`;
    const Anim = foundry.canvas.animation.CanvasAnimation;
    Anim.terminateAnimation(name);
    Anim.animate([
      {parent: this, attribute: "x", to: x},
      {parent: this, attribute: "y", to: y},
      {parent: this, attribute: "angle", to: angle}
    ], {name, duration: 220, context: this});
  }

  /**
   * Keep the name and the card count readable in the current view (the view turns with the user's seat), with the
   * name below the stack as seen on screen.
   */
  orientText() {
    if ( this.destroyed ) return;
    const angle = Math.toRadians(this.data.rotation ?? 0) + (canvas.stage?.rotation ?? 0);
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    this.countText.rotation = -angle;
    this.label.rotation = -angle;
    // The screen's "down" direction, in the stack's own frame
    const down = {x: sin, y: cos};
    const thick = ((down.x > 0.01) || (down.y > 0.01)) ? (this._thick ?? 0) : 0;
    const distance = (Math.abs(sin) * this.w / 2) + (Math.abs(cos) * this.h / 2) + thick + 6;
    this.label.position.set(down.x * distance, down.y * distance);
  }

  refreshFrame() {
    if ( this.destroyed ) return;
    const {w, h} = this;
    const r = Math.min(w, h) * 0.05;
    this.frame.clear();
    if ( this.layer.dropTarget === this ) this.frame.lineStyle(5, 0x7fe07f, 1).drawRoundedRect(-w / 2, -h / 2, w, h, r);
    else if ( this.hovered ) this.frame.lineStyle(2, 0xffffff, 0.9).drawRoundedRect(-w / 2, -h / 2, w, h, r);
  }

  #drawLock(locked) {
    const g = this.lockBadge;
    g.clear();
    if ( !locked ) return;
    const s = Math.max(10, Math.min(this.w, this.h) * 0.12);
    const cx = (-this.w / 2) + s;
    const cy = (-this.h / 2) + s;
    g.beginFill(0x000000, 0.7).drawCircle(cx, cy, s * 0.9).endFill();
    g.lineStyle(Math.max(2, s * 0.15), 0xffffff, 1);
    g.drawRect(cx - (s * 0.4), cy - (s * 0.05), s * 0.8, s * 0.55);
    g.arc(cx, cy - (s * 0.05), s * 0.28, Math.PI, 0);
  }

  #point(event) {
    return {x: event.clientX ?? event.nativeEvent?.clientX ?? 0, y: event.clientY ?? event.nativeEvent?.clientY ?? 0};
  }

  /* -------------------------------------------- */
  /*  Interaction callbacks (this = TableStack)   */
  /* -------------------------------------------- */

  _onHoverIn(event) {
    this.hovered = this.usable;
    this.cursor = this.usable ? "grab" : "default";
    this.refreshFrame();
    const count = t("Menu.CardsCount", {count: this.count});
    const top = this.top;
    if ( !this.isDeck && top && (top.face !== null) ) {
      const front = S.frontData(top);
      showPreview({...front, name: `${this.stack.name} · ${count}: ${front.name}`});
    }
    else if ( this._src ) showPreview({img: this._src, name: `${this.stack.name} · ${count}`});
  }

  _onHoverOut(event) {
    this.hovered = false;
    this.refreshFrame();
    hidePreview();
  }

  _onClickLeft(event) {
    event.stopPropagation();
    this.layer.releaseAll();
  }

  _onClickLeft2(event) {
    event.stopPropagation();
    const top = this.top;
    if ( !top || !this.canPull(game.user) ) return;
    if ( this.isDeck ) api.drawFromDeck(this.stack, registry.dock?.hand ?? S.findHand(game.user.id));
    else api.takeToHand([top]);
  }

  _onClickRight(event) {
    event.stopPropagation();
    hidePreview();
    if ( !this.usable ) return;
    this.layer.openStackMenu(this, this.#point(event));
  }

  _onDragLeftStart(event) {
    hidePreview();
    const origin = event.interactionData.origin;
    const shift = event.shiftKey || event.nativeEvent?.shiftKey;

    // Shift+drag: move the whole stack
    if ( shift ) {
      if ( !canMoveStack(game.user, this.stack, this.data) ) return false;
      this._drag = {mode: "move", origin: {x: origin.x, y: origin.y}, x: this.x, y: this.y, z: this.zIndex};
      this.alpha = 0.85;
      this.zIndex = 1e6;
      return;
    }

    // Drag: pull the top card
    const top = this.top;
    if ( !top || !this.canPull(game.user) ) return false;
    const ghost = new PIXI.Sprite(this.sprite.texture);
    ghost.anchor.set(0.5);
    ghost.width = this.w;
    ghost.height = this.h;
    ghost.alpha = 0.9;
    ghost.angle = this.angle;
    ghost.position.set(origin.x, origin.y);
    ghost.zIndex = 2e6;
    this.layer.cardContainer.addChild(ghost);
    this._drag = {mode: "pull", origin: {x: origin.x, y: origin.y}, ghost, top};
  }

  _onDragLeftMove(event) {
    const drag = this._drag;
    if ( !drag ) return;
    const dest = event.interactionData.destination;
    if ( drag.mode === "move" ) {
      this.position.set(drag.x + (dest.x - drag.origin.x), drag.y + (dest.y - drag.origin.y));
      return;
    }
    drag.ghost.position.set(dest.x, dest.y);
    const overDock = isOverDock(event);
    document.getElementById("bcm-dock")?.classList.toggle(DOCK_HIGHLIGHT, overDock);
    this.layer.setDropTarget(overDock ? null : this.layer.dropTargetAt(dest, this));
  }

  async _onDragLeftDrop(event) {
    const drag = this._drag;
    this._drag = null;
    if ( !drag ) return;
    const dest = event.interactionData?.destination ?? drag.origin;

    if ( drag.mode === "move" ) {
      this.alpha = 1;
      this.zIndex = drag.z;
      const x = drag.x + (dest.x - drag.origin.x);
      const y = drag.y + (dest.y - drag.origin.y);
      this.position.set(x, y);
      const result = await api.updateStack(this.stack, {x, y});
      if ( !result && !this.destroyed ) this.position.set(drag.x, drag.y);
      return;
    }

    // Pulled card
    drag.ghost.destroy();
    const overDock = isOverDock(event);
    document.getElementById("bcm-dock")?.classList.remove(DOCK_HIGHLIGHT);
    const target = overDock ? null : this.layer.dropTargetAt(dest, this);
    this.layer.setDropTarget(null);
    const faceDown = api.faceDownFor(event);
    if ( overDock ) {
      if ( this.isDeck ) await api.drawToHand(this.stack);
      else await api.takeToHand([drag.top]);
    }
    else if ( target && !this.isDeck ) await api.dropCardsOnStack([drag.top], target.stack);
    else if ( this.isDeck ) await api.drawToTable(this.stack, {x: dest.x, y: dest.y, faceDown});
    else await api.placeOnTable(drag.top, {x: dest.x, y: dest.y, faceDown});
  }

  _onDragLeftCancel(event) {
    const drag = this._drag;
    this._drag = null;
    document.getElementById("bcm-dock")?.classList.remove(DOCK_HIGHLIGHT);
    this.layer.setDropTarget(null);
    if ( !drag ) return;
    if ( drag.mode === "move" ) {
      if ( this.destroyed ) return;
      this.alpha = 1;
      this.zIndex = drag.z;
      this.position.set(drag.x, drag.y);
    }
    else if ( !drag.ghost.destroyed ) drag.ghost.destroy();
  }

  /** @override */
  destroy(options) {
    if ( this.stack ) foundry.canvas.animation.CanvasAnimation.terminateAnimation(`${MODULE_ID}.stack.${this.stack.id}`);
    if ( this._drag?.ghost && !this._drag.ghost.destroyed ) this._drag.ghost.destroy();
    return super.destroy(options);
  }
}
