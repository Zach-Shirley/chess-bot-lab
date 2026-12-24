# Chess Bot Lab

A small neural network that taught itself chess on one laptop, and a page where you can play it at every stage of its training.

**Play it:** https://zach-shirley.github.io/chess-bot-lab/

**Or open it offline:** download `Chess Bot Lab.html` and double-click it. It needs no internet and no install.

**Status:** finished. The strongest stage is about **2027 Elo on Stockfish's scale** (95% range 1934 to 2120). That's an estimate from playing chess engines, not a Chess.com or FIDE rating. Repeating the games with ten times the work for Stockfish gave 2022. [How it was measured](#how-strong-is-it).

![A game against the strongest stage, with the five moves it considered and how good each one looked](docs/play.jpg)

It was given the rules, random numbers for a brain, and time to play against itself. Nobody told it what a queen is worth, and it never saw a human game or another chess engine's opinion.

## What you can do on the page

- **Play any stage**, from "random numbers" to the strongest. Tap, drag, or use the arrow keys and Enter.
- **See what it's thinking:** its five best ideas, the reply it expects to each, and how many positions it looked at.
- **Watch two stages play** each other.
- **How it learns:** live pictures of the real network, using your own board. Follow one piece through it, look at its map of good and bad squares, or teach a copy of it one lesson at a time.

![The live picture of the network: the board on the left, 256 hidden numbers in the middle, one opinion on the right](docs/learn.jpg)

## How strong is it?

**About 2027 Elo on Stockfish's scale, with a 95% range of 1934 to 2120.** This is an estimate from playing chess engines. It is not a Chess.com or FIDE rating, and those would come out differently. Repeating the 120 games with ten times the work for Stockfish gave almost the same answer: **2022, with a range of 1913 to 2126** ([see below](#does-thinking-time-matter)).

Stockfish is one of the strongest chess programs, and it can be told to play at a chosen Elo. The last stage (15) played 120 games against six of those levels. It also played 60 against Maia, networks trained to move like people of a given Lichess rating.

| Opponent | Won | Drawn | Lost | Score |
|---|---|---|---|---|
| Stockfish set to 1320 | 18 | 1 | 1 | 92.5% |
| Stockfish set to 1500 | 17 | 2 | 1 | 90% |
| Stockfish set to 1700 | 16 | 0 | 4 | 80% |
| Stockfish set to 1900 | 11 | 2 | 7 | 60% |
| Stockfish set to 2100 | 10 | 1 | 9 | 52.5% |
| Stockfish set to 2300 | 5 | 2 | 13 | 30% |
| Maia 1100 | 18 | 2 | 0 | 95% |
| Maia 1500 | 18 | 2 | 0 | 95% |
| Maia 1900 | 19 | 1 | 0 | 97.5% |

### The method

- **The bot played as it does on the page.** It looked at 145,000 positions a move, the usual number for the page's normal half second in Chrome on the laptop that trained it (an i7-10750H) while that laptop was busy. Counting positions instead of time meant other programs couldn't weaken it. When the laptop is quieter it gets through more (up to 380,000 in my checks), so it may play stronger. On a slow phone it gets through fewer and is probably weaker.
- **Ten openings of two moves each**, each played with both colours against every opponent.
- **Stockfish 19** got 60,000 positions a move on one thread. **Maia** ran in lc0 0.32.1 with 1 position a move, which is how it's meant to be used.
- **The estimate** is the rating that best explains all 120 Stockfish results together. The range comes from redrawing the openings 2,000 times.
- **Every game was replayed** with a separate chess library (chess.js), which agreed with all 300 results. The games are in `results/elo-games.jsonl` and `results/elo-games-long.jsonl`.

### Does thinking time matter?

Stockfish's level numbers were set with much longer games (two minutes a side plus a second a move) than ours. I checked in two ways whether that spoils the estimate.

**The bot against a harder-working Stockfish.** The bot played the same 120 games again (same levels, openings and colours) with ten times the work for Stockfish: 600,000 positions a move. I wrote down how I'd report it before playing.

| Stockfish set to | Score at 60,000 | Score at 600,000 | Won, drawn, lost at 600,000 |
|---|---|---|---|
| 1320 | 92.5% | 100% | 20, 0, 0 |
| 1500 | 90% | 87.5% | 17, 1, 2 |
| 1700 | 80% | 77.5% | 15, 1, 4 |
| 1900 | 60% | 67.5% | 13, 1, 6 |
| 2100 | 52.5% | 32.5% | 5, 3, 12 |
| 2300 | 30% | 37.5% | 7, 1, 12 |
| **Estimate** | **2027** | **2022** | |
| **95% range** | **1934 to 2120** | **1913 to 2126** | |

The estimate barely moved. That's reassuring, but not proof: with 120 games each, the true gap could still be as much as about 140 points either way. Even at ten times the work, Stockfish had less time than its levels were set for.

**Stockfish against itself.** At the same level, the side with ten times the work scored 34 of 50 at 1700 and 33 of 50 at 2300. Together that's 67%, worth about 120 Elo (95% range roughly 55 to 200). So extra time does make a weakened Stockfish better at beating itself, but no drop like that showed up in the bot's rating. Games against yourself tend to exaggerate differences.

I first expected no effect at all, because these levels choose their move after looking only 1 to 6 moves deep, and in 2,497 positions from the first games Stockfish always got to at least 8. The games against itself showed that was wrong. I haven't found out why.

### What the range leaves out

- It covers luck in the games. It doesn't cover any thinking-time effect, or whether the scale itself fits. In the first 120 games, the weakest Stockfish level on its own points to about 1756 and the strongest to about 2153. The bot loses more often to weak levels than one rating predicts and does better against strong ones, so the exact number depends on which levels are used.
- Stockfish's scale is tied to a list of computer ratings, not human ones. A weakened Stockfish also makes odd mistakes that people don't.
- The Maia games aren't in the number. They were too one-sided to give a useful rating.
- Only the last stage was measured this way, and only at half a second a move.

## Results on the page's own scale

These numbers are separate from the Elo above. They only compare the players on the page with each other.

Trained on 22 December 2026 for 1.8 hours: 56 rounds, 64,156 games against itself, 4.7 million positions. The PC was busy with other work for much of that.

Strength comes from about 9,200 games. Every player looked two moves ahead, from varied openings, each played once with each colour. 0 is a bot that only counts pieces.

| Player | Strength | 95% range |
|---|---|---|
| Random moves | -2018 | -2159 to -1915 |
| Stage 1 (untrained) | -1667 | -1795 to -1564 |
| Stage 6 (2.1 million positions) | -431 | -476 to -384 |
| Only counts pieces | 0 | the zero point |
| Stage 9 (2.7 million) | +178 | +155 to +205 |
| Hand-written rules of thumb | +299 | +277 to +325 |
| Stage 15 (4.7 million) | +343 | +314 to +378 |

- **It beats its younger selves.** Each stage on the chart up to stage 12 rates above the one before it.
- **It taught itself piece values.** Calling a pawn 1, it settled on knight 3.0, bishop 3.8, rook 5.9 and queen 10.7. Books say 3, 3, 5 and 9.
- **Against my hand-written rules** the last stage won 77, drew 26 and lost 57 of 160. That's ahead, but not by much.
- **It wasn't just memorising.** Its error was 0.391 on games it studied and 0.394 on games it never saw. Always guessing the average scores 0.692.
- **Progress slowed.** The last 1.7 million positions added about 100 points, and the last four stages are too close to rank with confidence. The likely causes are the small network, looking only two moves ahead in practice, and smaller nudges late in training. I haven't tested which matters most.
- **The untrained stage beats random moves** even though it knows nothing, because looking ahead lets it spot checkmates.

## How it works

1. **The rules** (`src/board.js`). Every legal move, plus draws. Checked against published move counts for six positions, over 40 million positions in all.
2. **The network** (`src/net.js`). 768 on/off inputs (6 kinds of piece x yours or theirs x 64 squares) feed 128 hidden numbers, worked out once from each player's side. Those 256 feed one output between 0 (losing) and 1 (winning). That's 98,689 weights in total.
3. **Looking ahead** (`src/search.js`). Ordinary alpha-beta search: try a move, try the replies, and ask the network about the positions at the end. This part is hand-written, not learned.
4. **Learning** (`src/learn.js`, `train/`). Over and over:
   - It plays about 900 games against itself, two at a time.
   - Each calm position gets a target: mostly how the game ended, blended with what it thought a few moves later.
   - It compares its guess with the target and nudges every weight involved, a tiny bit, towards the target.
   - The new version replaces the old one and the next round starts.

The training code uses no machine-learning library. The slopes it learns from are checked against slopes measured by wiggling each weight (`npm test`; the worst difference is about 0.00000005).

### Words you'll meet elsewhere

| Here | The usual name |
|---|---|
| Nudging weights to shrink the error | Gradient descent |
| Working out who to blame for the error | Backpropagation |
| The error number | Loss (cross-entropy) |
| Hidden games | Held-out or validation set |
| Memorising instead of learning | Overfitting |
| Blending in what it thought later | Temporal-difference learning |
| Rounds | Generations |

## What went wrong first

For its first 13 rounds it remembered the last 12 rounds of games, which sounds sensible. By round 11 it still lost all 40 test games to a bot that only counts pieces.

I first guessed it was memorising. That was mostly wrong. The useful test was fitting a five-number piece count to the same games: it predicted the results slightly better than the whole network did. So the games held the lesson and the network was missing it. The cause was stale memories: most of what it studied came from before it knew what a queen was for.

From round 14 it remembers only recent games, plays smaller rounds, and shares each lesson about a piece across all 64 squares. Five rounds later it scored 44% against the same bot. You can see the bend in the charts.

## Train it for longer

You need [Node.js](https://nodejs.org) (built with version 24). Nothing else to install.

```powershell
.\train\overnight.ps1 -Until 07:00
```

If Windows refuses to run scripts, use this instead:

```powershell
powershell -ExecutionPolicy Bypass -File train\overnight.ps1 -Until 07:00
```

It carries on from where it stopped, then plays rating matches and rebuilds the page. The matches start after the time you give and can take an hour or more. It uses two threads at below-normal priority, so the PC stays usable. Keep the PC awake.

- **To stop early:** press Ctrl+C, or make an empty file called `STOP` in this folder. It finishes the round it's on. Delete `STOP` before starting again.
- **If the PC restarts:** run it again. You lose at most the round it was on.
- **To start from nothing:** move the `data` folder away first.
- `data/` holds the unfinished brain and recent games. It isn't in git, so don't delete it if you want to carry on.

The separate steps, if you want them:

| Command | What it does |
|---|---|
| `node train/train.js --hours 3` | Train |
| `node train/rate.js --count 16 --pairs 50` | Play the rating matches |
| `node train/publish.js` | Copy the rated stages to where the page looks |
| `node web/build.js` | Rebuild `Chess Bot Lab.html` |
| `npm test` | Check the rules, the network and the learning |
| `node train/elo.js report` | Work out the Elo estimate from the saved games (the top of the file says how to play more) |
| `node test/page.mjs` | Drive the page in a real browser (needs Chrome and a folder with `playwright-core`) |

More hours will help less and less. A bigger hidden layer (`HIDDEN` in `src/net.js`) is the next thing to try, and means starting again.

## Honest limits

- The strength numbers on the chart only compare players on this page. The Elo is an estimate from engine games. Neither is a Chess.com or FIDE rating, and nobody has measured the bot against people.
- The method of looking ahead, the network's size and the training recipe were chosen by hand. The opinions about chess were learned.
- Positions are also studied as mirror images (left and right swapped). That's a small hint a person chose to give it.
- It has no opening book and no endgame tables, so it can struggle to finish a won endgame.
- In the first few moves the page picks at random between moves the bot likes about equally, so games differ.

## What was tested

- **The rules, the network and the learning** by `npm test`, which also runs before every publish.
- **The page** in desktop Chrome with mouse, dragging and keyboard, and with simulated touch at 375x812, 812x375 and 1024x600.
- **Not tested:** a real phone, Safari, Firefox and screen readers.

## Credits

Built by Zach with Claude (Anthropic). The piece art comes from his own Chess Starter project. Fonts: Inter and Unbounded, both under the SIL Open Font License. Move counts used for checking: Chess Programming Wiki, "Perft Results".

Stockfish, lc0 and Maia were only used as opponents for the rating. They aren't included here.

All rights reserved; source is public to read.
