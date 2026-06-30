# Water Ball — ESP32 button boards (Rust firmware)

Two ESP32 (Xtensa WROOM) boards, one push button each, talk to the web app over
Bluetooth Low Energy. A short press scores a point for that side; a long press
takes one back. The app applies the game rules (matches, overtime, legs, final
leg) live while the game is being played.

The app writes the score and a game status back to each board. When a match (or
the game) is over, the board's **onboard LED blinks** so the players in the pool
can see the leg is done; pressing either button then starts the next match. The
score bytes are also ready for the DFR0936 display — wiring it is a later step;
the firmware already receives and logs everything it will show.

## Hardware

- ESP32-WROOM dev board (the "ESP32-32D" Xtensa boards).
- One momentary push button per board wired between **GPIO4 and GND**
  (the internal pull-up is enabled in firmware — no external resistor needed).
- USB cable for flashing.

## BLE protocol (must match `app/src/ble.js`)

| | UUID | Properties | Payload |
|---|---|---|---|
| Service | `5f1d0001-7c9e-4b1a-9b3a-1c2d3e4f5a60` | — | — |
| EVENT | `5f1d0002-…` | Notify (board → app) | 1 byte: `1` short press (point), `2` long press (deduct) |
| SCORE | `5f1d0003-…` | Read + Write | `[thisSideScore, opponentScore, status]` |

Status byte: `0` playing · `1` overtime · `2` match over (LED blinks; a button
press starts the next match) · `3` game over (LED blinks) · `4` final leg
(2-2 decider). During a match-over pause the app ignores scoring presses for the
first ~2.5 s so the winning point's press can't accidentally start the next leg.

**Score memory.** The board saves its own side's score to NVS (flash). While the
phone is connected it just relays presses and the phone writes the authoritative
score back; while the phone is **disconnected** the board keeps counting presses
locally so play continues. On reconnect the app **reads** byte 0 and treats the
board as the source of truth, so a phone that died or wandered off doesn't lose
the score.

Each board advertises as **`WaterBall-A`** / **`WaterBall-B`**. The app filters on
the `WaterBall` name prefix; whichever board you pick in the browser chooser is
mapped to Team A or Team B at connect time.

## One-time toolchain setup

ESP32 is Xtensa, so it needs Espressif's Rust fork (not stable rustup targets):

```bash
cargo install espup espflash ldproxy
espup install            # installs the `esp` toolchain + Xtensa LLVM
```

ESP-IDF's installer also builds a small Python environment during the first
`cargo build`. Ubuntu's system Python can't seed it (no `ensurepip`/`python3-venv`),
so we use a conda Python instead — no `sudo` needed:

```bash
conda create -n esp python=3.12 -y
```

## Build & flash

From `firmware/waterball-button/`, with the conda env active and the Xtensa
tools on PATH (both needed in every new shell):

```bash
conda activate esp
. $HOME/export-esp.sh

# Board A:
cargo run --release

# Board B — change BOARD_NAME to "WaterBall-B" in src/main.rs first, then:
cargo run --release
```

The first build clones and compiles ESP-IDF into `.embuild/` — expect 10+
minutes and a few GB; later builds are fast. If the Python env ever breaks,
delete `.embuild/espressif/python_env` and rebuild.

`cargo run` builds, flashes the connected board (via `espflash`) and opens the
serial monitor. Press the button and you'll see `short press -> point` /
`long press -> deduct` in the log.

## Range & reconnection

- The board runs its radio at **+9 dBm**, the ESP32's maximum (default is +3),
  for better range and a steadier link across a wet, noisy pool deck.
- On a dropped link the board automatically resumes advertising, and the app
  silently reconnects to it (no chooser) — so brief drops self-heal. The Play
  screen shows 🔄 *reconnecting…* while it's re-establishing.

## Tuning

In `src/main.rs`:

- `BOARD_NAME` — `"WaterBall-A"` vs `"WaterBall-B"`.
- `BUTTON_PIN` / the `gpio4` in `PinDriver::input(...)` — change if you wire the
  button to a different pin (keep them in sync).
- `LONG_PRESS_MS` — short/long press threshold (default 600 ms).
- `PowerLevel::P9` in the `set_power` loop — lower it (e.g. `P3`) to save power
  if range isn't a problem.

## Using it in the app

Open the app in **Chrome on Android** (or desktop Chrome/Edge) — iOS and Firefox
don't support Web Bluetooth. Go to **＋ New game**, pick the rosters, **Start
game**, then **Connect board** on each side and pick the matching `WaterBall-A` /
`-B` from the chooser. The in-progress game is saved on the phone, so a reload
or accidental navigation resumes where you were (boards just need reconnecting).
