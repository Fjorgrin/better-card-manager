# Better Card Manager

A friendlier way to use Foundry VTT card decks, for GMs and for players who rarely use Foundry.

## What it does

- **Hand dock**: every user can show their hand (hidden by default: open it from the hand button in the Card Table controls, or in the module settings) as a fan of cards above the macro bar, with a deck selector and a **Draw** button (Shift+click to draw several). Drag cards to the scene to play them, right-click for every other action, click to look closer, drop cards on the dock to take them. Drag its bar to move it anywhere on screen (double-click the bar to put it back above the macro bar), and drag the small handle in its bottom-right corner to resize it like a window: right/left for the width, down/up for the card size (double-click the handle resets the size); the fan overlaps more instead of scrolling when the dock is narrow.
- **Automatic stacks**: the GM only creates decks. Hands (one per user), table piles (one per scene) and discard piles (one per deck) are created automatically in a `Better Card Manager` folder.
- **Make a player draw** (GM): from a deck's row in the card manager, or its right-click menu on the table, choose a connected player. Their screen shows the draw as if they had clicked Draw: they pick from the spread if the deck uses one (they cannot cancel it), and the card goes where the deck behaviour says. It works even for decks hidden from players.
- **Reversed cards (tarot)**: in *Deck behaviour*, set the chance (in %) that a card drawn from the deck straight onto the table lands upside down. Reversed cards are marked in the reveal, the zoom view, the hover preview and the chat message.
- **Choose who draws from each deck**: decks are hidden from players until you enable them in *Deck behaviour*, where you can allow every player or only some players. Players only see, in the hand dock, the decks they can draw from. On the table they still see every deck you place there, but a deck they cannot draw from, and its discard pile, are only shown to them: they cannot take cards from them, move them or drop cards on them.
- **Players don't need deck permissions**: draws, plays and passes are executed by the connected GM through a socket, so players can draw from a deck without owning it (or seeing its contents).
- **Animated reveals**: a deck can be set to *Reveal* mode (e.g. Deck of Many Things). The card flies in, flips and is shown to everyone (or only to the drawer and the GM). With *Pick one from a spread* the drawer chooses a face-down card from a random spread. After the reveal the card goes to the drawer's hand, the table, the discard pile, or back into the deck.
- **Card text everywhere**: the card's face text (its effect) is shown next to the card in reveals, in the zoom view, in the hover preview and in the chat message.
- **Activate**: from the hand or the table, *Activate* shows the card to everyone with the reveal animation and its text, records it in chat, and turns a face-down table card face up. *Activate, then discard* also sends it to the discard pile.
- **Card table layer**: a dedicated canvas layer (Card Table controls) where cards can be moved, multi-selected (Shift+click), rotated (Q / E), flipped (F or double-click), taken into your hand (H, or drag onto the dock), brought to front / sent to back, locked by the GM, discarded (Delete) or returned to their deck. The *Play cards face down* toggle in the same controls makes the cards you put on the table from your hand, or straight from a deck, land face down; Alt+drop plays a card the other way. Hovering a face-down card only shows its back; who played it (and the GM) can look at it with *Look closer* in its menu, and by default only they can flip, activate or take it (see *Who can handle cards on the table* in the settings).
- **Decks and piles on the table**: drag a deck or pile from the Cards sidebar or the card manager onto the scene (or use *Put on the table* in the manager, which also places the deck's discard pile next to it). A deck shows its back, a pile its top card, both with thickness, name and card count. Drag a deck or pile to take its top card (drop it on the table, Alt for the other face, or on the hand dock); Shift+drag moves the whole stack; double-click draws (following the deck's mode) or takes the top card of a pile. Drop cards on a pile to add them, on their own deck to return them. Right-click: draw, draw onto the table, shuffle, deal, deck behaviour, shuffle a discard pile back, z-order, lock, remove from the table.
- **Seats around the table**: mark a scene as a card table in the card manager (Table section) and choose each user's seat: bottom, top, left or right. Each user's view turns so that their side of the table is at the bottom of their screen, like sitting at a real table, and the cards they play face them. Deck and pile names stay readable; arrow-key and edge panning follow the turned view. The grid is not shown while a view is turned.
- **Card manager** (GM): every deck, hand and the current table in one window. Draw, deal, shuffle, reset, per-deck behaviour, and **New deck from folder** (every image in a folder becomes a card).
- **Compact chat**: one short line per action, or no messages at all.

## Settings

World: create hands automatically, chat messages, who can handle the cards on the table, card size on the table, reveal duration.
Client: show the dock, card size in the dock, hover preview, switch to the table tools after playing a card.

## API

`game.modules.get("better-card-manager").api` exposes the client functions (`drawFromDeck`, `revealDraw`, `activateCard`, `placeOnTable`, `placeStackOnTable`, `drawToTable`, `moveCards`, `flipCards`, `showToEveryone`, `openManager`, `openDeckSettings`, `createDeckFromFolderDialog`, `playReveal`, ...) and the stack helpers (`stacks`).


## Installation

In Foundry VTT, open **Add-on Modules → Install Module** and search for *Better Card Manager*, or paste this manifest URL:

```
https://github.com/Fjorgrin/better-card-manager/releases/latest/download/module.json
```

Requires Foundry VTT version 14. System agnostic. (Version 1.0.1 also works with Foundry VTT 13.)

## Notes

- A GM must be connected for players' actions to work.
- Table cards are real Card documents in the scene's table pile: resetting a deck collects them as usual.

## License

[MIT](LICENSE) © Fjorgrin
