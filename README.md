# Evan Jeopardy

## Game night
1. Connect this computer to the TV and put every device on the same Wi-Fi.
2. In this folder, run `npm start`. The TV board and the host screen open in their own windows, with the host already signed in. The window also prints all the addresses and the host PIN. If Windows asks about the firewall, tick both private and public networks. If phones cannot load the page, check that Node is allowed for your Wi-Fi's network type under "Allow an app through Windows Firewall".
3. Set Windows to extend the display, not duplicate it (Win+P). Drag the board window to the TV and click it once for full screen and sound.
4. Keep the host window on the laptop screen. The host can also use another device at the `/host` address.
5. Players scan the QR code on the TV. Ask them to lengthen their phone's auto-lock.

If the QR code shows the wrong address, start with the right one: `$env:HOST_IP='192.168.x.x'; npm start`

## Host keys
Space: reveal category, open buzzers, back to board. R: right. W: wrong. V: reveal answer. P: play clip. U: undo. In the Krillion, Space moves to the next step.

## Writing clues
Open `/editor` and enter the PIN. Changes save by themselves. Clues live in `data/game.json` and clips in `data/media`; copy the `data` folder to back everything up. If a video does not play in the editor, it will not play on the TV: convert it to mp4 (H.264).

Double-click the dollar bar at the top of a clue (or any empty part of its card) to make it a Daily Double, and again to undo that. The standard is 1 in Jeopardy and 2 in Double Jeopardy. If a round has none chosen, the game places the standard number at random.

## The Krillion
Write up to 3 questions in the editor's Krillion tab, with the answers you expect listed by tier, one per line. Other accepted spellings go after a bar: `P!nk | Pink`. They are saved in `data/krillion.json`. Blank questions are skipped. It follows the round 2 standings, in place of Final Jeopardy: press Space or Start the Krillion. To see it sooner, press View Krillion at the top of the host screen; with no questions written, it uses a sample one. Press New game afterwards to clear the scores and return to the start menu.

Read the question, then start the 60 seconds. One phone types for each team: whoever joined that team first, or a teammate if that phone drops off. When time runs out, whatever is typed counts. You then judge each answer (accept a listed match, choose a tier, or reject it) and press Reveal. Nothing shows as wrong before that. Points are added to the Jeopardy scores.

| Tier | Points |
|---|---|
| Plankton | $600 |
| Schooler | $1,200 |
| Rare | $1,800 |
| Deep Cut | $2,400 |
| One in a Krillion | $3,000 |

Every start opens on the start menu with a new game. Teams and players carry over, but stopping the server ends the game in progress.

## Code
`lib/game.js` holds the rules, `lib/views.js` decides what each screen may see, `server.js` connects everything. Run `npm test` after changes.
