import { MODULE_ID, t, esc, getSetting, registry } from "./constants.mjs";
import { gmRequest, broadcast } from "./socket.mjs";
import * as S from "./stacks.mjs";
import { playReveal, pickCard } from "./reveal.mjs";

/**
 * Client-side API: every function here can be called by players or GMs.
 * Operations that need GM rights go through gmRequest().
 */

export async function request(action, args) {
  try {
    return await gmRequest(action, args);
  } catch(err) {
    ui.notifications.error(err.message);
    console.error(`${MODULE_ID} | ${action} failed`, err);
    return null;
  }
}

/** The centre of the current canvas view, in scene coordinates. */
export function viewCenter() {
  const {x, y} = canvas.stage.pivot;
  return {x, y};
}

/* -------------------------------------------- */
/*  Drawing                                     */
/* -------------------------------------------- */

/**
 * Draw from a deck following its BCM settings (plain draw to hand, or animated reveal).
 * @param {Cards} deck
 * @param {Cards|null} hand
 * @param {object} [options]
 * @param {number} [options.count=1]
 */
export async function drawFromDeck(deck, hand, {count = 1, forced = false} = {}) {
  if ( !deck ) return ui.notifications.warn(t("Notify.ChooseDeck"));
  const settings = S.deckSettings(deck);
  if ( settings.mode === "reveal" ) return revealDraw(deck, hand, {forced});
  if ( !hand && !forced ) return ui.notifications.warn(t("Notify.NoHand"));
  return request("draw", {deckId: deck.id, handId: hand?.id ?? null, count, forced});
}

/**
 * Draw a single card with the reveal animation, optionally letting the user pick it from a spread.
 * @param {Cards} deck
 * @param {Cards|null} hand
 * @param {object} [options]
 * @param {boolean} [options.forced=false]  A GM made this user draw: the spread cannot be cancelled.
 */
export async function revealDraw(deck, hand, {forced = false} = {}) {
  const settings = S.deckSettings(deck);
  let cardId = null;
  if ( settings.drawStyle === "pick" ) {
    if ( !deck.availableCards.length ) {
      const refill = await request("refill", {deckId: deck.id, forced});
      if ( !refill ) return null;
    }
    cardId = await pickCard(deck, settings.pickCount, {cancellable: !forced});
    if ( !cardId ) return null;
  }
  const center = canvas.ready ? viewCenter() : {x: null, y: null};
  const result = await request("revealDraw", {
    deckId: deck.id, cardId, handId: hand?.id ?? null,
    sceneId: canvas.scene?.id ?? null, x: center.x, y: center.y, forced
  });
  if ( !result ) return null;
  const payload = {...result, by: game.user.name, gmOnly: !settings.revealToAll, kind: "draw"};
  broadcast("reveal", payload);
  await playReveal(payload, {fromPick: !!cardId, kind: "draw"});
  return result;
}

/**
 * GM: make a connected player draw from a deck. Their client draws as if they had clicked Draw (the spread, the
 * reveal, where the card goes), even when the deck is hidden from players: the GM authorises this one draw.
 * @param {Cards} deck
 * @param {User} user
 */
export async function forceDraw(deck, user) {
  if ( !game.user.isGM || !deck ) return null;
  if ( !user?.active ) return ui.notifications.warn(t("Notify.PlayerOffline", {user: user?.name ?? "?"}));
  const granted = await request("grantDraw", {deckId: deck.id, userId: user.id});
  if ( !granted ) return null;
  broadcast("forceDraw", {deckId: deck.id, userId: user.id});
  ui.notifications.info(t("Notify.ForceDrawSent", {user: user.name, deck: deck.name}));
  return granted;
}

/**
 * The GM made this user draw: draw as if Draw had been clicked.
 * @param {{deckId: string, userId: string}} data
 * @param {User} sender
 */
export async function onForcedDraw(data, sender) {
  if ( !sender?.isGM || (data?.userId !== game.user.id) ) return;
  const deck = game.cards.get(data.deckId);
  if ( deck?.type !== "deck" ) return;
  ui.notifications.info(t("Notify.ForcedDraw", {gm: sender.name, deck: deck.name}));
  const hand = registry.dock?.hand ?? S.findHand(game.user.id);
  return drawFromDeck(deck, hand, {forced: true});
}

/* -------------------------------------------- */
/*  Table                                       */
/* -------------------------------------------- */

/**
 * Should a card put on the table land face down? The user's default ("Play cards face down" in the Card Table
 * controls), reversed while Alt is held.
 * @param {Event|PIXI.FederatedEvent} [event]
 * @returns {boolean}
 */
export function faceDownFor(event) {
  const alt = !!(event?.altKey || event?.nativeEvent?.altKey);
  return !!getSetting("playFaceDown") !== alt;
}

/**
 * Labels and icons of the two "put on the table" menu entries: the user's default first, then the other way.
 * @param {string} upKey     Localization key of the face up entry
 * @param {string} downKey   Localization key of the face down entry
 * @returns {{faceDown: boolean, label: string, icon: string}[]}
 */
export function tableChoices(upKey, downKey) {
  const up = {faceDown: false, label: t(upKey), icon: "fa-solid fa-table"};
  const down = {faceDown: true, label: t(downKey), icon: "fa-solid fa-eye-slash"};
  return getSetting("playFaceDown") ? [down, up] : [up, down];
}

export async function placeOnTable(card, {x, y, faceDown = false} = {}) {
  if ( !canvas.ready || !canvas.scene ) {
    ui.notifications.warn(t("Notify.NoScene"));
    return null;
  }
  if ( (x === undefined) || (x === null) ) ({x, y} = viewCenter());
  const result = await request("toTable", {cardUuid: card.uuid, sceneId: canvas.scene.id, x, y, faceDown});
  if ( result && getSetting("autoActivateTable") ) canvas[MODULE_ID]?.activate();
  return result;
}

export async function updateTable(updates) {
  if ( !canvas.scene || !updates.length ) return null;
  return request("updateTable", {sceneId: canvas.scene.id, updates});
}

export async function clearTable() {
  if ( !canvas.scene ) return;
  const confirmed = await foundry.applications.api.DialogV2.confirm({
    window: {title: t("Dialog.ClearTitle")},
    content: `<p>${t("Dialog.ClearContent")}</p>`
  });
  if ( confirmed ) return request("clearTable", {sceneId: canvas.scene.id});
}

/* -------------------------------------------- */
/*  Decks and piles on the table                */
/* -------------------------------------------- */

/** Put a deck or pile on the table of the current scene (or move it there). */
export async function placeStackOnTable(stack, {x, y} = {}) {
  if ( !canvas.ready || !canvas.scene ) {
    ui.notifications.warn(t("Notify.NoScene"));
    return null;
  }
  if ( stack.type === "hand" ) {
    ui.notifications.warn(t("Notify.HandOnTable"));
    return null;
  }
  if ( (x === undefined) || (x === null) ) ({x, y} = viewCenter());
  const result = await request("placeStack", {stackId: stack.id, sceneId: canvas.scene.id, x, y});
  if ( result && getSetting("autoActivateTable") ) canvas[MODULE_ID]?.activate();
  return result;
}

/** GM shortcut: put a deck on the table with its discard pile next to it. */
export async function placeDeckWithDiscard(deck, {x, y} = {}) {
  if ( !canvas.ready || !canvas.scene ) return ui.notifications.warn(t("Notify.NoScene"));
  if ( (x === undefined) || (x === null) ) ({x, y} = viewCenter());
  const step = canvas.grid.size * (Number(getSetting("tableCardHeight")) || 2) * 0.85;
  await placeStackOnTable(deck, {x: x - (step / 2), y});
  await placeDiscardAt(deck, {x: x + (step / 2), y});
}

/** Put the discard pile of a deck on the table at a point (created by a GM if missing). */
export async function placeDiscardAt(deck, {x, y}) {
  const discard = S.getDiscardPile(deck) ?? (game.user.isGM ? await S.ensureDiscardPile(deck) : null);
  if ( discard ) return placeStackOnTable(discard, {x, y});
}

export async function updateStack(stack, changes) {
  if ( !canvas.scene ) return null;
  return request("updateStack", {stackId: stack.id, sceneId: canvas.scene.id, changes});
}

export async function removeStackFromTable(stack) {
  if ( !canvas.scene ) return null;
  return request("removeStack", {stackId: stack.id, sceneId: canvas.scene.id});
}

/** Take the top card of a deck onto the table at a point. */
export async function drawToTable(deck, {x, y, faceDown = false} = {}) {
  if ( !canvas.scene ) return null;
  if ( (x === undefined) || (x === null) ) ({x, y} = viewCenter());
  return request("drawToTable", {deckId: deck.id, sceneId: canvas.scene.id, x, y, faceDown});
}

/** Draw the top card of a deck straight into the user's hand (no reveal). */
export async function drawToHand(deck) {
  const hand = registry.dock?.hand ?? S.findHand(game.user.id);
  if ( !hand ) return ui.notifications.warn(t("Notify.NoHand"));
  return request("draw", {deckId: deck.id, handId: hand.id, count: 1});
}

export async function shuffleBack(pile) {
  return request("shuffleBack", {pileId: pile.id});
}

/** Cards dropped onto a deck or pile on the table: decks only take back their own cards. */
export async function dropCardsOnStack(cards, stack) {
  if ( stack.type === "deck" ) {
    const own = cards.filter(c => S.sourceDeck(c) === stack);
    if ( own.length < cards.length ) ui.notifications.warn(t("Notify.WrongDeck", {deck: stack.name}));
    return own.length ? moveCards(own, {type: "origin"}) : null;
  }
  return moveCards(cards, {type: "stack", id: stack.id});
}

/* -------------------------------------------- */
/*  Generic card actions                        */
/* -------------------------------------------- */

export async function moveCards(cards, to) {
  if ( !cards.length ) return null;
  return request("moveCards", {cardUuids: cards.map(c => c.uuid), to});
}

export async function flipCards(cards) {
  if ( !cards.length ) return null;
  return request("flip", {cardUuids: cards.map(c => c.uuid)});
}

export async function takeToHand(cards) {
  const hand = registry.dock?.hand ?? S.findHand(game.user.id);
  if ( !hand ) return ui.notifications.warn(t("Notify.NoHand"));
  return moveCards(cards, {type: "hand", id: hand.id});
}

/** Show a card to every connected user with the reveal animation. */
export async function showToEveryone(card) {
  const payload = {...S.frontData(card), reversed: S.isReversed(card), by: game.user.name, gmOnly: false, kind: "show"};
  broadcast("reveal", payload);
  await playReveal(payload, {kind: "show"});
}

/**
 * Activate a card from a hand or the table: everyone sees the reveal with the card text,
 * a chat message records it, and the card can be discarded afterwards.
 * @param {Card} card
 * @param {object} [options]
 * @param {"keep"|"discard"} [options.then="keep"]
 */
export async function activateCard(card, {then = "keep"} = {}) {
  const result = await request("activate", {cardUuid: card.uuid, then});
  if ( !result ) return null;
  const payload = {...result, by: game.user.name, gmOnly: false, kind: "activate"};
  broadcast("reveal", payload);
  await playReveal(payload, {kind: "activate"});
  return result;
}

/** Menu entries to give cards to another user's hand. */
export function giveMenuItems(cards) {
  const items = [];
  for ( const user of game.users ) {
    if ( user.isSelf ) continue;
    const hand = S.findHand(user.id);
    if ( !hand ) continue;
    items.push({
      icon: user.isGM ? "fa-solid fa-crown" : "fa-solid fa-user",
      label: `${esc(user.name)}${user.active ? "" : ` <em>(${t("Menu.Offline")})</em>`}`,
      onClick: () => moveCards(cards, {type: "hand", id: hand.id})
    });
  }
  if ( !items.length ) items.push({icon: "fa-solid fa-circle-info", label: t("Menu.NoOtherHands"), disabled: true});
  return items;
}
