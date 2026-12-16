import { MODULE_ID, t, esc } from "./constants.mjs";
import * as S from "./stacks.mjs";
import * as api from "./api.mjs";
import { SEATS, isCardTable, seatOf } from "./seats.mjs";

const { ApplicationV2, DialogV2 } = foundry.applications.api;

/**
 * The GM manager: every deck, hand and the current table in one window, with one-click actions.
 */
export class BCMManager extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "bcm-manager",
    classes: ["bcm-manager"],
    window: {
      title: "BCM.Manager.Title",
      icon: "fa-solid fa-cards",
      resizable: true
    },
    position: {width: 600, height: "auto"},
    actions: {
      newDeck: BCMManager.#onNewDeck,
      deckDraw: BCMManager.#onDeckDraw,
      deckDeal: BCMManager.#onDeckDeal,
      deckForce: BCMManager.#onDeckForce,
      deckToTable: BCMManager.#onDeckToTable,
      deckShuffle: BCMManager.#onDeckShuffle,
      deckReset: BCMManager.#onDeckReset,
      deckSettings: BCMManager.#onDeckSettings,
      openSheet: BCMManager.#onOpenSheet,
      createHands: BCMManager.#onCreateHands,
      handEmpty: BCMManager.#onHandEmpty,
      tableActivate: BCMManager.#onTableActivate,
      tableClear: BCMManager.#onTableClear
    }
  };

  /** @override */
  async _renderHTML(context, options) {
    const decks = game.cards.filter(c => c.type === "deck").sort((a, b) => a.name.localeCompare(b.name));
    const users = game.users.contents.sort((a, b) => (b.isGM - a.isGM) || a.name.localeCompare(b.name));
    const table = S.getTablePile(canvas.scene);

    const deckRows = decks.map(deck => {
      const s = S.deckSettings(deck);
      const mode = [
        s.mode === "reveal" ? t("Settings.Deck.ModeReveal") : t("Settings.Deck.ModeHand"),
        (s.mode === "reveal") && (s.drawStyle === "pick") ? t("Settings.Deck.StylePick") : null,
        s.reversedChance > 0 ? t("Manager.ReversedChance", {chance: s.reversedChance}) : null,
        !s.playersCanDraw ? t("Manager.GMOnlyDraw")
          : (s.allowedUsers?.length ? t("Manager.OnlyPlayers", {names: s.allowedUsers
            .map(id => game.users.get(id)?.name).filter(Boolean).join(", ")}) : null)
      ].filter(Boolean).join(" · ");
      return `<li class="bcm-mgr-row bcm-draggable" data-deck-id="${deck.id}" draggable="true">
        <span class="bcm-mgr-thumb-wrap" data-tooltip="${t("Manager.DragHint")}" data-tooltip-direction="LEFT">
          <img class="bcm-mgr-thumb" src="${esc(deck.img || "icons/svg/card-hand.svg")}" alt="" draggable="false"></span>
        <div class="bcm-mgr-info">
          <strong>${esc(deck.name)}</strong>
          <small>${t("Manager.Available", {available: deck.availableCards.length, total: deck.cards.size})} · ${esc(mode)}</small>
        </div>
        <div class="bcm-mgr-buttons">
          <button type="button" data-action="deckToTable" data-tooltip="${t("Manager.PutOnTable")}" ${canvas.ready ? "" : "disabled"}><i class="fa-solid fa-table-cells-large"></i></button>
          <button type="button" data-action="deckDraw" data-tooltip="${t("Manager.DrawToMyHand")}"><i class="fa-solid fa-hand-holding"></i></button>
          <button type="button" data-action="deckDeal" data-tooltip="${t("Manager.Deal")}"><i class="fa-solid fa-share-nodes"></i></button>
          <button type="button" data-action="deckForce" data-tooltip="${t("Manager.ForceDraw")}"><i class="fa-solid fa-hand-point-right"></i></button>
          <button type="button" data-action="deckShuffle" data-tooltip="${t("Manager.Shuffle")}"><i class="fa-solid fa-shuffle"></i></button>
          <button type="button" data-action="deckReset" data-tooltip="${t("Manager.Reset")}"><i class="fa-solid fa-rotate"></i></button>
          <button type="button" data-action="deckSettings" data-tooltip="${t("Manager.DeckSettings")}"><i class="fa-solid fa-gear"></i></button>
          <button type="button" data-action="openSheet" data-tooltip="${t("Manager.OpenSheet")}"><i class="fa-solid fa-up-right-from-square"></i></button>
        </div>
      </li>`;
    }).join("") || `<li class="bcm-mgr-empty">${t("Manager.NoDecks")}</li>`;

    const handRows = users.map(user => {
      const hand = S.findHand(user.id);
      return `<li class="bcm-mgr-row" data-user-id="${user.id}" ${hand ? `data-stack-id="${hand.id}"` : ""}>
        <span class="bcm-mgr-dot ${user.active ? "online" : ""}" style="--user-color:${esc(user.color?.css ?? user.color)}"></span>
        <div class="bcm-mgr-info">
          <strong>${esc(user.name)}${user.isGM ? ` <i class="fa-solid fa-crown" data-tooltip="GM"></i>` : ""}</strong>
          <small>${hand ? t("Manager.CardsInHand", {count: hand.cards.size}) : t("Manager.NoHandYet")}</small>
        </div>
        <div class="bcm-mgr-buttons">${hand ? `
          <button type="button" data-action="openSheet" data-tooltip="${t("Manager.OpenSheet")}"><i class="fa-solid fa-up-right-from-square"></i></button>
          <button type="button" data-action="handEmpty" data-tooltip="${t("Manager.EmptyHand")}"><i class="fa-solid fa-box-archive"></i></button>` : ""}
        </div>
      </li>`;
    }).join("");

    const tableInfo = canvas.scene
      ? t("Manager.TableInfo", {scene: esc(canvas.scene.name), count: table?.cards.size ?? 0})
      : t("Manager.NoScene");

    // Seats around the table of the current scene
    const seated = isCardTable(canvas.scene);
    const seatOptions = current => Object.keys(SEATS).map(seat =>
      `<option value="${seat}" ${seat === current ? "selected" : ""}>${t(`Seats.${seat}`)}</option>`).join("");
    const seatRows = seated ? users.map(user => `<li>
        <span class="bcm-mgr-dot ${user.active ? "online" : ""}" style="--user-color:${esc(user.color?.css ?? user.color)}"></span>
        <span class="bcm-seat-name">${esc(user.name)}</span>
        <select data-seat-user="${user.id}" aria-label="${esc(t("Seats.SeatOf", {user: user.name}))}">${seatOptions(seatOf(user, canvas.scene))}</select>
      </li>`).join("") : "";
    const seatsHTML = `
        <div class="bcm-mgr-seats">
          <label class="bcm-check"><input type="checkbox" data-seat-toggle ${seated ? "checked" : ""} ${canvas.scene ? "" : "disabled"}>
            ${t("Seats.Enable")}</label>
          ${seated ? `<ul class="bcm-seat-list">${seatRows}</ul><p class="hint">${t("Seats.Hint")}</p>` : ""}
        </div>`;

    return `
      <section class="bcm-mgr-section">
        <header><h3><i class="fa-solid fa-layer-group"></i> ${t("Manager.Decks")}</h3>
          <button type="button" data-action="newDeck"><i class="fa-solid fa-folder-plus"></i> ${t("Manager.NewDeck")}</button></header>
        <ul class="bcm-mgr-list">${deckRows}</ul>
      </section>
      <section class="bcm-mgr-section">
        <header><h3><i class="fa-solid fa-users"></i> ${t("Manager.Hands")}</h3>
          <button type="button" data-action="createHands"><i class="fa-solid fa-user-plus"></i> ${t("Manager.CreateHands")}</button></header>
        <ul class="bcm-mgr-list">${handRows}</ul>
      </section>
      <section class="bcm-mgr-section">
        <header><h3><i class="fa-solid fa-table-cells-large"></i> ${t("Manager.Table")}</h3></header>
        <div class="bcm-mgr-table">
          <span>${tableInfo}</span>
          <button type="button" data-action="tableActivate" ${canvas.ready ? "" : "disabled"}><i class="fa-solid fa-hand-pointer"></i> ${t("Manager.TableTools")}</button>
          <button type="button" data-action="tableClear" ${table?.cards.size ? "" : "disabled"}><i class="fa-solid fa-broom"></i> ${t("Manager.TableClear")}</button>
        </div>${seatsHTML}
      </section>`;
  }

  /** @override */
  _replaceHTML(result, content, options) {
    content.innerHTML = result;
  }

  /** @override */
  _onRender(context, options) {
    super._onRender?.(context, options);
    if ( this._dragBound ) return;
    this._dragBound = true;
    // Seats: turn the card table on or off for the current scene, and choose where each user sits
    this.element.addEventListener("change", event => {
      const scene = canvas.scene;
      if ( !scene || !game.user.isGM ) return;
      const el = event.target;
      if ( el.matches?.("[data-seat-toggle]") ) return scene.setFlag(MODULE_ID, "cardTable", el.checked);
      if ( el.matches?.("[data-seat-user]") ) {
        return scene.update({[`flags.${MODULE_ID}.seats.${el.dataset.seatUser}`]: el.value});
      }
    });
    // Drag a deck row onto the scene to put the deck on the table
    this.element.addEventListener("dragstart", event => {
      const row = event.target.closest?.("[data-deck-id]");
      const deck = game.cards.get(row?.dataset.deckId);
      if ( !deck ) return;
      game.tooltip?.deactivate?.();
      event.dataTransfer.setData("text/plain", JSON.stringify(deck.toDragData()));
      const img = row.querySelector("img");
      if ( img ) event.dataTransfer.setDragImage(img, img.width / 2, img.height / 2);
    });
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  static #deck(target) {
    return game.cards.get(target.closest("[data-deck-id]")?.dataset.deckId);
  }

  static async #onDeckDraw(event, target) {
    const deck = BCMManager.#deck(target);
    const hand = await S.ensureHand(game.user);
    return api.drawFromDeck(deck, hand);
  }

  static async #onDeckShuffle(event, target) {
    const deck = BCMManager.#deck(target);
    if ( deck ) return api.request("shuffle", {deckId: deck.id});
  }

  static async #onDeckReset(event, target) {
    const deck = BCMManager.#deck(target);
    if ( !deck ) return;
    const confirmed = await DialogV2.confirm({
      window: {title: t("Dialog.ResetTitle")},
      content: `<p>${t("Dialog.ResetContent", {deck: esc(deck.name)})}</p>`
    });
    if ( confirmed ) return api.request("resetDeck", {deckId: deck.id});
  }

  static async #onDeckDeal(event, target) {
    const deck = BCMManager.#deck(target);
    if ( deck ) return dealDialog(deck);
  }

  static async #onDeckForce(event, target) {
    const deck = BCMManager.#deck(target);
    if ( deck ) return forceDrawDialog(deck);
  }

  static async #onDeckToTable(event, target) {
    const deck = BCMManager.#deck(target);
    if ( deck ) return api.placeDeckWithDiscard(deck);
  }

  static async #onDeckSettings(event, target) {
    const deck = BCMManager.#deck(target);
    if ( deck ) return openDeckSettings(deck);
  }

  static #onOpenSheet(event, target) {
    const id = target.closest("[data-stack-id]")?.dataset.stackId ?? target.closest("[data-deck-id]")?.dataset.deckId;
    game.cards.get(id)?.sheet.render(true);
  }

  static async #onCreateHands() {
    const userIds = game.users.filter(u => !S.findHand(u.id)).map(u => u.id);
    if ( userIds.length ) await api.request("ensureHands", {userIds});
  }

  static async #onHandEmpty(event, target) {
    const handId = target.closest("[data-stack-id]")?.dataset.stackId;
    if ( handId ) return api.request("emptyHand", {handId});
  }

  static #onTableActivate() {
    canvas[MODULE_ID]?.activate();
  }

  static #onTableClear() {
    return api.clearTable();
  }

  static async #onNewDeck() {
    return createDeckFromFolderDialog();
  }
}

/* -------------------------------------------- */
/*  Deal dialog                                 */
/* -------------------------------------------- */

export async function dealDialog(deck) {
  const players = game.users.filter(u => !u.isGM);
  const checks = players.map(u => `<label class="bcm-check"><input type="checkbox" name="u_${u.id}" ${u.active ? "checked" : ""}> ${esc(u.name)}</label>`).join("")
    || `<p>${t("Dialog.NoPlayers")}</p>`;
  const result = await DialogV2.prompt({
    window: {title: t("Dialog.DealTitle", {deck: deck.name})},
    content: `<div class="form-group"><label>${t("Dialog.CardsEach")}</label>
        <input type="number" name="count" value="1" min="1" step="1"></div>
      <fieldset class="bcm-check-list"><legend>${t("Dialog.DealTo")}</legend>${checks}</fieldset>`,
    ok: {
      label: t("Manager.Deal"),
      callback: (ev, button) => {
        const form = button.form;
        const userIds = players.filter(u => form.elements[`u_${u.id}`]?.checked).map(u => u.id);
        return {count: Number(form.elements.count.value) || 1, userIds};
      }
    },
    rejectClose: false
  });
  if ( !result?.userIds.length ) return;
  return api.request("deal", {deckId: deck.id, userIds: result.userIds, count: result.count});
}

/* -------------------------------------------- */
/*  Deck settings dialog                        */
/* -------------------------------------------- */

/**
 * GM: choose a connected player and make them draw from a deck.
 * @param {Cards} deck
 */
export async function forceDrawDialog(deck) {
  const players = game.users.filter(u => !u.isGM && u.active).sort((a, b) => a.name.localeCompare(b.name));
  if ( !players.length ) return ui.notifications.warn(t("Dialog.NoOnlinePlayers"));
  const options = players.map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join("");
  const userId = await DialogV2.prompt({
    window: {title: t("Dialog.ForceDrawTitle", {deck: deck.name})},
    position: {width: 440},
    content: `<div class="form-group"><label>${t("Dialog.ForceDrawPlayer")}</label>
        <select name="userId">${options}</select></div>
      <p class="hint">${t("Dialog.ForceDrawHint")}</p>`,
    ok: {
      label: t("Dialog.ForceDrawButton"),
      icon: "fa-solid fa-hand-point-right",
      callback: (event, button) => button.form.elements.userId.value
    },
    rejectClose: false
  });
  if ( userId ) return api.forceDraw(deck, game.users.get(userId));
}

function option(value, current, label) {
  return `<option value="${value}" ${value === current ? "selected" : ""}>${label}</option>`;
}

export async function openDeckSettings(deck) {
  const s = S.deckSettings(deck);
  const players = game.users.filter(u => !u.isGM).sort((a, b) => a.name.localeCompare(b.name));
  const allowed = new Set(s.allowedUsers ?? []);
  const playerChecks = players.map(u => `<label class="bcm-check">
      <input type="checkbox" name="allow_${u.id}" ${allowed.has(u.id) ? "checked" : ""}> ${esc(u.name)}</label>`).join("")
    || `<p class="hint">${t("Dialog.NoPlayers")}</p>`;
  const content = `
    <p class="hint">${t("Settings.Deck.Intro")}</p>
    <div class="form-group">
      <label>${t("Settings.Deck.PlayersCanDraw")}</label>
      <input type="checkbox" name="playersCanDraw" ${s.playersCanDraw ? "checked" : ""}>
      <p class="hint">${t("Settings.Deck.PlayersCanDrawHint")}</p>
    </div>
    <fieldset class="bcm-who-can-draw" ${s.playersCanDraw ? "" : "disabled"}>
      <legend>${t("Settings.Deck.WhoCanDraw")}</legend>
      <div class="bcm-check-list">${playerChecks}</div>
      <p class="hint">${t("Settings.Deck.WhoCanDrawHint")}</p>
    </fieldset>
    <div class="form-group">
      <label>${t("Settings.Deck.Mode")}</label>
      <select name="mode">
        ${option("hand", s.mode, t("Settings.Deck.ModeHand"))}
        ${option("reveal", s.mode, t("Settings.Deck.ModeReveal"))}
      </select>
    </div>
    <p class="hint">${t("Settings.Deck.ModeHint")}</p>
    <fieldset>
      <legend>${t("Settings.Deck.RevealOptions")}</legend>
      <div class="form-group">
        <label>${t("Settings.Deck.DrawStyle")}</label>
        <select name="drawStyle">
          ${option("top", s.drawStyle, t("Settings.Deck.StyleTop"))}
          ${option("pick", s.drawStyle, t("Settings.Deck.StylePick"))}
        </select>
      </div>
      <div class="form-group">
        <label>${t("Settings.Deck.PickCount")}</label>
        <input type="number" name="pickCount" value="${s.pickCount}" min="1" max="13" step="1">
      </div>
      <div class="form-group">
        <label>${t("Settings.Deck.RevealTarget")}</label>
        <select name="revealTarget">
          ${option("hand", s.revealTarget, t("Settings.Deck.TargetHand"))}
          ${option("table", s.revealTarget, t("Settings.Deck.TargetTable"))}
          ${option("discard", s.revealTarget, t("Settings.Deck.TargetDiscard"))}
          ${option("deck", s.revealTarget, t("Settings.Deck.TargetDeck"))}
        </select>
      </div>
      <div class="form-group">
        <label>${t("Settings.Deck.RevealToAll")}</label>
        <input type="checkbox" name="revealToAll" ${s.revealToAll ? "checked" : ""}>
      </div>
    </fieldset>
    <div class="form-group">
      <label>${t("Settings.Deck.AutoReshuffle")}</label>
      <input type="checkbox" name="autoReshuffle" ${s.autoReshuffle ? "checked" : ""}>
    </div>
    <div class="form-group">
      <label>${t("Settings.Deck.ReversedChance")}</label>
      <input type="number" name="reversedChance" min="0" max="100" step="1" value="${Number(s.reversedChance) || 0}">
      <p class="hint">${t("Settings.Deck.ReversedChanceHint")}</p>
    </div>`;

  const data = await DialogV2.prompt({
    window: {title: t("Settings.Deck.Title", {deck: deck.name})},
    position: {width: 480},
    content,
    render: (event, dialog) => {
      // The player list only matters when players can draw
      const form = dialog.element.querySelector("form") ?? dialog.element;
      const toggle = form.querySelector("[name=playersCanDraw]");
      const fieldset = form.querySelector(".bcm-who-can-draw");
      toggle?.addEventListener("change", () => fieldset.disabled = !toggle.checked);
    },
    ok: {
      label: t("Dialog.Save"),
      icon: "fa-solid fa-floppy-disk",
      callback: (event, button) => {
        const f = button.form.elements;
        return {
          playersCanDraw: f.playersCanDraw.checked,
          allowedUsers: players.filter(u => f[`allow_${u.id}`]?.checked).map(u => u.id),
          mode: f.mode.value,
          drawStyle: f.drawStyle.value,
          pickCount: Math.clamp(Number(f.pickCount.value) || 5, 1, 13),
          revealTarget: f.revealTarget.value,
          revealToAll: f.revealToAll.checked,
          autoReshuffle: f.autoReshuffle.checked,
          reversedChance: Math.clamp(Math.round(Number(f.reversedChance.value) || 0), 0, 100)
        };
      }
    },
    rejectClose: false
  });
  if ( data ) await deck.setFlag(MODULE_ID, "settings", data);
}

/* -------------------------------------------- */
/*  Deck from folder                            */
/* -------------------------------------------- */

const FilePicker = () => foundry.applications.apps.FilePicker.implementation;

async function browseFolder(path) {
  for ( const source of ["data", "public"] ) {
    try {
      const result = await FilePicker().browse(source, path);
      if ( result?.files ) return result.files;
    } catch(err) {
      // Try the next source
    }
  }
  return [];
}

function nameFromPath(path) {
  const file = decodeURIComponent(path.split("/").pop() ?? "");
  return file.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim() || file;
}

export async function createDeckFromFolderDialog() {
  const content = `
    <p class="hint">${t("Dialog.NewDeckIntro")}</p>
    <div class="form-group">
      <label>${t("Dialog.DeckName")}</label>
      <input type="text" name="name" value="${esc(t("Dialog.DeckNameDefault"))}" required>
    </div>
    <div class="form-group">
      <label>${t("Dialog.Folder")}</label>
      <div class="form-fields">
        <input type="text" name="folder" placeholder="worlds/my-world/cards">
        <button type="button" class="icon" data-browse="folder" data-type="folder" data-tooltip="${t("Dialog.Browse")}"><i class="fa-solid fa-folder-open"></i></button>
      </div>
    </div>
    <div class="form-group">
      <label>${t("Dialog.BackImage")}</label>
      <div class="form-fields">
        <input type="text" name="back" placeholder="${t("Dialog.Optional")}">
        <button type="button" class="icon" data-browse="back" data-type="image" data-tooltip="${t("Dialog.Browse")}"><i class="fa-solid fa-file-image"></i></button>
      </div>
    </div>
    <p class="hint">${t("Dialog.BackHint")}</p>`;

  const data = await DialogV2.prompt({
    window: {title: t("Dialog.NewDeckTitle")},
    position: {width: 520},
    content,
    render: (event, dialog) => {
      const root = dialog.element;
      root.querySelectorAll("[data-browse]").forEach(button => button.addEventListener("click", () => {
        const input = root.querySelector(`[name="${button.dataset.browse}"]`);
        new (FilePicker())({
          type: button.dataset.type,
          current: input.value,
          callback: path => {
            input.value = path;
          }
        }).render(true);
      }));
    },
    ok: {
      label: t("Dialog.Create"),
      icon: "fa-solid fa-folder-plus",
      callback: (event, button) => {
        const f = button.form.elements;
        return {name: f.name.value.trim(), folder: f.folder.value.trim().replace(/\/+$/, ""), back: f.back.value.trim()};
      }
    },
    rejectClose: false
  });
  if ( !data?.folder ) return;

  const exts = Object.keys(CONST.IMAGE_FILE_EXTENSIONS);
  const back = data.back ? decodeURIComponent(data.back) : "";
  const files = (await browseFolder(data.folder))
    .filter(f => exts.includes(f.split(".").pop().toLowerCase()))
    .filter(f => decodeURIComponent(f) !== back)
    .sort((a, b) => a.localeCompare(b, undefined, {numeric: true}));
  if ( !files.length ) return ui.notifications.warn(t("Notify.NoImages", {folder: data.folder}));

  const cards = files.map((img, i) => {
    const name = nameFromPath(img);
    return {name, faces: [{name, img}], face: 0, back: {img: data.back || ""}, sort: i};
  });
  const deck = await Cards.implementation.create({
    name: data.name || t("Dialog.DeckNameDefault"),
    type: "deck",
    img: data.back || files[0],
    cards
  });
  await deck.shuffle({chatNotification: false});
  ui.notifications.info(t("Notify.DeckCreated", {deck: deck.name, count: cards.length}));
  return deck;
}
