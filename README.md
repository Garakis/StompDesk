English | [Português](README.pt-BR.md)

# StompDesk

Browser editor for the Line 6 HX Stomp / HX Stomp XL, built with React + TypeScript, talking to the unit over **WebUSB** on the same channel the official editor uses. Built on the protocol mapped by [HXtra](https://github.com/wisemandenny/hxtra) (GPL-3.0); that is why this project is also GPL-3.0.

Live app: [https://stomp-desk.vercel.app](https://stomp-desk.vercel.app) (there is a demo mode to try it without a unit).

## What it does

- Lists the presets in the current Setlist and switches presets (`0x14`, librarian `0x01`).
- Reads the Edit buffer (`0x16`) and shows the chain as a grid, like Cortex Control: blocks with their category icon, Path A and Path B, each with 8 positions and up to 8 blocks in total. Path B leaves and comes back at two points (Split and Join); clicking them, the panel shows where Path B leaves and comes back and the settings of each (balance; level, pan and polarity). The Split's type (Y, A/B, Crossover, Dynamic) can be changed there: the knobs go to the new type's defaults (written through the Edit buffer; checked on a unit: all four types come back from the live state with their default knobs).
- Turns blocks on and off, changes parameters and removes blocks; edits go to the Edit buffer (`0x15`) with a 350 ms debounce.
- Moves blocks by dragging (`0x2b`).
- Changes a block's model and adds blocks to empty positions, with a model browser by category (`0x28`); turns them on and off live (`0x29`).
- Footswitches FS1 to FS5: name, LED color, Latching or Momentary, and what each one turns on and off; in the block panel, a selector puts the block's Bypass on a footswitch (`0x21`, `0x38` to `0x3e`).
- Controllers: each knob has a button to put it under EXP 1 and 2, FS1 to FS5, MIDI CC or Snapshots, with minimum, maximum and CC number (`0x25`, `0x40` to `0x42`). Assignments are read from the preset's own table. Commands are sent one at a time, spaced out: sent in quick succession, they froze the unit in a test.
- Amp+cab in a single block: the selector creates the amp with the cab HX Edit suggests, and the block panel shows the cab's knobs, changes the cab and removes it. The amp settings survive a cab change (the unit resets them, the app puts them back).
- Backup of the whole Setlist to a file: each preset as stored on the unit (librarian `0x04`) and the IR list (`0x0d`). Read-only, it changes nothing on the unit.
- IRs: lists, uploads a `.wav` (converts to 48 kHz and trims to 2048 samples when needed), renames and deletes (librarian `0x09`, `0x0a`, `0x0f`). An upload only finishes when the unit's list shows the new IR.
- Restores a backup (librarian `0x08`): you choose which presets come back, the app can first keep a backup of the current state, and each slot is read back and checked byte by byte.
- Favorite blocks: in a block's panel, "Save to favorites" stores the model (and the cab, in an amp+cab), the knobs as they are and whether it is on. They stay in this browser; you can export and import them as a file. When you click an empty position, the "★ Favorites" group in the selector inserts the block: the unit creates it with the default values (`0x28`) and the app sends back every knob that differs (`0x1e`). Controller assignments are not included.
- Copy and paste blocks, as in HX Edit: right-click a block, "Copy block" (or ⌘C with it selected). The copy stays while you switch presets; paste it over another block (right-click or ⌘V) or into an empty slot (right-click it). It carries the model, the cab of an amp+cab, the knobs and whether it is on, the same way favorites do. Controller assignments are not included, and the looper is not copied.
- Global EQ (first page of the global settings): the drawn response curve, on/off, the three bands with frequency, Q and gain, low cut and high cut, and reset to factory default (`0x4c` reads everything at once, `0x19` writes, `0x4d` resets).
- Global Settings (`0x18`/`0x19`): reads the unit's global settings page by page (Ins/Outs, MIDI/Tempo, Footswitches, EXP Pedals, Preferences, Displays, Variax), with the names from the unit's screen, and writes each change right away, in the type the unit expects. Where the app doesn't know what a number means, it shows the number.
- Presets in memory, from the list: rename (librarian `0x06`), copy and paste, swap two of them and delete (`0x10`). Each write is read back and checked byte by byte; before overwriting or deleting a preset that has content, the app keeps a backup of it under "Recent backups" (the 20 most recent stay in the browser, each one can be restored or downloaded; only if the browser cannot store it is a file downloaded instead). Deleting doesn't shift the other presets; the deleted one becomes "New Preset", with no document at all on the unit.
- Snapshots side by side: name, LED, tempo, which blocks are on in each one and the value of the knobs under the Snapshots controller, highlighting what changes. Renames (`0x59`), changes the LED (`0x62`) and copies and pastes the current Snapshot (`0x5a`, `0x5b`; pasting carries the name along).
- Exports presets as `.hlx`, the HX Edit file: the loaded one (with unsaved edits, if any) or any one from the list, as stored. Includes blocks and knobs, amp+cab, Paths A and B, Snapshots (blocks on and values), footswitches, controllers, tempo and the IR table. Checked against 39 presets that exist in both formats (the HX Edit `.hlx` files and the same presets read from the unit): they come out the same, except for fields that change with the HX Edit version.
- Imports `.hlx` (⤒ on a preset in the list): the file becomes the unit's document and is written to that slot like a paste, with a backup first and a byte by byte check. On the same 39 presets, the assembled document comes out the same as what HX Edit wrote to the unit (23 byte by byte; the others only differ in the internal numbering of the controllers or were edited afterwards). A single cab of the new engine (3.50 on) is imported too: checked on a unit against three presets that also exist in an HX Edit `.hls` (all 20 slots the same). So are the FX Loop, the looper, dual cabs, legacy cabs alone and amps with a legacy cab: each layout was read off blocks built on the unit, the FX Loop also against four presets already on it, and a preset with each kind was written to the edit buffer and read back the same. Anything that doesn't have a verified rule yet (a dual cab of two legacy cabs, an amp with a dual cab, the 3 Note Generator, dual-DSP presets) is refused with the reason, with no guessing.
- Path A's input and output: clicking IN or OUT in the chain opens the input gate (on/off, threshold, decay) or the output's pan and level. A block's right-click menu sets whether its bypass follows the snapshots (HX Edit's Snapshot Bypass). Undo and redo (⌘Z, ⇧⌘Z, or the arrows by the preset name) go back through the edits to the loaded preset, up to 50 steps; any reload starts over. All three go through the Edit buffer; checked on an HX Stomp in preset 16 (2026-12-02): the input gate, threshold and output level came back as written, the snapshot flag too, and an undo of a removed block brought it back with the same model and knobs.
- Setlists as `.hls`, HX Edit's setlist file (⋯ menu): exports every slot (empty ones as HX Edit's "New Preset") and imports one through the restore dialog, where you pick which presets go in; each is built by the `.hlx` rules and checked byte by byte, and presets the rules refuse are listed and left out. Checked against an HX Edit 3.71 setlist of this unit: 122 of 126 presets import (now all 126, with the single cab and the looper), and 114 come back identical when exported again; the other 8 only differ in HX Edit fields (`@favorite`, an empty `@uuid`).
- Listens to the notification service: what you change on the unit shows up here.
- **With HXtra firmware:**
  - live screen mirror, with the footswitch LEDs (`0x52`, build with `HX_SCREEN_MIRROR=1`);
  - the unit's footswitches, knobs and buttons are clickable (`0x51`, build with `HX_USB_INPUT=1`).
  - Snapshots 1 to 6 (HXtra "More snapshots") through MIDI CC 69 on the unit's own USB-MIDI port, via Web MIDI ("4 to 6" button). Tested on an HX Stomp: the unit switches and marks the preset as modified. Over USB it only reports the position within the bank (4 shows up as 1), so the app knows the bank from what it sent itself; a bank change made on the footswitch doesn't show up here.
  - **NAM A2 Lite:** block 555 shows up with HXtra's ten knobs (Input and Output in dB, Bass, Mid, Mid Freq, Q, Treble, High Cut, Polarity) and a capture selector from the IR list. The panel shows how the capture was made (the `input_level_dbu` and the loudness stored in the `.wav` header) and the correction HXtra applies at the input (the HX Stomp's 11.5 dBu minus the capture's).
  - **Captures in the IR list:** each slot is read (librarian `0x0b`) and captures get the NAM mark with the calibration. A capture `.wav` is only uploaded as is: the app refuses to convert the rate or trim it, which would ruin the weights.
  - **Uploads `.nam` directly:** the button in the IRs tab accepts the `.nam` and converts it with HXtra's own converter (`src/lib/vendor/nam2ir-core.js`). Checked: the four captures on the test unit, converted here, have the same MD5 as the slots where they are stored. Before uploading, the app shows the gear, who captured it, the calibration and the loudness, and warns if the same samples are already in a slot.
  - **`.hlx`:** the NAM block is exported as the Xenomorph Fuzz Mono, with its values, the way HXtra does it so HX Edit keeps the block. HXtra's extra knobs are exported when the block stores them; when importing a file without them, they get the default (meter off, gate off).
  - **Metronome** (model 181), the compression meter knobs on the six compressors, the gate on the FX Loop and Return blocks and the Input Sidechain on the Noise Gate, with the names in teal, as on the unit.
  - **HXtra Global Settings** (IDs 204 to 229): BPM, Breathing Line, Tuner, FS1 to FS5 Hold, FS6 to FS10 Function, Tap LED, preset colors, Path A Out and DSP usage. Read-only: the firmware refuses to write them over USB (tested).
  - **Real names** of the models (Deez One Mod becomes Boss DS-1 Mod), an option in the ⋯ menu, with HXtra's table.
  The app detects on its own whether these commands exist; on stock firmware these panels disappear. HXtra is recognized by its response to setting 204, which stock firmware refuses.
- **Level meter** from the HX Stomp's USB audio (it shows up on the computer as an 8-channel interface): guitar at the input, before the blocks (USB 5/6, measured on a unit), and main output (USB 1/2). Chrome only opens two channels of an audio input, so the clean input needs `stomp-meter` (below); without it, the app only meters the output, with peak, RMS, peak hold and clip warning, from -60 to 0 dBFS as in Helix Native. The browser asks for microphone permission and its voice processing is turned off. On the NAM block, the same signal becomes the level that reaches the capture, on its scale: input peak plus Input plus the correction, compared with the range the capture was trained on (above 0 dBFS it is outside what it learned).
- Real names of the models and parameters, with range and unit, read from the HX Edit installed on your machine (see below).
- Save to the unit's memory (0x47), switch Snapshots (0x58) and move a knob live (0x1e): mapped from HX Edit and tested on an HX Stomp.
- Interface in English and Portuguese, following the browser's language, with a switch in the ⋯ menu.
- Demo mode, which simulates a unit so you can test without hardware.

The full map of the commands, taken from the HX Edit 3.82 binary, is in [docs/hx-edit-protocol.md](docs/hx-edit-protocol.md).

## What it doesn't do (yet)

- Integer knobs and on/off haven't been tested on 0x1e yet; for now they go through the whole Edit buffer.

## Input meter (stomp-meter)

A small macOS program, in `helper/stomp-meter`, opens the HX Stomp's 8 channels through Core Audio and sends the peak and RMS of each one, about 10 times per second, to the app over a WebSocket on `127.0.0.1:7425`. Only those numbers leave it: nothing is recorded. It only accepts pages from the computer itself (localhost) and the published app (`https://stomp-desk.vercel.app`); any other origin only with `--allow-origin`.

```bash
npm run meter
```

It compiles with the `swiftc` from the Command Line Tools and runs. The first time, macOS asks for microphone access for Terminal. While it runs, the app's Meter button uses the 8 channels; if it closes, the app goes back to what Chrome opens. It waits for the unit to show up and reopens on its own if the unit is turned off and on again.

- `helper/stomp-meter/stomp-meter --list` lists the audio inputs.
- `--device "name"` picks another input (to test without the unit, for example the Mac's microphone).
- `--demo` doesn't open audio: it makes up 8 channels, with a pick attack every 2 s on channels 5/6 and the output on 1/2.

## Model catalog

The names and definitions are Line 6 data and **are not in this repository**. The app reads them from the installed HX Edit:

- Running locally: `node scripts/import-catalog.mjs` generates `public/catalog.local.json` (in `.gitignore`), and the app loads it on its own.
- Or, on the editor screen, "Load from HX Edit…" and pick the `HX Edit.app/Contents/Resources` folder.

## Background tab

The heartbeat that keeps the connection alive (the unit drops the stream after about 4 s without it) comes from a worker, because Chrome throttles the timers of a hidden tab. Test on 2026-12-01, HX Stomp connected, tab hidden for 400 s: the largest heartbeat interval was 260 ms and the connection stayed up. In the same test, a regular page timer was slowed to once per second (Chrome's minimum for hidden tabs), but didn't reach the once-per-minute limit Chrome applies after 5 minutes. In other words: the test proves the connection holds, not that the worker was essential in this case.

## Running

```bash
npm install
npm run dev     # http://localhost:5199
npm test
```

Use Chrome or Edge on desktop (WebUSB). Close HX Edit before connecting: only one program at a time can hold the USB interface. WebUSB only works on `localhost` or HTTPS.

## Publishing (Vercel)

The app is static: Vercel builds from the repository with `vercel.json` (Vite, `npm ci`, `npm run build`, output in `dist`). WebUSB requires HTTPS, which Vercel already provides.

`public/catalog.local.json` is Line 6 data and **must not go to the site**. It is in `.gitignore` and `.vercelignore`, and the build deletes it from `dist` even when it exists in the folder (the `drop-local-catalog` plugin in `vite.config.ts`). On the published site, each person loads the catalog from their own HX Edit through "Load from HX Edit…".

The site uses Vercel Web Analytics (`@vercel/analytics`) and Speed Insights (`@vercel/speed-insights`): page views and load timings only, with no cookies and nothing from the unit. They only count once each is turned on in the project on Vercel.

If the published address changes, update `publishedOrigins` in `helper/stomp-meter/main.swift`.

## Structure

| File | Role |
|---|---|
| `src/lib/usb.ts` | WebUSB transport: headers, streams with seq/window/heartbeat, routing between streams |
| `src/lib/device.ts` | editor/librarian/notify services, MessagePack requests, HXtra feature detection |
| `src/lib/msgpack.ts` | codec that preserves integer keys, str vs bin and float32 |
| `src/lib/preset.ts` | `l6-helix` blob: offset table, sections copied byte by byte when unchanged |
| `src/lib/mirror.ts` | decoding of the RLE frames (RGB565, column by column, bottom to top) |
| `src/lib/input.ts` | 8-byte UI events for footswitches, knobs and buttons |
| `src/lib/demo.ts` | simulated unit |

## Tests

```bash
npm test
```

Runs without a unit: a fake HX Stomp at the USB level ([src/lib/__tests__/fakeUnit.ts](src/lib/__tests__/fakeUnit.ts)) speaks the same transport as the real one and answers each command the way the unit answered in the tests, refusing what it refuses. The tests cover the whole service (connection, presets, blocks and knobs, library and IRs, footswitches, controllers, global settings, presets in memory, Snapshots) and the on-unit test suite below.

On the unit, the **Hardware tests** item runs a suite on the connected device ([src/lib/hwtest.ts](src/lib/hwtest.ts)). The reads change nothing. The write tests are optional and only use the test areas: preset 16 (in the Edit buffer, discarded at the end), preset 126 (written with its own bytes and checked byte by byte) and the first empty IR slot from 101 on. They only run if those areas are empty and nothing is unsaved; at the end, the unit goes back to the preset it was on. On the HX Stomp with HXtra (2026-12-02): 20 of 20, with the presets-in-memory and Snapshots tests.

## License

GPL-3.0 (see [LICENSE](LICENSE)), the same as HXtra, where part of the protocol comes from. It uses no Line 6 code; the model catalog is read from the HX Edit installed on your machine and is not in the repository.
