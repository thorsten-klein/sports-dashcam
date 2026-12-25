<p align="center">
  <img src="assets/logo.svg" width="200" alt="SportsCam logo: a camera, a ball and a court">
</p>

<h1 align="center">SportsCam</h1>

<p align="center">
  Record your games, save the best scenes, and analyze them. All in the browser.
</p>

<p align="center">
  <a href="https://thorsten-klein.github.io/sports-dashcam/"><b>Open the app</b></a>
</p>

---

SportsCam turns a laptop or tablet into a video room for your team.
Connect one or more cameras, record the whole game, and save the scenes
you want to see again. Then watch, draw on the video, and analyze the
game in the Studio: phases, events, players and scenes.

There is no server and no account. Videos stay on your device.

## What it does

### Cameras and recording

- **Many cameras at once**: IP cameras (MJPEG and video streams), the camera of
  this device, or a **phone camera by QR code** (no app needed).
- **Record full games** from all cameras with one button. No frame is lost.
- **Always ready**: a short buffer keeps the last seconds, so a scene can start
  before you pressed it.
- **Watch back while recording**: pause and rewind the live picture, like on YouTube.
- **Looks after the cameras**: a lost connection comes back by itself.
- **Save to a folder**: full videos as files that other apps can open (Chrome and Edge).

### Scenes and events

- **Scene buttons A–J** save a clip of each moment: some seconds before and after.
- Save scenes by **keyboard**, **gamepads** (each pad has its own name) or
  **phone remotes** (big buttons on a phone, linked by QR code). The phone has
  two tabs: **Scenes** (the scene buttons) and **Events** (the phases and events of the
  Studio, with team and players). The pen changes the layout.
- **Names for the letters**: "A" can be "Goal". Set them in the settings.
- **Add details** after a scene, or by a **long press** on its button:
  the event type, team and players. The Studio uses them later.
- **Live events**: the red button in the live fullscreen opens the events of the
  Studio. A goal or a phase is then already in the video when you open it there.
  The button below it opens **Jump to**: a list of all events and scenes so far.
- Each scene shows **who made it**, and you can filter by it.

### Watching

- A player for scenes and full videos, with **scene markers** on the bar.
  Tap a marker to jump there. Long press it to move it or change its event.
- A **Last played** badge in each list shows the video you watched last.
- **Smooth scrubbing**: drag through the video and see the picture at once.
- **Taps on the picture**: tap plays or pauses. More taps at a side jump 1, 5 or 15 s.
  A swipe moves through the video.
- **Space** plays and pauses everywhere.

### QuickDraw

- **Draw on the video**: arrows, lines, circles, boxes, polygons, text.
  At a drawing the video stops for a while, then plays on.
- **The field**: place its 4 corners once. Then circles and boxes lie flat on the
  field, in the right perspective.
- **Player detection**: finds the players and the ball, and follows them.
- **Export** the video with its drawings, or share it with another app.

### Studio: analyze the game

- **Phases and events** on bars below the video (offense, defense, goal, foul, ...).
  Set them by button or key while the video plays. Your own bars and event types.
- **Teams and players**: line-ups and substitutions. Who was on the court, who was involved.
- **Filters and lists**: find all scenes of a phase, an event or a player.
- **Voice overlays**: speak comments onto the video.
- **Play scenes** one after the other, and **export** them: as one video, one per
  player, or a ZIP with a page to watch them.
- **Collections**: scenes from many games in one list.
- **Floating windows**: each tab of the sidebar can float over the video.
  Move it, size it and make its buttons bigger.
- **Join the parts** of a match into one video.

### Your data

- Everything is stored in the browser (IndexedDB). It works offline.
- **Export a project** as one ZIP (settings, cameras, scenes, videos) and open it
  on another device.

## Quick start

Open the [app on GitHub Pages](https://thorsten-klein.github.io/sports-dashcam/). That is all.

Or serve it yourself:

```bash
./serve.sh          # http://localhost:8007
./serve_https.sh    # https on your network (port 8017), needed for phone cameras
```

Then:

1. Click **+ Add Camera** and pick a camera.
2. Press **Rec**.
3. Press a **scene button** when something happens.
4. Watch the clips in **Scenes**, the games in **Full Videos**.
5. Open a video in **QuickDraw** to draw, or in the **Studio** to analyze it.

## Help for users

The **?** button in the top bar opens the help: questions and answers with pictures.
A script makes it. It plays each guide in the real app and takes the pictures.

```bash
npm run help                  # all guides, English and German
node help/build.js add-camera # only one
```

- The guides are in `help/guides/`. The result is in `help/dist/` (not in git).
- The names of buttons in the texts come from the app.
- The build fails when a button of a guide is gone, or when a new tab or dialog has no guide.
- CI builds the help for each PR. On `develop` it publishes the app with the help.
  For this, set once: **Settings → Pages → Source → GitHub Actions**.

## Cameras

### Edit on two devices (e.g. tablet and PC)

1. Link them once: **Settings → Linked devices**. One device shows a QR code, the other one scans it and asks for its name. Both ways work.
2. Copy a video: **Full Videos → Import ... → From linked device**. All its data comes along.
3. Edit on both, also at the same time. A change shows on the other device after about a second.

- Synced: name, notes, Studio, drawings, voice overlays and live scenes of that video.
- Without a connection you can go on. The changes are merged when both meet again.
- Both changed the same thing? Then the video shows a conflict, and you choose what to keep.
- The app must be open on both devices. The video goes directly from one to the other.
- Turn it on or off for each video and each device: **Video Settings → Sync with**. A video can be synced with several devices at the same time.

### Two videos of the same game

Tag the game only once. Open the **Video Settings** of the second video and choose
**Import metadata from other video**:

1. Pick the video, and how to import:
   - **Copy once**: then each video has its own data.
   - **Keep in sync**: events, phases, substitutions, collections, teams and players stay the same in both.
     The rest is copied once.
2. Pick what to import: all, a kind, or single items.
3. Set the **offset**. A list shows all items with their time in the other video and in this one.
   Easiest way: go to the right moment in the video, then press the target button of that item in the list.

- An import adds. Your own events stay. Field and notes are replaced, if you pick them.
- In sync, the first video also gets the events of the second one.
- One long video and its parts: open the long video and import each part with **Keep in sync**.
  Each part has its own offset, e.g. 0, 15:00 and 30:00. A part can still be empty.
- The Video Settings list all synced videos. **Stop sync** asks if you want to keep or drop the metadata.
- Later: **Edit offset** in the Video Settings opens the same preview.
- Copied items outside of the video are kept. They come back when the offset fits.
- **Reset metadata** deletes data of a video. You pick which.

### Phone camera by QR code (no app needed)

1. Click **+ Add Camera**. **Phone** is selected and a QR code is shown.
2. Scan the QR code with your phone.
3. Tap **Start** on the phone and allow camera and microphone.
4. The QR code turns into a live preview. Click **Add Camera**.

**The same phone on more tablets:** tap **Use on additional device** on the phone. On the other tablet, choose
**Add Camera → Phone → Scan phone** and scan the code of the phone. Each code works once.
The first tablet sets the size of the picture. Each tablet turns the picture for itself.

On the phone, **Switch camera** goes through all cameras (front, back, wide angle, ...).
**Stop** ends streaming. Rotate or mirror the camera later in its **Camera Settings**.

The video goes directly from the phone to the PC. A free PeerJS server only does
the first handshake. After that the video stays in your network.

No internet? Pair by QR code:

1. Open the app once with internet on both devices. Then it also opens without internet.
2. Scan the PC's QR code with the phone, as usual.
3. The phone shows its own QR code. It does this by itself when it cannot reach the
   PeerJS server, or tap **Show**.
4. On the PC, tap **Scan** below its QR code. Hold the phone's code in front of the PC's camera.

Both ways start at once. The first one that works wins.

Good to know:

- Phones allow the camera only on HTTPS. Use GitHub Pages, or `./serve_https.sh`
  (accept the browser warning once). A `localhost` address does not work for the phone.
- Phone and PC must be in the same network (the same Wi-Fi).
- Keep the page open on the phone. It keeps its screen on while it streams.
- If the link drops, the phone connects again by itself.
- The phone's sound is muted on the PC. Click the speaker icon to hear it. Recordings always have sound.
- **Camera Settings** set the resolution and frame rate the phone sends.
- Some phones do not give browsers every lens. Then the wide angle camera is missing.

### IP cameras

Any MJPEG or video stream works, for example an Android phone with the
[IP Webcam](https://play.google.com/store/apps/details?id=com.pas.webcam) app:

1. Start the app and tap **Start server**.
2. Note the address, e.g. `http://192.168.1.100:8080`.
3. In SportsCam: **+ Add Camera**, then enter this address.

## Settings

Open them with the gear icon:

- **General**: language and look.
- **My Teams**: your teams and players.
- **Recording and Scenes**: the scene buttons and their labels, the seconds before and after a scene.
- **Remote control**: gamepads and phone remotes, each with a name and a camera.
- **Presets**: sets of bars and event types for the Studio. Soccer / Futsal and
  Basketball are there; add your own.
- **QuickDraw** and **Studio**: how these pages work.
- **Backup and data**: save or load the whole project, or only the settings.
- **Hotkeys**: the keys for Recording, QuickDraw and the Studio.
  **Shift+A … J** save a scene, everywhere. In the Studio **A S D Q E** are the phases, **W** ends one.
  **Ctrl+E** there: pick an event with the arrow keys. **Ctrl+D**: a phase.

Changes are saved in time. Undo and redo are at the top of the settings. **Ctrl+S** in the Studio also saves to a file (Chrome, Edge).
Then the file is updated every 15 s.

**General → Show developer settings** opens one more tab. Its **Debug** switch shows
frames, stalls, CPU, GPU and RAM in the live fullscreen. Also on with `?debug=1`
in the address.

## How recording works

- One recorder runs the whole time for each camera. Each second it adds the next
  part of one long video file. So no frame is lost.
- If the GPU can encode a video type, that type is used. Else VP8 on the CPU.
- Phone cameras are stored as the phone sent them: no second encoding.
- Heavy work (cutting, joining, encoding) runs in background workers.
  At least 2 CPU cores stay free, so the page stays smooth.

## Troubleshooting

**A stream does not load**

- Try the camera's address in VLC.
- Check that the camera is in the same network.
- Look at the browser console (F12) for errors.

**High memory use**

- Use a shorter buffer in Settings.
- Remove cameras you do not use.
- Delete old recordings.

## Privacy

- **Nothing leaves your device**: no server, no account, no cloud.
- **No tracking**: no analytics, no telemetry.
- Only phone cameras and phone remotes load PeerJS and a QR code library from a CDN,
  and use the PeerJS server for the first handshake.

## Development

- Plain HTML, CSS and JavaScript. No build step: edit and reload.
- Tests with Playwright: `./test.sh` (with coverage) or `npm test`.

## License

Copyright (c) 2026 Thorsten Klein. Licensed under the [MIT License](LICENSE).

You may use, change and share the code. One rule: every copy must keep the
copyright notice with the author's name and the license text, also if you
changed the code. See [NOTICE](NOTICE).

## Contributing

Ideas, bugs and pull requests are welcome. Please open an issue on GitHub.
