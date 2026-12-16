export const MODULE_ID = "better-card-manager";
export const SOCKET_NAME = `module.${MODULE_ID}`;

/** Default per-deck behaviour, stored in flags.bcm.settings of each deck. */
export const DECK_DEFAULTS = Object.freeze({
  playersCanDraw: false, // decks are hidden from players until the GM enables them
  allowedUsers: [],      // empty: every player; otherwise only these user ids
  mode: "hand",          // "hand" | "reveal"
  drawStyle: "top",      // "top" | "pick"
  pickCount: 5,
  revealTarget: "hand",  // "hand" | "table" | "discard" | "deck"
  revealToAll: true,
  autoReshuffle: true,
  reversedChance: 0      // % chance that a card drawn straight onto the table lands upside down (tarot)
});

/**
 * Localize a key inside the BCM namespace.
 * @param {string} key
 * @param {object} [data]
 * @returns {string}
 */
export function t(key, data) {
  const k = `BCM.${key}`;
  return data ? game.i18n.format(k, data) : game.i18n.localize(k);
}

export function getSetting(key) {
  return game.settings.get(MODULE_ID, key);
}

/** Escape a string for safe use inside HTML text or attributes. */
export function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Turn a card text into HTML: plain text is escaped and split into paragraphs, HTML is kept as it is.
 * @param {string} text
 * @returns {string}
 */
export function textToHTML(text) {
  if ( !text ) return "";
  const value = String(text).trim();
  if ( /<[a-z][\s\S]*>/i.test(value) ) return value;
  // Plain text: escape it, keep paragraphs and line breaks, and support **bold** and *italic*
  const inline = line => esc(line)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(?!\s)(.+?)\*/g, "<em>$1</em>");
  return value.split(/\n{2,}/).map(p => `<p>${inline(p).replace(/\n/g, "<br>")}</p>`).join("");
}

/** Shared mutable references, used to avoid circular imports between UI modules. */
export const registry = {
  dock: null,
  openManager: null
};
