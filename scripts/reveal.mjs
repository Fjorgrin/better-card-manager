import { t, esc, getSetting, textToHTML } from "./constants.mjs";

/**
 * Full-screen overlays: the animated reveal, the pick-a-card spread, the zoom view and the hover preview.
 * They are plain DOM elements so they work the same way on every client and Foundry version.
 */

function preload(src) {
  return new Promise(resolve => {
    if ( !src ) return resolve();
    const img = new Image();
    img.onload = img.onerror = () => resolve();
    img.src = src;
  });
}

function shuffled(array) {
  const a = [...array];
  for ( let i = a.length - 1; i > 0; i-- ) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Card text as enriched HTML (links, inline rolls...), or an empty string. */
async function richText(text) {
  const html = textToHTML(text);
  if ( !html ) return "";
  try {
    return await foundry.applications.ux.TextEditor.implementation.enrichHTML(html);
  } catch(err) {
    return html;
  }
}

/**
 * Listen for Escape while an overlay is open. The listener runs in the capture phase and stops the event,
 * so Foundry's own Escape handling (which would open the main menu) does not run as well.
 * @param {Function} onEscape
 * @returns {Function} A function removing the listener.
 */
function captureEscape(onEscape) {
  const handler = event => {
    if ( event.key !== "Escape" ) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    onEscape();
  };
  document.addEventListener("keydown", handler, true);
  return () => document.removeEventListener("keydown", handler, true);
}

/** Hide any open tooltip, so it does not stay on top of an overlay. */
function hideTooltips() {
  game.tooltip?.deactivate?.();
}

/** Let the user scroll, select and click links in a text box without closing the overlay. */
function keepClicksInside(el) {
  el?.addEventListener("click", event => event.stopPropagation());
}

/* -------------------------------------------- */
/*  Reveal                                      */
/* -------------------------------------------- */

/**
 * Play the reveal animation: the card back flies in, flips, and shows its face with its name and text.
 * @param {object} data
 * @param {string} data.name
 * @param {string} data.img
 * @param {string} data.back
 * @param {string} [data.text]      The card text (effect), plain text or HTML.
 * @param {string} [data.by]
 * @param {string} [data.deckName]
 * @param {boolean} [data.reversed]  The card landed upside down (reversed, as in tarot)
 * @param {object} [options]
 * @param {boolean} [options.fromPick=false]          Start from the centre, continuing the pick animation.
 * @param {"draw"|"show"|"activate"} [options.kind]   Changes the caption and the glow.
 * @returns {Promise<void>} Resolves when the overlay is closed.
 */
export async function playReveal(data, {fromPick = false, kind = "draw"} = {}) {
  const [text] = await Promise.all([richText(data.text), preload(data.img), preload(data.back)]);
  const byKey = {activate: "Reveal.ActivatedBy", show: "Reveal.ShownBy"}[kind] ?? "Reveal.DrawnBy";
  const subtitle = [data.by ? t(byKey, {name: data.by}) : "", data.deckName ?? ""].filter(Boolean).join(" · ");
  return new Promise(resolve => {
    const el = document.createElement("div");
    el.className = ["bcm-overlay", "bcm-reveal", `kind-${kind}`, fromPick ? "from-pick" : "", text ? "has-text" : "",
      data.reversed ? "reversed" : ""].filter(Boolean).join(" ");
    el.innerHTML = `
      <div class="bcm-reveal-body">
        <div class="bcm-reveal-card">
          <div class="bcm-reveal-inner">
            <img class="bcm-reveal-face bcm-reveal-back" src="${esc(data.back)}" alt="">
            <img class="bcm-reveal-face bcm-reveal-front" src="${esc(data.img)}" alt="">
          </div>
        </div>
        <div class="bcm-reveal-caption">
          ${kind === "activate" ? `<div class="bcm-reveal-badge"><i class="fa-solid fa-bolt"></i> ${t("Reveal.Activated")}</div>` : ""}
          ${data.reversed ? `<div class="bcm-reveal-badge bcm-reversed-badge"><i class="fa-solid fa-arrows-up-down"></i> ${t("Reveal.Reversed")}</div>` : ""}
          <h2>${esc(data.name)}</h2>
          ${subtitle ? `<p>${esc(subtitle)}</p>` : ""}
          ${text ? `<div class="bcm-card-text">${text}</div>` : ""}
        </div>
      </div>
      <div class="bcm-overlay-hint">${t("Reveal.ClickToClose")}</div>`;
    keepClicksInside(el.querySelector(".bcm-card-text"));
    document.body.append(el);

    hideTooltips();
    let closed = false;
    let releaseEscape = () => {};
    const close = () => {
      if ( closed ) return;
      closed = true;
      releaseEscape();
      el.classList.add("closing");
      setTimeout(() => {
        el.remove();
        resolve();
      }, 350);
    };
    el.addEventListener("click", close);
    releaseEscape = captureEscape(close);
    const seconds = Number(getSetting("revealDuration")) || 0;
    if ( seconds > 0 ) setTimeout(close, 2200 + (seconds * 1000));
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("play")));
  });
}

/* -------------------------------------------- */
/*  Pick a card                                 */
/* -------------------------------------------- */

/**
 * Show a spread of face-down cards taken at random from the deck and let the user choose one.
 * @param {Cards} deck
 * @param {number} count   How many cards to spread.
 * @param {object} [options]
 * @param {boolean} [options.cancellable=true]  False when a GM made the user draw: a card must be chosen.
 * @returns {Promise<string|null>} The chosen card id, or null if cancelled.
 */
export function pickCard(deck, count = 5, {cancellable = true} = {}) {
  const available = deck.availableCards;
  if ( !available.length ) return Promise.resolve(null);
  const sample = shuffled(available).slice(0, Math.clamp(Number(count) || 5, 1, 13));
  const n = sample.length;
  return new Promise(resolve => {
    const el = document.createElement("div");
    el.className = "bcm-overlay bcm-picker";
    const cards = sample.map((card, i) => {
      const offset = i - ((n - 1) / 2);
      const style = `--rot:${offset * 6}deg;--lift:${Math.abs(offset) * 10}px;--delay:${i * 60}ms`;
      return `<button type="button" class="bcm-pick" data-card-id="${card.id}" style="${style}">
        <img src="${esc(card.back?.img || deck.img)}" alt=""></button>`;
    }).join("");
    el.innerHTML = `
      <h2 class="bcm-picker-title">${esc(t("Reveal.PickTitle", {deck: deck.name}))}</h2>
      <div class="bcm-picker-spread" style="--n:${n}">${cards}</div>
      ${cancellable ? `<button type="button" class="bcm-picker-cancel">${t("Reveal.Cancel")}</button>` : ""}`;
    document.body.append(el);

    hideTooltips();
    let done = false;
    let releaseEscape = () => {};
    const finish = id => {
      if ( done ) return;
      done = true;
      releaseEscape();
      el.classList.add(id ? "picked" : "closing");
      setTimeout(() => {
        el.remove();
        resolve(id);
      }, id ? 650 : 300);
    };
    el.querySelectorAll(".bcm-pick").forEach(btn => btn.addEventListener("click", event => {
      event.stopPropagation();
      btn.classList.add("chosen");
      finish(btn.dataset.cardId);
    }));
    el.querySelector(".bcm-picker-cancel")?.addEventListener("click", () => finish(null));
    // Escape is still captured when the spread cannot be cancelled, so it does not open Foundry's menu behind it
    releaseEscape = captureEscape(() => cancellable && finish(null));
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("play")));
  });
}

/* -------------------------------------------- */
/*  Zoom                                        */
/* -------------------------------------------- */

/** Show a single card in large size, with its text. Click or Escape closes it. */
export async function showZoom({img, name, text, reversed = false}) {
  const html = await richText(text);
  const el = document.createElement("div");
  el.className = `bcm-overlay bcm-zoom${html ? " has-text" : ""}${reversed ? " reversed" : ""}`;
  el.innerHTML = `<div class="bcm-zoom-body">
      <img src="${esc(img)}" alt="">
      <div class="bcm-zoom-info">
        <div class="bcm-zoom-name">${esc(name)}</div>
        ${reversed ? `<div class="bcm-reversed-tag"><i class="fa-solid fa-arrows-up-down"></i> ${t("Reveal.Reversed")}</div>` : ""}
        ${html ? `<div class="bcm-card-text">${html}</div>` : ""}
      </div>
    </div>
    <div class="bcm-overlay-hint">${t("Reveal.ClickToClose")}</div>`;
  keepClicksInside(el.querySelector(".bcm-card-text"));
  hideTooltips();
  let releaseEscape = () => {};
  const close = () => {
    releaseEscape();
    el.classList.add("closing");
    setTimeout(() => el.remove(), 250);
  };
  el.addEventListener("click", close);
  releaseEscape = captureEscape(close);
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add("play"));
}

/* -------------------------------------------- */
/*  Hover preview                               */
/* -------------------------------------------- */

let previewTimer = null;

let previewToken = 0;

/** Show a large preview of a card (and its text) on the left side of the screen after a short delay. */
export function showPreview({img, name, text, reversed = false}) {
  if ( !getSetting("hoverPreview") ) return;
  clearTimeout(previewTimer);
  const token = ++previewToken;
  previewTimer = setTimeout(async () => {
    const html = await richText(text);
    if ( token !== previewToken ) return;
    let el = document.getElementById("bcm-preview");
    if ( !el ) {
      el = document.createElement("div");
      el.id = "bcm-preview";
      document.body.append(el);
    }
    el.classList.toggle("reversed", !!reversed);
    el.innerHTML = `<img src="${esc(img)}" alt=""><div class="bcm-preview-name">${esc(name)}</div>`
      + (reversed ? `<div class="bcm-reversed-tag"><i class="fa-solid fa-arrows-up-down"></i> ${t("Reveal.Reversed")}</div>` : "")
      + (html ? `<div class="bcm-card-text">${html}</div>` : "");
    el.classList.add("visible");
  }, 350);
}

export function hidePreview() {
  clearTimeout(previewTimer);
  previewToken++;
  document.getElementById("bcm-preview")?.classList.remove("visible");
}
