import { MODULE_ID } from "./constants.mjs";

/**
 * Seats around a card table.
 *
 * A scene flagged as a card table gives every user a seat: a side of the table as seen in the default view.
 * Each client rotates its own view of the canvas so that its seat is at the bottom of the screen, like sitting at a
 * real table. Only the local camera turns (canvas.stage.rotation): documents and positions stay the same for
 * everyone, and pointer coordinates are converted through the rotation by PIXI.
 */

/** View rotation, in degrees, for each seat. */
export const SEATS = Object.freeze({bottom: 0, right: 90, top: 180, left: 270});

const ANIMATION = `${MODULE_ID}.seatView`;

/**
 * Is a scene used as a card table with seats?
 * @param {Scene} [scene]
 * @returns {boolean}
 */
export function isCardTable(scene = canvas?.scene) {
  return !!scene?.getFlag(MODULE_ID, "cardTable");
}

/**
 * The seat of a user at the table of a scene ("bottom" when the scene has no seats).
 * @param {User|string} [user]
 * @param {Scene} [scene]
 * @returns {string}
 */
export function seatOf(user = game.user, scene = canvas?.scene) {
  if ( !isCardTable(scene) ) return "bottom";
  const id = typeof user === "string" ? user : user?.id;
  const seat = scene.getFlag(MODULE_ID, "seats")?.[id];
  return seat in SEATS ? seat : "bottom";
}

/**
 * The rotation of a user's view, in degrees.
 * @param {User|string} [user]
 * @param {Scene} [scene]
 * @returns {number}
 */
export function viewAngle(user = game.user, scene = canvas?.scene) {
  return SEATS[seatOf(user, scene)];
}

/**
 * The rotation that makes a card face a user from their seat (the card looks upright on their screen).
 * @param {User|string} user
 * @param {Scene} scene
 * @returns {number}  Degrees
 */
export function cardAngleFor(user, scene) {
  return (360 - viewAngle(user, scene)) % 360;
}

/**
 * Turn the local view to the seat of the current user.
 * @param {object} [options]
 * @param {boolean} [options.animate=false]  Turn smoothly instead of instantly
 * @param {boolean} [options.refresh=true]   Re-constrain the view and refresh the texts on the table afterwards
 */
export async function applySeatView({animate = false, refresh = true} = {}) {
  const stage = canvas?.stage;
  if ( !stage ) return;
  const Anim = foundry.canvas.animation.CanvasAnimation;
  Anim.terminateAnimation(ANIMATION);
  const target = Math.toRadians(viewAngle());
  const full = Math.PI * 2;
  // Shortest turn from the current angle
  const delta = ((((target - stage.rotation) % full) + (full * 1.5)) % full) - Math.PI;
  if ( animate && canvas.ready && (Math.abs(delta) > 1e-4) ) {
    await Anim.animate([{parent: stage, attribute: "rotation", to: stage.rotation + delta}], {
      name: ANIMATION,
      duration: 700,
      easing: "easeInOutCosine",
      ontick: () => canvas[MODULE_ID]?.orientTexts?.()
    });
  }
  stage.rotation = target;
  if ( !refresh || !canvas.ready ) return;
  canvas.pan();
  canvas[MODULE_ID]?.orientTexts?.();
  canvas.perception?.update({refreshVision: true, refreshLighting: true, refreshOcclusion: true});
}

/* -------------------------------------------- */
/*  Panning in screen directions                */
/* -------------------------------------------- */

/** Depth counter: > 0 while the core pans the view in screen directions (arrow keys, dragging to an edge). */
let screenPan = 0;

/**
 * Run a core function that pans the view in screen directions, so that the pan follows the rotated view.
 * @param {Function} fn
 * @returns {Function}
 */
function screenPanned(fn) {
  return function(...args) {
    screenPan++;
    try {
      return fn.apply(this, args);
    } finally {
      screenPan--;
    }
  };
}

/**
 * Make keyboard panning and edge panning follow the rotated view.
 * Core computes those pans in screen directions and calls Canvas#animatePan with scene coordinates, which are only
 * equivalent when the view is not rotated: the offset is turned back by the view rotation.
 */
export function patchScreenPanning() {
  const Canvas = foundry.canvas.Canvas;
  const proto = Canvas.prototype;
  const marker = Symbol.for(`${MODULE_ID}.screenPan`);
  if ( !proto[marker] ) {
    proto[marker] = true;

    const animatePan = proto.animatePan;
    proto.animatePan = function(options = {}) {
      const rotation = this.stage?.rotation ?? 0;
      if ( (screenPan > 0) && rotation && Number.isNumeric(options.x) && Number.isNumeric(options.y) ) {
        const {x: px, y: py} = this.stage.pivot;
        const dx = options.x - px;
        const dy = options.y - py;
        const cos = Math.cos(rotation);
        const sin = Math.sin(rotation);
        options = {...options, x: px + (dx * cos) + (dy * sin), y: py - (dx * sin) + (dy * cos)};
      }
      return animatePan.call(this, options);
    };

    proto._onDragCanvasPan = screenPanned(proto._onDragCanvasPan);
  }

  // Keyboard panning: the core actions are private methods reached through their keybinding handlers
  let changed = false;
  for ( const [id, action] of game.keybindings.actions ) {
    if ( !id.startsWith("core.pan") || !action.onDown || action.onDown[marker] ) continue;
    action.onDown = screenPanned(action.onDown);
    action.onDown[marker] = true;
    changed = true;
  }
  if ( changed ) game.keybindings.initialize();
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

export function registerSeatHooks() {
  // Turn the view before the new scene is drawn, then refresh once it is ready
  Hooks.on("canvasInit", () => {
    if ( canvas.stage ) canvas.stage.rotation = Math.toRadians(viewAngle());
  });
  Hooks.on("canvasReady", () => applySeatView());
  // Seats changed (or the module flags were removed): turn the view when its angle is no longer right
  Hooks.on("updateScene", (scene, changes) => {
    if ( (scene !== canvas.scene) || !("flags" in changes) || !canvas.stage ) return;
    const full = Math.PI * 2;
    const current = ((canvas.stage.rotation % full) + full) % full;
    if ( Math.abs(current - Math.toRadians(viewAngle())) > 1e-4 ) applySeatView({animate: true});
  });
  Hooks.once("ready", () => patchScreenPanning());
}
