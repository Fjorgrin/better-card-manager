import { MODULE_ID, SOCKET_NAME, t } from "./constants.mjs";

/**
 * A small request/response relay: players ask the active GM to perform card operations that require
 * ownership of stacks they do not own (decks, the table pile, other hands).
 */

const handlers = new Map();
const broadcastHandlers = new Map();
const pending = new Map();
const TIMEOUT_MS = 15000;

export function registerHandler(name, fn) {
  handlers.set(name, fn);
}

export function registerBroadcast(name, fn) {
  broadcastHandlers.set(name, fn);
}

async function runHandler(action, args, user) {
  const fn = handlers.get(action);
  if ( !fn ) throw new Error(`Unknown BCM action "${action}"`);
  return fn(args ?? {}, user);
}

export function initSocket() {
  game.socket.on(SOCKET_NAME, async message => {
    switch ( message?.kind ) {
      case "request": {
        if ( !game.user.isActiveGM ) return;
        const user = game.users.get(message.userId);
        const response = {kind: "response", requestId: message.requestId, to: message.userId};
        try {
          if ( !user ) throw new Error("Unknown requesting user");
          response.result = await runHandler(message.action, message.args, user);
        } catch(err) {
          console.error(`${MODULE_ID} | Request "${message.action}" from ${user?.name} failed`, err);
          response.error = err.message;
        }
        game.socket.emit(SOCKET_NAME, response);
        break;
      }
      case "response": {
        if ( message.to !== game.user.id ) return;
        const entry = pending.get(message.requestId);
        if ( !entry ) return;
        pending.delete(message.requestId);
        clearTimeout(entry.timer);
        if ( message.error ) entry.reject(new Error(message.error));
        else entry.resolve(message.result);
        break;
      }
      case "broadcast": {
        const fn = broadcastHandlers.get(message.event);
        if ( fn ) fn(message.data, game.users.get(message.userId));
        break;
      }
    }
  });
}

/**
 * Execute an action with GM privileges. A GM runs it locally, a player relays it to the active GM.
 * @param {string} action
 * @param {object} args
 * @returns {Promise<any>}
 */
export async function gmRequest(action, args = {}) {
  if ( game.user.isGM ) return runHandler(action, args, game.user);
  if ( !game.users.activeGM ) throw new Error(t("Error.NoGM"));
  const requestId = foundry.utils.randomID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error(t("Error.Timeout")));
    }, TIMEOUT_MS);
    pending.set(requestId, {resolve, reject, timer});
    game.socket.emit(SOCKET_NAME, {kind: "request", requestId, action, args, userId: game.user.id});
  });
}

/**
 * Send an event to every other connected client, and optionally run it locally as well.
 * @param {string} event
 * @param {object} data
 * @param {object} [options]
 * @param {boolean} [options.includeSelf=false]
 */
export function broadcast(event, data, {includeSelf = false} = {}) {
  game.socket.emit(SOCKET_NAME, {kind: "broadcast", event, data, userId: game.user.id});
  if ( includeSelf ) broadcastHandlers.get(event)?.(data, game.user);
}
