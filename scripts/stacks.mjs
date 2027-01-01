import { MODULE_ID, DECK_DEFAULTS, t } from "./constants.mjs";
import { cardAngleFor } from "./seats.mjs";

/**
 * Helpers that find or create the card stacks BCM manages for the GM:
 * one hand per user, one table pile per scene and one discard pile per deck.
 * The GM only has to create decks; everything else is handled automatically.
 */

const LEVELS = () => CONST.DOCUMENT_OWNERSHIP_LEVELS;

export function getFolder() {
  return game.folders.find(f => (f.type === "Cards") && f.getFlag(MODULE_ID, "system")) ?? null;
}

export async function ensureFolder() {
  const existing = getFolder();
  if ( existing ) return existing;
  return Folder.implementation.create({
    name: t("Stack.FolderName"),
    type: "Cards",
    color: "#4b3566",
    flags: {[MODULE_ID]: {system: true}}
  });
}

/* -------------------------------------------- */
/*  Hands                                       */
/* -------------------------------------------- */

export function findHand(userId) {
  return game.cards.find(c => (c.type === "hand") && (c.getFlag(MODULE_ID, "handOf") === userId)) ?? null;
}

/**
 * The hands a user can use in the dock. The managed hand of the user always comes first.
 * GMs get every hand in the world, players get the hands they own.
 * @param {User} user
 * @returns {Cards[]}
 */
export function handsForUser(user = game.user) {
  const own = findHand(user.id);
  const list = own ? [own] : [];
  const others = game.cards.filter(c => (c.type === "hand") && (c !== own)
    && (user.isGM || c.testUserPermission(user, "OWNER")));
  others.sort((a, b) => a.name.localeCompare(b.name));
  return list.concat(others);
}

/** Hands being created, by user id, so that overlapping calls do not create two hands for the same user. */
const pendingHands = new Map();

export async function ensureHand(user) {
  const existing = findHand(user.id);
  if ( existing ) return existing;
  if ( pendingHands.has(user.id) ) return pendingHands.get(user.id);
  const creation = (async () => {
    const folder = await ensureFolder();
    return Cards.implementation.create({
      name: t("Stack.HandName", {name: user.name}),
      type: "hand",
      folder: folder.id,
      ownership: {default: LEVELS().LIMITED, [user.id]: LEVELS().OWNER},
      flags: {[MODULE_ID]: {handOf: user.id}}
    });
  })().finally(() => pendingHands.delete(user.id));
  pendingHands.set(user.id, creation);
  return creation;
}

/* -------------------------------------------- */
/*  Table piles                                 */
/* -------------------------------------------- */

export function getTablePile(scene) {
  if ( !scene ) return null;
  return game.cards.find(c => c.getFlag(MODULE_ID, "tableFor") === scene.id) ?? null;
}

export async function ensureTablePile(scene) {
  const existing = getTablePile(scene);
  if ( existing ) return existing;
  const folder = await ensureFolder();
  return Cards.implementation.create({
    name: t("Stack.TableName", {name: scene.name}),
    type: "pile",
    folder: folder.id,
    ownership: {default: LEVELS().OBSERVER},
    flags: {[MODULE_ID]: {tableFor: scene.id}}
  });
}

/* -------------------------------------------- */
/*  Discard piles                               */
/* -------------------------------------------- */

export function getDiscardPile(deck) {
  if ( !deck ) return null;
  const id = deck.getFlag(MODULE_ID, "discardPile");
  return (id && game.cards.get(id)) || game.cards.find(c => c.getFlag(MODULE_ID, "discardOf") === deck.id) || null;
}

export async function ensureDiscardPile(deck) {
  const existing = getDiscardPile(deck);
  if ( existing ) return existing;
  const folder = await ensureFolder();
  const pile = await Cards.implementation.create({
    name: t("Stack.DiscardName", {name: deck.name}),
    type: "pile",
    img: deck.img,
    folder: folder.id,
    ownership: {default: LEVELS().OBSERVER},
    flags: {[MODULE_ID]: {discardOf: deck.id}}
  });
  await deck.setFlag(MODULE_ID, "discardPile", pile.id);
  return pile;
}

/* -------------------------------------------- */
/*  Decks                                       */
/* -------------------------------------------- */

export function deckSettings(deck) {
  const stored = deck?.getFlag(MODULE_ID, "settings") ?? {};
  return foundry.utils.mergeObject(foundry.utils.deepClone(DECK_DEFAULTS), stored, {inplace: false});
}

/**
 * Can a user draw from a deck (from the dock, the manager or a deck on the table)?
 * GMs always can. Players can when the deck allows players and, if the deck lists some players, they are listed.
 * @param {Cards} deck
 * @param {User} [user]
 * @returns {boolean}
 */
export function canUserDraw(deck, user = game.user) {
  if ( user.isGM ) return true;
  const settings = deckSettings(deck);
  if ( !settings.playersCanDraw ) return false;
  const allowed = Array.isArray(settings.allowedUsers) ? settings.allowedUsers : [];
  return !allowed.length || allowed.includes(user.id);
}

/**
 * Can a user use a deck or pile placed on the table (take cards from it, move it, drop cards on it)?
 * A deck and its discard pile: only users who can draw from the deck (the others still see them). Other piles: yes,
 * their own permissions still apply.
 * @param {Cards} stack
 * @param {User} [user]
 * @returns {boolean}
 */
export function canUseStack(stack, user = game.user) {
  if ( user.isGM ) return true;
  if ( stack?.type === "deck" ) return canUserDraw(stack, user);
  const deck = game.cards.get(stack?.getFlag(MODULE_ID, "discardOf"));
  if ( deck?.type === "deck" ) return canUserDraw(deck, user);
  return true;
}

export function drawableDecks(user = game.user) {
  return game.cards
    .filter(c => (c.type === "deck") && canUserDraw(c, user))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Available cards of a deck, in the order they would be drawn from the top. */
export function sortedAvailable(deck) {
  const available = deck.availableCards;
  available.sort(deck.sortShuffled.bind(deck));
  return available;
}

/** Is this one of the stacks created and managed by BCM? */
export function isManagedStack(stack) {
  const f = stack?.flags?.[MODULE_ID] ?? {};
  return !!(f.handOf || f.tableFor || f.discardOf);
}

/** The deck a card belongs to. */
export function sourceDeck(card) {
  return card?.source ?? null;
}

/**
 * Is a card on a table upside down for the user who placed it (a reversed card, as in tarot)?
 * Only cards of decks that use reversed cards count, so turning an ordinary card around shows nothing special.
 * @param {Card} card
 * @returns {boolean}
 */
export function isReversed(card) {
  const data = card?.getFlag(MODULE_ID, "table");
  const scene = game.scenes.get(card?.parent?.getFlag(MODULE_ID, "tableFor"));
  if ( !data || !scene ) return false;
  const deck = sourceDeck(card);
  if ( !deck || !(Number(deckSettings(deck).reversedChance) > 0) ) return false;
  const facing = cardAngleFor(data.placedBy ?? game.user.id, scene);
  return (((((data.rotation ?? 0) - facing) % 360) + 360) % 360) === 180;
}

/** Data used to display the front of a card, whatever face it currently shows. */
export function frontData(card) {
  const face = card.faces[card.face ?? 0] ?? card.faces[0] ?? null;
  return {
    name: face?.name || card._source.name || card.name,
    img: face?.img || card.img,
    back: card.back?.img || card.img,
    text: face?.text || card.description || "",
    deckName: sourceDeck(card)?.name ?? ""
  };
}

/* -------------------------------------------- */
/*  Stacks placed on a table                    */
/* -------------------------------------------- */

/** Where a deck or pile sits on the table of a scene, or null if it is not there. */
export function placementOf(stack, scene) {
  if ( !stack || !scene ) return null;
  return stack.getFlag(MODULE_ID, "onTable")?.[scene.id] ?? null;
}

/** Decks and piles placed on the table of a scene. */
export function placedStacks(scene) {
  if ( !scene ) return [];
  return game.cards.filter(c => (c.type !== "hand") && placementOf(c, scene));
}

/** The card on top of a pile (the last one put there). */
export function topCard(stack) {
  if ( !stack ) return null;
  if ( stack.type === "deck" ) return sortedAvailable(stack)[0] ?? null;
  return stack.cards.contents.sort((a, b) => (b.sort ?? 0) - (a.sort ?? 0))[0] ?? null;
}

/** The highest z-order used on the table of a scene, by cards and by stacks. */
export function maxSceneSort(scene) {
  let max = 0;
  for ( const c of getTablePile(scene)?.cards ?? [] ) max = Math.max(max, c.getFlag(MODULE_ID, "table")?.sort ?? 0);
  for ( const s of placedStacks(scene) ) max = Math.max(max, placementOf(s, scene).sort ?? 0);
  return max;
}

