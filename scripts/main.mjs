import { MODULE_ID, t, getSetting, registry } from "./constants.mjs";
import { initSocket, registerHandler, registerBroadcast } from "./socket.mjs";
import { handlers } from "./ops.mjs";
import * as S from "./stacks.mjs";
import * as api from "./api.mjs";
import { CardTableLayer } from "./table-layer.mjs";
import { HandDock } from "./dock.mjs";
import { BCMManager, openDeckSettings, createDeckFromFolderDialog, dealDialog, forceDrawDialog } from "./manager.mjs";
import { playReveal } from "./reveal.mjs";
import { registerSeatHooks, applySeatView } from "./seats.mjs";

/* -------------------------------------------- */
/*  Init                                        */
/* -------------------------------------------- */

Hooks.once("init", () => {
  registerSettings();
  registerKeybindings();

  CONFIG.Canvas.layers[MODULE_ID] = {layerClass: CardTableLayer, group: "interface"};
  registerSeatHooks();

  registry.openDeckSettings = openDeckSettings;
  registry.dealDialog = dealDialog;
  registry.forceDrawDialog = forceDrawDialog;
  registry.openManager = () => {
    const existing = foundry.applications.instances.get("bcm-manager");
    if ( existing ) return existing.render({force: true});
    return new BCMManager().render({force: true});
  };

  game.modules.get(MODULE_ID).api = {
    ...api,
    stacks: S,
    openManager: registry.openManager,
    openDeckSettings,
    createDeckFromFolderDialog,
    playReveal,
    applySeatView
  };
});

function registerSettings() {
  const rerenderDock = () => registry.dock?.render();
  const redrawTable = () => canvas[MODULE_ID]?.syncAll().then(() => {
    for ( const obj of canvas[MODULE_ID].cards.values() ) obj.refresh();
  });

  game.settings.register(MODULE_ID, "autoCreateHands", {
    name: "BCM.Settings.AutoCreateHands.Name",
    hint: "BCM.Settings.AutoCreateHands.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register(MODULE_ID, "chatMode", {
    name: "BCM.Settings.ChatMode.Name",
    hint: "BCM.Settings.ChatMode.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      compact: "BCM.Settings.ChatMode.Compact",
      none: "BCM.Settings.ChatMode.None"
    },
    default: "compact"
  });

  game.settings.register(MODULE_ID, "tableControl", {
    name: "BCM.Settings.TableControl.Name",
    hint: "BCM.Settings.TableControl.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      all: "BCM.Settings.TableControl.All",
      own: "BCM.Settings.TableControl.Own",
      open: "BCM.Settings.TableControl.Open"
    },
    default: "all"
  });

  game.settings.register(MODULE_ID, "tableCardHeight", {
    name: "BCM.Settings.TableCardHeight.Name",
    hint: "BCM.Settings.TableCardHeight.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: {min: 0.5, max: 8, step: 0.5},
    default: 2,
    onChange: redrawTable
  });

  game.settings.register(MODULE_ID, "revealDuration", {
    name: "BCM.Settings.RevealDuration.Name",
    hint: "BCM.Settings.RevealDuration.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: {min: 0, max: 30, step: 1},
    default: 0
  });

  game.settings.register(MODULE_ID, "showDock", {
    name: "BCM.Settings.ShowDock.Name",
    hint: "BCM.Settings.ShowDock.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
    onChange: rerenderDock
  });

  game.settings.register(MODULE_ID, "playFaceDown", {
    name: "BCM.Settings.PlayFaceDown.Name",
    hint: "BCM.Settings.PlayFaceDown.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
    // Keep the toggle in the Card Table controls in step when the setting changes elsewhere
    onChange: () => ui.controls?.render({reset: true})
  });

  game.settings.register(MODULE_ID, "dockCardHeight", {
    name: "BCM.Settings.DockCardHeight.Name",
    hint: "BCM.Settings.DockCardHeight.Hint",
    scope: "client",
    config: true,
    type: Number,
    range: {min: 60, max: 400, step: 1},
    default: 130,
    onChange: rerenderDock
  });

  game.settings.register(MODULE_ID, "hoverPreview", {
    name: "BCM.Settings.HoverPreview.Name",
    hint: "BCM.Settings.HoverPreview.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register(MODULE_ID, "autoActivateTable", {
    name: "BCM.Settings.AutoActivateTable.Name",
    hint: "BCM.Settings.AutoActivateTable.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register(MODULE_ID, "preReleaseMigrated", {
    scope: "world",
    config: false,
    type: Boolean,
    default: false
  });

  game.settings.register(MODULE_ID, "dockState", {
    scope: "client",
    config: false,
    type: Object,
    default: {}
  });
}

function registerKeybindings() {
  const withSelection = fn => () => {
    const layer = canvas[MODULE_ID];
    if ( !layer?.active || !layer.selected.size ) return false;
    fn(layer, layer.selectedCards);
    return true;
  };
  game.keybindings.register(MODULE_ID, "flip", {
    name: "BCM.Keys.Flip",
    editable: [{key: "KeyF"}],
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
    onDown: withSelection((layer, objs) => api.flipCards(layer.revealable(objs, {warn: true}).map(o => o.card)))
  });
  game.keybindings.register(MODULE_ID, "rotateLeft", {
    name: "BCM.Keys.RotateLeft",
    editable: [{key: "KeyQ"}],
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
    onDown: withSelection((layer, objs) => layer.rotate(objs, -90))
  });
  game.keybindings.register(MODULE_ID, "rotateRight", {
    name: "BCM.Keys.RotateRight",
    editable: [{key: "KeyE"}],
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
    onDown: withSelection((layer, objs) => layer.rotate(objs, 90))
  });
  game.keybindings.register(MODULE_ID, "takeToHand", {
    name: "BCM.Keys.TakeToHand",
    editable: [{key: "KeyH"}],
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
    onDown: withSelection((layer, objs) => api.takeToHand(layer.revealable(objs, {warn: true}).map(o => o.card)))
  });
}

/* -------------------------------------------- */
/*  Ready                                       */
/* -------------------------------------------- */

Hooks.once("ready", async () => {
  initSocket();
  for ( const [name, fn] of Object.entries(handlers) ) registerHandler(name, fn);
  registerBroadcast("forceDraw", (data, sender) => api.onForcedDraw(data, sender));
  registerBroadcast("reveal", data => {
    if ( data?.gmOnly && !game.user.isGM ) return;
    playReveal(data, {kind: data?.kind ?? "draw"});
  });

  registry.dock = new HandDock();
  registry.dock.render();

  if ( game.user.isActiveGM ) {
    try {
      await migratePreRelease();
    } catch(err) {
      console.error(`${MODULE_ID} | Could not migrate data from the pre-release module id`, err);
    }
  }

  if ( game.user.isActiveGM && getSetting("autoCreateHands") ) {
    try {
      for ( const user of game.users ) await S.ensureHand(user);
    } catch(err) {
      console.error(`${MODULE_ID} | Could not create hands`, err);
    }
  }
});

Hooks.on("createUser", async user => {
  if ( game.user.isActiveGM && getSetting("autoCreateHands") ) await S.ensureHand(user);
});

// A user who connects without a hand gets one (for example a user created while the GM's client missed it)
Hooks.on("userConnected", async (user, connected) => {
  if ( connected && game.user.isActiveGM && getSetting("autoCreateHands") ) await S.ensureHand(user);
});

/* -------------------------------------------- */
/*  Migration                                   */
/* -------------------------------------------- */

/**
 * The module was developed under the id "cgbm" before its public release. Move that data
 * (managed hands, tables and discard piles, deck settings, cards on tables) to the current id, once per world.
 */
async function migratePreRelease() {
  if ( getSetting("preReleaseMigrated") ) return;
  const OLD = "cgbm";
  const {ForcedDeletion} = foundry.data.operators;
  const move = doc => ({[`flags.${MODULE_ID}`]: doc.flags[OLD], [`flags.${OLD}`]: new ForcedDeletion()});
  let count = 0;
  for ( const stack of game.cards ) {
    const cards = stack.cards.filter(c => c.flags?.[OLD]).map(c => ({_id: c.id, ...move(c)}));
    if ( cards.length ) await stack.updateEmbeddedDocuments("Card", cards);
    count += cards.length;
    if ( stack.flags?.[OLD] ) {
      await stack.update(move(stack));
      count++;
    }
  }
  for ( const folder of game.folders.filter(f => f.flags?.[OLD]) ) {
    await folder.update({...move(folder), name: t("Stack.FolderName")});
    count++;
  }
  await game.settings.set(MODULE_ID, "preReleaseMigrated", true);
  if ( count ) console.log(`${MODULE_ID} | Migrated ${count} documents from the pre-release id "${OLD}"`);
}

/* -------------------------------------------- */
/*  Document changes                            */
/* -------------------------------------------- */

const refreshManager = foundry.utils.debounce(() => {
  const app = foundry.applications.instances.get("bcm-manager");
  if ( app?.rendered ) app.render();
}, 100);

function onCardChange(card, action) {
  canvas.ready && canvas[MODULE_ID]?.onCardChange(card, action);
  registry.dock?.render();
  refreshManager();
}

Hooks.on("createCard", card => onCardChange(card, "create"));
Hooks.on("updateCard", card => onCardChange(card, "update"));
Hooks.on("deleteCard", card => onCardChange(card, "delete"));

function onStackChange() {
  if ( canvas.ready ) canvas[MODULE_ID]?.syncAll();
  registry.dock?.render();
  refreshManager();
}

Hooks.on("createCards", onStackChange);
Hooks.on("updateCards", onStackChange);
Hooks.on("deleteCards", onStackChange);
Hooks.on("canvasReady", () => refreshManager());
Hooks.on("updateScene", (scene, changes) => {
  if ( (scene === canvas.scene) && ("flags" in changes) ) refreshManager();
});

/* -------------------------------------------- */
/*  Canvas drop: play a card on the table       */
/* -------------------------------------------- */

Hooks.on("dropCanvasData", (board, data, event) => {
  // A whole deck or pile, dragged from the Cards sidebar or the card manager
  if ( data?.type === "Cards" ) {
    fromUuid(data.uuid).then(stack => {
      if ( stack ) api.placeStackOnTable(stack, {x: data.x, y: data.y});
    });
    return false;
  }
  if ( data?.type !== "Card" ) return;
  fromUuid(data.uuid).then(card => {
    if ( !card ) return;
    // Dropped onto a deck or pile on the table: put it there
    const target = canvas[MODULE_ID]?.dropTargetAt({x: data.x, y: data.y});
    if ( target ) return api.dropCardsOnStack([card], target.stack);
    api.placeOnTable(card, {x: data.x, y: data.y, faceDown: api.faceDownFor(event)});
  });
  return false;
});

/* -------------------------------------------- */
/*  Cards sidebar button                        */
/* -------------------------------------------- */

Hooks.on("renderCardsDirectory", (app, html) => {
  if ( !game.user.isGM ) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  const actions = root?.querySelector(".header-actions");
  if ( !actions || actions.querySelector(".bcm-open-manager") ) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "bcm-open-manager";
  button.innerHTML = `<i class="fa-solid fa-cards"></i> ${t("Manager.Open")}`;
  button.addEventListener("click", () => registry.openManager());
  actions.append(button);
});
