# Changelog

## 1.7.0

- Face-down cards on the table are protected: by default only who played a face-down card (and the GM) can flip, activate, take, give or discard it, or return it to its deck. The other players can still move and rotate it. This is what the default choice of the world setting "Who can handle cards on the table" now does; "Every card, face-down cards included" restores the old behaviour.
- "Look closer" on a face-down table card is now available to the player who played it, not only to the GM.
- A player who turns a card face down can turn it back up, even if somebody else played it.
- Cards of a selection that cannot be taken stay on the table, with a warning, instead of cancelling the action for all of them.

## 1.6.2

- Hands: with "Create hands automatically" on, a user who connects without a hand now gets one (before, hands were only created when the user was created and when the GM's client started). Overlapping requests no longer risk creating two hands for the same user.

## 1.6.1

- Hovering a face-down card on the table no longer shows its face, name and text to the GM: it shows its back, as it does for players. The GM can still look at it on purpose with "Look closer" in its right-click menu.

## 1.6.0

- "Play cards face down": a toggle in the Card Table controls (also in the module settings, per user). When it is on, cards you put on the table from your hand or straight from a deck land face down: dragging them onto the scene, pulling the top card of a deck on the table, and the first "play" / "draw onto the table" entry of the menus. Alt while dropping, and the second menu entry, play the other way.

## 1.5.2

- Card manager: the "drag onto the scene" hint of a deck only appears over the deck's image, instead of over the whole row (it flickered while moving to the row's buttons). The whole row can still be dragged.

## 1.5.1

- A deck placed on the table that a player cannot draw from, and its discard pile, are now only shown to that player: they cannot take cards from them (the discard pile was open to everyone), move them, open their menu or drop cards on them. The GM still checks every request.
- README: decks on the table are visible to every player; only the hand dock lists just the decks a player can draw from.

## 1.5.0

- Make a player draw: the GM chooses a connected player from a deck's row in the card manager or from the deck's menu on the table. The player's screen shows the draw as if they had clicked Draw (the spread to pick from, which cannot be cancelled, then the reveal), and the card goes where the deck behaviour says. It also works for decks hidden from players: the GM authorises that single draw.

## 1.4.1

- The hand dock resizes like a window: its top-left corner stays in place while the bottom-right corner follows the pointer (right/left: width, down/up: card size). It no longer grows on both sides at once.
- Drag the hand dock's bar to move it anywhere on screen; double-click the bar to put it back above the macro bar.

## 1.4.0

- Reversed cards, for tarot readings: in Deck behaviour, set the chance (in %) that a card drawn from the deck straight onto the table lands upside down for who drew it. Reversed cards are marked "Reversed" in the reveal, the zoom view, the hover preview and the chat message.

## 1.3.0

- Seats around the table: in the card manager (Table section), mark the current scene as a card table and choose each user's seat (bottom, top, left, right). Each user's view turns so that their side is at the bottom of their screen, and the cards they play face them.
- Deck and pile names and card counts stay readable from every seat.
- Arrow-key panning and panning at the screen edge follow the turned view.

## 1.2.0

- Decks are hidden from players by default: a deck appears in their hand dock only after you turn on "Players can see and draw from this deck" in its Deck behaviour. Decks whose behaviour you already saved keep their setting.
- The hand dock resize handle is now a small handle in the bottom-right corner, like the one of Foundry windows.

## 1.1.0

- Choose which players can draw from each deck (Deck behaviour → Who can draw). With no player checked, every player can draw, as before. The card manager shows the players allowed for each deck.
- The hand dock is hidden by default. Open it from the hand button in the Card Table controls, or with the "Show the hand dock" setting.
- Requires Foundry VTT 14.

## 1.0.1

- Foundry VTT 13 support (tested on 13.351).
- Escape now closes reveals, the card spread, the zoom view and menus without also opening Foundry's main menu.
- Tooltips no longer stay on top of reveals and zoom views.
- The pick-a-card spread fits narrow windows.

## 1.0.0

First public release.

- Hand dock above the macro bar for every user: fan of cards, deck selector, one-click Draw (Shift+click for several), drag cards to play them, right-click menu, drop cards to take them. Resizable from its corner handle.
- Hands, per-scene table piles and per-deck discard piles are created automatically. Players' actions are executed by the connected GM, so players can draw without owning the deck.
- Per-deck behaviour: draw into the hand, or animated reveal (optionally picking a card from a face-down spread) that sends the card to the hand, the table, the discard pile or back into the deck.
- Card text (effect) shown in reveals, zoom, hover preview and chat. Activate a card from the hand or the table to reveal it to everyone.
- Card Table canvas layer: move, box-select, rotate, flip, lock, z-order, discard, return to deck, take into hand.
- Decks and piles on the table: drag to take the top card, Shift+drag to move, double-click to draw, drop cards onto piles.
- GM manager window: draw, deal, shuffle, reset, deck behaviour, new deck from a folder of images, put a deck and its discard pile on the table.
