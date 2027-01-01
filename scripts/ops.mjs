import { MODULE_ID, t, esc, getSetting, textToHTML } from "./constants.mjs";
import * as S from "./stacks.mjs";
import { cardAngleFor } from "./seats.mjs";

/**
 * Operations executed with GM privileges (directly by a GM, or relayed by a player through the socket).
 * Every handler receives (args, user) and validates what the requesting user is allowed to do.
 */

function fail(key, data) {
  throw new Error(t(key, data));
}

function getCard(uuid) {
  const card = fromUuidSync(uuid);
  if ( card?.documentName !== "Card" ) fail("Error.NoCard");
  return card;
}

function getDeck(id) {
  const deck = game.cards.get(id);
  if ( deck?.type !== "deck" ) fail("Error.NoDeck");
  return deck;
}

function normalizeAngle(angle) {
  return ((Math.round(Number(angle) || 0) % 360) + 360) % 360;
}

/* -------------------------------------------- */
/*  Permission rules                            */
/* -------------------------------------------- */

export function canControlTableCard(user, card) {
  if ( user.isGM ) return true;
  const data = card.getFlag(MODULE_ID, "table") ?? {};
  if ( data.locked ) return false;
  if ( getSetting("tableControl") === "own" ) return data.placedBy === user.id;
  return true;
}

/**
 * Can a user look at the face of a card that lies face down on the table? The GM, who played it, and who turned it
 * face down (they had already seen it).
 * @param {User} user
 * @param {Card} card
 * @returns {boolean}
 */
export function canPeekTableCard(user, card) {
  if ( user.isGM ) return true;
  const data = card.getFlag(MODULE_ID, "table") ?? {};
  return [data.placedBy, data.faceDownBy].includes(user.id);
}

/**
 * Can a user do something that shows them the face of a table card, or that takes it off the table: flip, activate,
 * take, give, discard, return to the deck? Moving and rotating a card only needs canControlTableCard.
 * @param {User} user
 * @param {Card} card
 * @returns {boolean}
 */
export function canRevealTableCard(user, card) {
  if ( !canControlTableCard(user, card) ) return false;
  if ( (card.face !== null) || (getSetting("tableControl") === "open") ) return true;
  return canPeekTableCard(user, card);
}

function canTakeFrom(user, card) {
  if ( user.isGM ) return true;
  const stack = card.parent;
  const flags = stack.flags?.[MODULE_ID] ?? {};
  if ( flags.tableFor ) return canRevealTableCard(user, card);
  if ( flags.discardOf ) return S.canUseStack(stack, user);
  if ( stack.type === "deck" ) return false;
  return stack.testUserPermission(user, "OWNER");
}

function canGiveTo(user, stack, card) {
  if ( user.isGM ) return true;
  if ( S.isManagedStack(stack) ) return true;
  if ( (stack.type === "deck") && (S.sourceDeck(card) === stack) ) return true;
  return stack.testUserPermission(user, "OWNER");
}

/* -------------------------------------------- */
/*  Chat                                        */
/* -------------------------------------------- */

async function chat(user, html) {
  if ( getSetting("chatMode") === "none" ) return;
  return ChatMessage.implementation.create({
    content: `<div class="bcm-chat">${html}</div>`,
    speaker: {alias: user.name}
  });
}

/** Image and text of a card, for chat messages. */
function cardChatHTML(display) {
  const text = textToHTML(display.text);
  return `<img class="bcm-chat-img${display.reversed ? " bcm-reversed" : ""}" src="${esc(display.img)}" alt="">`
    + (text ? `<div class="bcm-chat-text">${text}</div>` : "");
}

/* -------------------------------------------- */
/*  Internal helpers                            */
/* -------------------------------------------- */

/**
 * Does a card drawn from this deck straight onto the table land upside down (reversed, as in tarot)?
 * @param {object} settings  The deck settings
 * @returns {boolean}
 */
function rollReversed(settings) {
  const chance = Number(settings.reversedChance) || 0;
  return (chance > 0) && ((CONFIG.Dice.randomUniform() * 100) < chance);
}

/**
 * The rotation of a card placed on the table: it faces the seat of who placed it, or the opposite way when reversed.
 * @param {User} user
 * @param {Scene} scene
 * @param {boolean} [reversed=false]
 * @returns {number}
 */
function placedAngle(user, scene, reversed = false) {
  return (cardAngleFor(user, scene) + (reversed ? 180 : 0)) % 360;
}

/**
 * Draws a GM made a player do ("Make a player draw"): one authorisation per draw, kept by the GM who executes the
 * requests, so the player can draw once from that deck even if it is hidden from players.
 * @type {Map<string, {count: number, expires: number}>}
 */
const grants = new Map();
const GRANT_MS = 10 * 60 * 1000;

function grantKey(user, deck) {
  return `${user.id}.${deck.id}`;
}

function hasGrant(user, deck) {
  const grant = grants.get(grantKey(user, deck));
  if ( !grant ) return false;
  if ( grant.expires < Date.now() ) {
    grants.delete(grantKey(user, deck));
    return false;
  }
  return grant.count > 0;
}

function useGrant(user, deck) {
  const key = grantKey(user, deck);
  const grant = grants.get(key);
  if ( !grant ) return;
  if ( --grant.count <= 0 ) grants.delete(key);
}

/**
 * Can this user draw from this deck? Either the deck allows it, or a GM made them draw (forced) and authorised it.
 * @param {Cards} deck
 * @param {User} user
 * @param {boolean} forced
 */
function canDraw(deck, user, forced) {
  return S.canUserDraw(deck, user) || (!!forced && hasGrant(user, deck));
}

/** A card name for chat messages, marked when the card is reversed. */
function chatName(name, reversed) {
  return reversed ? t("Chat.ReversedCard", {card: esc(name)}) : esc(name);
}

/** Put the discard pile back into the deck when the deck does not have enough cards left. */
async function refillIfNeeded(deck, needed, settings, user) {
  if ( deck.availableCards.length >= needed ) return;
  if ( settings.autoReshuffle ) {
    const discard = S.getDiscardPile(deck);
    const ids = discard?.cards.filter(c => c.origin?.id === deck.id).map(c => c.id) ?? [];
    if ( ids.length ) {
      await discard.pass(deck, ids, {chatNotification: false});
      await deck.shuffle({chatNotification: false});
      await chat(user, t("Chat.Reshuffled", {deck: esc(deck.name)}));
    }
  }
  if ( deck.availableCards.length < needed ) fail("Error.NotEnough", {deck: deck.name});
}

function pickIds(deck, count, cardIds) {
  const available = S.sortedAvailable(deck);
  if ( Array.isArray(cardIds) && cardIds.length ) {
    const ids = new Set(available.map(c => c.id));
    for ( const id of cardIds ) if ( !ids.has(id) ) fail("Error.CardUnavailable");
    return cardIds;
  }
  return available.slice(0, count).map(c => c.id);
}

function maxTableSort(table) {
  const scene = game.scenes.get(table.getFlag(MODULE_ID, "tableFor"));
  return S.maxSceneSort(scene);
}

function canManageStack(user, stack) {
  return user.isGM || stack.testUserPermission(user, "OWNER");
}

export function canMoveStack(user, stack, data) {
  if ( user.isGM ) return true;
  if ( !data || data.locked || !S.canUseStack(stack, user) ) return false;
  if ( getSetting("tableControl") === "own" ) return data.placedBy === user.id;
  return true;
}

function getStack(id) {
  const stack = game.cards.get(id);
  if ( !stack ) fail("Error.NoStack");
  return stack;
}

function tableFlags(data) {
  return {[MODULE_ID]: {table: data}};
}

/* -------------------------------------------- */
/*  Handlers                                    */
/* -------------------------------------------- */

export const handlers = {

  /** Draw cards from a deck into a hand. */
  async draw({deckId, handId, count = 1, cardIds = null, forced = false}, user) {
    const deck = getDeck(deckId);
    const settings = S.deckSettings(deck);
    if ( !canDraw(deck, user, forced) ) fail("Error.NoDrawPermission");
    const hand = game.cards.get(handId) ?? (forced ? await S.ensureHand(user) : null);
    if ( hand?.type !== "hand" ) fail("Error.NoHand");
    if ( !user.isGM && !hand.testUserPermission(user, "OWNER") ) fail("Error.NotYourHand");
    count = Math.max(1, Math.floor(Number(count) || 1));
    await refillIfNeeded(deck, cardIds?.length || count, settings, user);
    const ids = pickIds(deck, count, cardIds);
    await deck.pass(hand, ids, {action: "draw", chatNotification: false, updateData: {face: 0}});
    if ( forced ) useGrant(user, deck);
    await chat(user, t("Chat.Drew", {user: esc(user.name), count: ids.length, deck: esc(deck.name)}));
    return {ids};
  },

  /** Make sure a deck has cards to draw, using its discard pile if needed. */
  async refill({deckId, forced = false}, user) {
    const deck = getDeck(deckId);
    const settings = S.deckSettings(deck);
    if ( !canDraw(deck, user, forced) ) fail("Error.NoDrawPermission");
    await refillIfNeeded(deck, 1, settings, user);
    return {available: deck.availableCards.length};
  },

  /** Draw one card for a reveal, then send it where the deck settings say. */
  async revealDraw({deckId, cardId = null, handId = null, sceneId = null, x = null, y = null, forced = false}, user) {
    const deck = getDeck(deckId);
    const settings = S.deckSettings(deck);
    if ( !canDraw(deck, user, forced) ) fail("Error.NoDrawPermission");
    await refillIfNeeded(deck, 1, settings, user);
    const [id] = pickIds(deck, 1, cardId ? [cardId] : null);
    const card = deck.cards.get(id);
    const display = S.frontData(card);
    let target = settings.revealTarget;
    const scene = game.scenes.get(sceneId);
    if ( (target === "table") && (!scene || (x === null)) ) target = "hand";
    const reversed = (target === "table") && rollReversed(settings);

    switch ( target ) {
      case "hand": {
        const hand = game.cards.get(handId) ?? await S.ensureHand(user);
        if ( !user.isGM && !hand.testUserPermission(user, "OWNER") ) fail("Error.NotYourHand");
        await deck.pass(hand, [id], {action: "draw", chatNotification: false, updateData: {face: 0}});
        break;
      }
      case "table": {
        const table = await S.ensureTablePile(scene);
        const data = {x: Math.round(x), y: Math.round(y), rotation: placedAngle(user, scene, reversed),
          sort: maxTableSort(table) + 1, locked: false, placedBy: user.id};
        await deck.pass(table, [id], {action: "play", chatNotification: false,
          updateData: {face: 0, flags: tableFlags(data)}});
        break;
      }
      case "discard": {
        const discard = await S.ensureDiscardPile(deck);
        await deck.pass(discard, [id], {action: "discard", chatNotification: false, updateData: {face: 0}});
        break;
      }
      case "deck":
        await deck.shuffle({chatNotification: false});
        break;
    }
    if ( forced ) useGrant(user, deck);
    await chat(user, t("Chat.Revealed", {user: esc(user.name), card: chatName(display.name, reversed), deck: esc(deck.name)})
      + cardChatHTML({...display, reversed}));
    return {...display, target, reversed};
  },

  /** Place a card on the table of a scene (or move it there from another table). */
  async toTable({cardUuid, sceneId, x, y, faceDown = false}, user) {
    const card = getCard(cardUuid);
    const scene = game.scenes.get(sceneId);
    if ( !scene ) fail("Error.NoScene");
    // Already on this table: only a move, which has its own permission check
    if ( card.parent === S.getTablePile(scene) ) {
      return handlers.updateTable({sceneId, updates: [{id: card.id, x, y}]}, user);
    }
    if ( !canTakeFrom(user, card) ) fail("Error.NoPermission");
    const table = await S.ensureTablePile(scene);
    const reversed = (card.parent.type === "deck") && rollReversed(S.deckSettings(card.parent));
    const data = {x: Math.round(x), y: Math.round(y), rotation: placedAngle(user, scene, reversed),
      sort: maxTableSort(table) + 1, locked: false, placedBy: user.id};
    const face = faceDown ? null : (card.face ?? 0);
    const name = S.frontData(card).name;
    await card.parent.pass(table, [card.id], {action: "play", chatNotification: false,
      updateData: {face, flags: tableFlags(data)}});
    if ( faceDown ) await chat(user, t("Chat.PlayedFaceDown", {user: esc(user.name)}));
    else await chat(user, t("Chat.Played", {user: esc(user.name), card: chatName(name, reversed)}));
    return {ok: true};
  },

  /** Move, rotate, re-order, lock or flip cards that are already on a table. */
  async updateTable({sceneId, updates}, user) {
    const table = S.getTablePile(game.scenes.get(sceneId));
    if ( !table ) fail("Error.NoTable");
    const docUpdates = [];
    for ( const u of updates ?? [] ) {
      const card = table.cards.get(u.id);
      if ( !card ) continue;
      if ( !canControlTableCard(user, card) ) continue;
      if ( ("locked" in u) && !user.isGM ) continue;
      const next = foundry.utils.deepClone(card.getFlag(MODULE_ID, "table") ?? {});
      if ( "x" in u ) next.x = Math.round(u.x);
      if ( "y" in u ) next.y = Math.round(u.y);
      if ( "rotation" in u ) next.rotation = normalizeAngle(u.rotation);
      if ( "sort" in u ) next.sort = Math.round(u.sort);
      if ( "locked" in u ) next.locked = !!u.locked;
      const update = {_id: card.id, [`flags.${MODULE_ID}.table`]: next};
      if ( ("face" in u) && canRevealTableCard(user, card) ) {
        update.face = u.face;
        next.faceDownBy = (u.face === null) ? user.id : null;
      }
      docUpdates.push(update);
    }
    if ( docUpdates.length ) await table.updateEmbeddedDocuments("Card", docUpdates);
    return {count: docUpdates.length};
  },

  /**
   * Move cards to another stack.
   * @param {object} args
   * @param {string[]} args.cardUuids
   * @param {{type: "hand"|"stack"|"discard"|"origin", id?: string}} args.to
   */
  async moveCards({cardUuids, to, silent = false}, user) {
    const cards = (cardUuids ?? []).map(getCard);
    const groups = new Map(); // key -> {from, dest, ids, isOrigin}
    for ( const card of cards ) {
      if ( !canTakeFrom(user, card) ) fail("Error.NoPermission");
      let dest;
      switch ( to?.type ) {
        case "hand":
        case "stack":
          dest = game.cards.get(to.id);
          break;
        case "discard":
          dest = S.sourceDeck(card) ? await S.ensureDiscardPile(S.sourceDeck(card)) : null;
          break;
        case "origin":
          dest = S.sourceDeck(card);
          break;
      }
      if ( !dest ) fail("Error.NoDestination");
      if ( dest === card.parent ) continue;
      if ( !canGiveTo(user, dest, card) ) fail("Error.NoPermission");
      const key = `${card.parent.id}>${dest.id}`;
      if ( !groups.has(key) ) groups.set(key, {from: card.parent, dest, ids: []});
      groups.get(key).ids.push(card.id);
    }

    const action = {discard: "discard", origin: "pass"}[to.type] ?? "pass";
    for ( const {from, dest, ids} of groups.values() ) {
      const updateData = {flags: tableFlags(null)};
      if ( dest.type !== "deck" ) updateData.face = 0;
      await from.pass(dest, ids, {action, chatNotification: false, updateData});
    }

    const count = [...groups.values()].reduce((n, g) => n + g.ids.length, 0);
    if ( count && !silent ) {
      const dests = [...new Set([...groups.values()].map(g => g.dest.name))].map(esc).join(", ");
      const key = {discard: "Chat.Discarded", origin: "Chat.Returned"}[to.type] ?? "Chat.Moved";
      await chat(user, t(key, {user: esc(user.name), count, target: dests}));
    }
    return {count};
  },

  /**
   * Activate a card from a hand or a table: it is turned face up, announced in chat with its text,
   * and optionally discarded. The animation is played by the client that asked for it.
   * @param {object} args
   * @param {string} args.cardUuid
   * @param {"keep"|"discard"} [args.then="keep"]
   */
  async activate({cardUuid, then = "keep"}, user) {
    const card = getCard(cardUuid);
    const parent = card.parent;
    const onTable = !!parent.getFlag(MODULE_ID, "tableFor");
    const allowed = onTable ? canRevealTableCard(user, card)
      : (user.isGM || ((parent.type !== "deck") && parent.testUserPermission(user, "OWNER")));
    if ( !allowed ) fail("Error.NoPermission");
    const display = {...S.frontData(card), reversed: onTable && S.isReversed(card)};
    if ( onTable && (card.face === null) ) await parent.updateEmbeddedDocuments("Card", [{_id: card.id, face: 0}]);
    await chat(user, t("Chat.Activated", {user: esc(user.name), card: chatName(display.name, display.reversed)})
      + cardChatHTML(display));
    if ( (then === "discard") && S.sourceDeck(card) ) {
      await handlers.moveCards({cardUuids: [cardUuid], to: {type: "discard"}, silent: true}, user);
    }
    return display;
  },

  /** Flip cards between their first face and their back. */
  async flip({cardUuids}, user) {
    const byParent = new Map();
    for ( const card of (cardUuids ?? []).map(getCard) ) {
      const parent = card.parent;
      const onTable = !!parent.getFlag(MODULE_ID, "tableFor");
      const allowed = onTable ? canRevealTableCard(user, card)
        : (user.isGM || parent.testUserPermission(user, "OWNER"));
      if ( !allowed ) continue;
      const update = {_id: card.id, face: card.face === null ? 0 : null};
      // Remember who turned a table card face down: they saw it, so they can turn it back up
      if ( onTable ) update[`flags.${MODULE_ID}.table.faceDownBy`] = (update.face === null) ? user.id : null;
      if ( !byParent.has(parent) ) byParent.set(parent, []);
      byParent.get(parent).push(update);
    }
    if ( !byParent.size ) fail("Error.NoPermission");
    for ( const [parent, updates] of byParent ) await parent.updateEmbeddedDocuments("Card", updates);
    return {ok: true};
  },

  /** Put a deck or pile on the table of a scene, or move it there. */
  async placeStack({stackId, sceneId, x, y}, user) {
    const stack = getStack(stackId);
    if ( stack.type === "hand" ) fail("Notify.HandOnTable");
    const scene = game.scenes.get(sceneId);
    if ( !scene ) fail("Error.NoScene");
    const current = S.placementOf(stack, scene);
    if ( current ) {
      if ( !canMoveStack(user, stack, current) ) fail("Error.NoPermission");
    } else if ( !canManageStack(user, stack) ) fail("Error.NoPermission");
    const data = {
      x: Math.round(x), y: Math.round(y),
      rotation: current?.rotation ?? 0,
      sort: current?.sort ?? (S.maxSceneSort(scene) + 1),
      locked: current?.locked ?? false,
      placedBy: current?.placedBy ?? user.id
    };
    await stack.update({[`flags.${MODULE_ID}.onTable.${sceneId}`]: data});
    return {ok: true};
  },

  /** Move, rotate, re-order or lock a deck or pile on the table. */
  async updateStack({stackId, sceneId, changes = {}}, user) {
    const stack = getStack(stackId);
    const scene = game.scenes.get(sceneId);
    const data = S.placementOf(stack, scene);
    if ( !data ) fail("Error.NotOnTable");
    if ( ("locked" in changes) && !user.isGM ) fail("Error.GMOnly");
    if ( !canMoveStack(user, stack, data) ) fail("Error.NoPermission");
    const next = foundry.utils.deepClone(data);
    if ( "x" in changes ) next.x = Math.round(changes.x);
    if ( "y" in changes ) next.y = Math.round(changes.y);
    if ( "rotation" in changes ) next.rotation = normalizeAngle(changes.rotation);
    if ( "sort" in changes ) next.sort = Math.round(changes.sort);
    if ( "locked" in changes ) next.locked = !!changes.locked;
    await stack.update({[`flags.${MODULE_ID}.onTable.${sceneId}`]: next});
    return {ok: true};
  },

  /** Take a deck or pile off the table (its cards are not touched). */
  async removeStack({stackId, sceneId}, user) {
    const stack = getStack(stackId);
    const data = S.placementOf(stack, game.scenes.get(sceneId));
    if ( !data ) return {ok: true};
    if ( !canManageStack(user, stack) && (data.placedBy !== user.id) ) fail("Error.NoPermission");
    await stack.update({[`flags.${MODULE_ID}.onTable.${sceneId}`]: null});
    return {ok: true};
  },

  /** Take the top card of a deck and put it on the table. */
  async drawToTable({deckId, sceneId, x, y, faceDown = false}, user) {
    const deck = getDeck(deckId);
    const settings = S.deckSettings(deck);
    if ( !S.canUserDraw(deck, user) ) fail("Error.NoDrawPermission");
    const scene = game.scenes.get(sceneId);
    if ( !scene ) fail("Error.NoScene");
    await refillIfNeeded(deck, 1, settings, user);
    const [id] = pickIds(deck, 1, null);
    const name = S.frontData(deck.cards.get(id)).name;
    const table = await S.ensureTablePile(scene);
    const reversed = rollReversed(settings);
    const data = {x: Math.round(x), y: Math.round(y), rotation: placedAngle(user, scene, reversed),
      sort: S.maxSceneSort(scene) + 1, locked: false, placedBy: user.id};
    await deck.pass(table, [id], {action: "play", chatNotification: false,
      updateData: {face: faceDown ? null : 0, flags: tableFlags(data)}});
    if ( faceDown ) await chat(user, t("Chat.DrewToTableFaceDown", {user: esc(user.name), deck: esc(deck.name)}));
    else await chat(user, t("Chat.DrewToTable", {user: esc(user.name), card: chatName(name, reversed), deck: esc(deck.name)}));
    return {ok: true};
  },

  /** Put the cards of a discard pile back into their deck and shuffle it. */
  async shuffleBack({pileId}, user) {
    const pile = getStack(pileId);
    const deck = game.cards.get(pile.getFlag(MODULE_ID, "discardOf"));
    if ( deck?.type !== "deck" ) fail("Error.NoDeck");
    if ( !S.canUserDraw(deck, user) ) fail("Error.NoPermission");
    const ids = pile.cards.filter(c => c.origin?.id === deck.id).map(c => c.id);
    if ( ids.length ) await pile.pass(deck, ids, {chatNotification: false});
    await deck.shuffle({chatNotification: false});
    await chat(user, t("Chat.Reshuffled", {deck: esc(deck.name)}));
    return {ok: true};
  },

  async shuffle({deckId}, user) {
    const deck = game.cards.get(deckId);
    if ( !deck ) fail("Error.NoDeck");
    if ( !user.isGM && !deck.testUserPermission(user, "OWNER") ) fail("Error.NoPermission");
    await deck.shuffle({chatNotification: false});
    await chat(user, t("Chat.Shuffled", {user: esc(user.name), deck: esc(deck.name)}));
    return {ok: true};
  },

  async resetDeck({deckId}, user) {
    if ( !user.isGM ) fail("Error.GMOnly");
    const deck = getDeck(deckId);
    await deck.recall({chatNotification: false});
    await deck.shuffle({chatNotification: false});
    await chat(user, t("Chat.Reset", {deck: esc(deck.name)}));
    return {ok: true};
  },

  /** GM: authorise one draw of a player from a deck (see "Make a player draw"). */
  async grantDraw({deckId, userId}, user) {
    if ( !user.isGM ) fail("Error.GMOnly");
    const deck = getDeck(deckId);
    const target = game.users.get(userId);
    if ( !target ) fail("Error.NoPermission");
    const key = grantKey(target, deck);
    const grant = grants.get(key);
    const count = (grant && (grant.expires >= Date.now())) ? grant.count + 1 : 1;
    grants.set(key, {count, expires: Date.now() + GRANT_MS});
    return {ok: true};
  },

  async deal({deckId, userIds, count = 1}, user) {
    if ( !user.isGM ) fail("Error.GMOnly");
    const deck = getDeck(deckId);
    const users = (userIds ?? []).map(id => game.users.get(id)).filter(Boolean);
    if ( !users.length ) return {ok: false};
    count = Math.max(1, Math.floor(Number(count) || 1));
    const hands = [];
    for ( const u of users ) hands.push(await S.ensureHand(u));
    await refillIfNeeded(deck, count * hands.length, S.deckSettings(deck), user);
    await deck.deal(hands, count, {chatNotification: false, updateData: {face: 0}});
    await chat(user, t("Chat.Dealt", {count, deck: esc(deck.name), users: users.map(u => esc(u.name)).join(", ")}));
    return {ok: true};
  },

  async clearTable({sceneId}, user) {
    if ( !user.isGM ) fail("Error.GMOnly");
    const table = S.getTablePile(game.scenes.get(sceneId));
    if ( !table?.cards.size ) return {ok: true};
    await table.recall({chatNotification: false});
    return {ok: true};
  },

  async emptyHand({handId}, user) {
    const hand = game.cards.get(handId);
    if ( !hand ) fail("Error.NoHand");
    if ( !user.isGM && !hand.testUserPermission(user, "OWNER") ) fail("Error.NotYourHand");
    await hand.recall({chatNotification: false});
    return {ok: true};
  },

  async ensureHands({userIds}, user) {
    if ( !user.isGM ) fail("Error.GMOnly");
    for ( const id of userIds ?? [] ) {
      const u = game.users.get(id);
      if ( u ) await S.ensureHand(u);
    }
    return {ok: true};
  }
};
