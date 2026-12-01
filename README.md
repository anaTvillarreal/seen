# Seen · test booth web app

Five pages that run the same Seen scenario at the same moment:

| Page | Device | What it shows |
|---|---|---|
| `control.html` | Facilitator laptop | Wizard console: pick a scenario, start/pause, force a Seen level, conditions, live previews of every screen |
| `windscreen.html` | Big monitor | The street ahead (3D) |
| `dashboard.html` | Monitor or iPad under the windscreen | The Seen instrument cluster, full screen. Plays the Seen sounds |
| `mirror.html?side=L` / `?side=R` | iPads in the mirror housings | Live side mirror with the Seen cue |
| `index.html` | Any | Links to all of the above for a room |

All pages use the same **room** name (`?room=booth` by default). Every screen in a room follows the console.

## How the sync works
The console writes a small session (scenario, start time, pause, forced levels, conditions) to Firebase.
Each screen runs the same simulation from that start time, so they stay in step without streaming video.
Forced levels are stored with the moment they were pressed, so a screen that joins late still shows the same thing.

Without Firebase (`js/config.js` left as `null`) the pages sync only between tabs/windows **on one computer** — handy for rehearsing.

## 1 · Firebase (once, ~10 minutes)
1. Go to https://console.firebase.google.com → **Add project** (Google Analytics not needed).
2. **Build → Realtime Database → Create database**. Pick a location in Europe. Start in **test mode**.
3. **Project settings (gear) → General → Your apps → Web (</>)**. Register an app (no hosting). Copy the `firebaseConfig` object.
4. Paste it into `js/config.js` as `window.SEEN_FIREBASE = { … }`. Make sure it contains `databaseURL`.
5. Test-mode rules expire after 30 days. For the exhibition, use these rules (Realtime Database → Rules) so only the `rooms` data is writable:
   ```json
   { "rules": { "rooms": { "$room": { ".read": true, ".write": true } } } }
   ```
   Anyone with the link could change a room, so use a room name that isn't easy to guess (e.g. `seen-g07-x4`).

## 2 · Publish on GitHub Pages
1. Create a public repository and upload the whole folder (keep the structure).
2. **Settings → Pages → Build and deployment → Deploy from a branch → main / (root)**.
3. After a minute the site is at `https://<user>.github.io/<repo>/`. Open `control.html` there.

## 3 · On the day
1. Laptop: open `control.html?room=<room>`. Check the connection chip says **Synced online**.
2. Each device: open its link (the console's **Screen links** card has copy buttons), tap **Tap to start** (goes full screen, keeps the screen awake, and on the dashboard allows sound).
3. The chips at the top of the console turn green as screens join.
4. Pick a scenario → **Start**. Keys: `Space` start/pause, `R` restart, `0`–`4` force a level, `A` automatic.
5. Double-tap a screen to see its status badge again.

Tips: plug the iPads in, turn off auto-lock, and use Guided Access so the browser bar can't be swiped open.

## Participant driving (USB wheel + pedals)

1. Plug the wheel and pedals into the **windscreen computer** (the one driving the big monitor). Use Chrome or Edge.
2. Open the windscreen link, press a pedal once so the browser sees the wheel, then click **Set up wheel + pedals** (or press Shift+W). Steps: turn the wheel left first, then right; feet off the pedals → Next; hold the accelerator down → Next while holding; hold the brake down → Next while holding; then the two indicator buttons. The setup is saved in that browser. If a pedal still reads backwards: **Flip brake / Flip accelerator** in the wizard's Driving panel, or on the windscreen's **Check pedals** screen (Shift+C). A brake that reads fully pressed while the driver accelerates is flipped automatically.
3. In the wizard console, choose **Driving → Participant drives (wheel)**. The drive starts when the participant presses the accelerator.

How it works:
- The participant drives a 7 × 7 city grid (about 660 m square) of two-way streets: parking · bike lane · oncoming lane | their lane · bike lane · parking (parked cars all black), with a junction every 110 m. Oncoming cars pass in the other lane. A wall of buildings closes the city, so every street ends in a dead end; the car stops there on its own ("Dead end" on the windscreen) and you press Restart.
- The car keeps its lane. Turning the wheel in the last ~20 m before a junction makes a left or right turn (both work everywhere); the pedals still control speed. Indicators: the wheel buttons chosen in setup (keyboard: Q / E).
- **Navigation · next turn** sets the arrow on the cluster; it counts down to the next junction.
- Cyclists: "Aware" is a subtle cue (dimmer, smaller) and only shows while a cyclist is close. Seen escalates to Caution when the driver indicates or turns toward a cross street whose path would cross the cyclist, and to Urgent once a committed turn is about to meet them.
- The windscreen computer runs the simulation and broadcasts the car about 15 times a second; keep its tab open and in front.
- The indicators switch on automatically when the participant turns the wheel, and off after the turn (or 1.5 s after the wheel is centred).
- **Turn hold:** if a turn would cut across a cyclist or pedestrian Seen is tracking, the car keeps its lane instead of turning; the cluster shows lane lines beside the car.
- **Automatic slowing:** emergency braking shows orange arcs ahead of the car on the cluster.
- At night (and in rain) the car's headlights are on and the street lamps nearest the car light the road.
- The wheel's force feedback and the pedal "push back" can't be driven from a browser; Seen's pedal cue is simulated by weakening the accelerator.

## Adding road users during a run

The **Add road users** buttons place cyclists and pedestrians relative to the car, so they work in both scripted and participant runs:
in participant mode: cyclist from behind or slow ahead, in the bike lane (C) or on the centre line between the two directions (V); in scripted mode: cyclist from behind on the left (C), slow cyclist ahead on the left, cyclist from behind on the right (V); pedestrian crossing from the right / left, random pedestrian (P), and a pedestrian at the next left / right corner, who starts crossing the side street when the car is about 24 m away.

## Exterior simulator (laptop + projector)

`exterior.html` is the exterior camera simulator (the car seen from outside, with the Seen light following people the laptop camera detects). It has two connected views that use the same room name as the booth:

- **Controls** (`exterior.html?room=booth`), on the laptop: camera tracking or mouse demo, the view (side / front / back / top), level, conditions, scenes and the design panel. **Projection view** in its header opens the projector page.
- **Projection** (`exterior.html?room=booth&mode=present`), on the projector: the scene only, full screen (tap to start). It follows the laptop: design, view, level, the tracked people and the animation.

Best setup: both windows on the same computer (the laptop, with the projector as its second screen). They then talk to each other directly, every frame, with no internet in between, so the projection never lags. This happens automatically; the projection badge says "same computer, no lag". With Firebase set up the projection can also run on a different computer, but then it updates over the internet (~15 times a second, smoothed) and trails slightly. Add `&sync=local` to both URLs to skip Firebase entirely.

To run it without GitHub at all: in Terminal, `cd` into the seen-booth-app folder, run `python3 -m http.server 8000`, then open http://localhost:8000/exterior.html (controls) and click **Projection view**.
A car photo uploaded with "Use my car photo" stays on the laptop; the projection keeps the built-in car photos.

### Scripted scenarios (same street as participant driving)
Scripted runs now use the participant city: two-way street, your lane with the bike lane and parked cars on the RIGHT, oncoming lane on the left. The car follows the same road and turn logic as the wheel, driven by the script.
- Alongside: cyclist overtakes in the right bike lane.
- Right turn · no reaction: indicator on, cyclist comes up on the right, the driver steers into the turn; Seen goes Caution, then Urgent and holds the lane (the car misses the turn).
- Right turn · driver slows: same, but the driver brakes at Caution, lets the cyclist pass, then turns.
- Steps out: a pedestrian steps out from between the parked cars on the right (Urgent → automatic braking).
- Waiting · car yields: pedestrian waits at the right curb, the car stops, they cross.
- Cyclist + pedestrian, Car passing left · cyclist right, Level explorer.

### Cluster view A/B: 2D vs 3D (V4)
Wizard → Conditions → **Cluster view**: *2D · top view* (default) or *3D · perspective (V4)*, the team's Resonance V4 cluster (`js/cluster3d.js`, images in `img/v4/`). Both views run on the same logic: same road users, levels, relevance rule, automatic braking and turn hold. Only the styling differs. **Cluster icons** (on / colour only) applies to both views.
In 3D: emergency braking = red pulsing front rings + brake lights; Seen holding back the accelerator at Caution = amber rings; turn hold = dashed amber lane line; a cyclist on the right at Danger/Imminent tints the right lane amber/red. Symbols appear from Danger for every road user (cars included); none at Detected. Emergency braking is red in both views.

### Exterior simulator: thickness per view, receding side light
Design panel → Light: **Thickness · side / front / back / top view**, one slider per view, so switching views keeps the light in proportion to the car (older saved variations carry their single thickness into every view). Placement → **Back view · side light at the front**: in the overtaking view the light along the side of the car thins toward the front of the car (40% by default; 100% = no taper). On the photo car, the light now scales with the car, so in the animated front and back approaches it grows as the car comes closer instead of keeping a minimum thickness.

### Exterior simulator: simplified set (Dec)
- Light options: Solid segment, Full line + hotspot, Double rail, Comet trail, Dot row, Equalizer bars, Pixel wave (now travels toward the person), Chunky blocks, Pictogram + line. Saved variations that used a removed option fall back to Solid segment.
- Mirror light: Dot path, Light line, Pictogram only; no mirror light in the side view. All three grow (more dots, longer line, bigger symbol) as the road user gets closer.
- No level buttons: the level and the light length follow distance. Animated front/back: the approach distance; still views: how big the person looks to the camera (Mouse demo: mouse height). Design panel → "Light length by distance" sets far / mid / close.
- Animated views start paused at the beginning (front: car about 70 m away); **▶ Play / ❚❚ Pause** next to Replay (key P). The projection view follows.
- Car illustration and "Use my car photo" are hidden.

### Wizard pedestrians (Dec)
- Crossing pedestrians (from right / left / random) are placed ahead by speed, so they reach your lane a little before the car gets there: always in view ahead, 22–80 m out, never inside a junction. If the driver doesn't react, Seen escalates to automatic braking.
- Corner pedestrians wait at the kerb of the next junction at least 18 m ahead, facing the side street, and start crossing it when the car is about 4 s away. Turning into that street triggers Caution → Urgent and Seen holds the lane; going straight they stay irrelevant.

### Rendering upgrade + no dead ends (Dec)
- 3D: clear-coated car paint and reflective glass (parked cars now show their shape instead of black silhouettes), wheel rims and trim, soft contact shadows under cars, smoother tree canopies with baked shading, softer sun shadows, more environment reflection by day, and bloom at night and in rain (lamps, headlights, lit windows). Bloom is off by day, so daytime cost is unchanged. `js/three-min.js` now also bundles MeshPhysicalMaterial and the bloom post-processing passes.
- The exterior simulator now uses the same `js/three-min.js` and `js/street3d.js` as the booth (the 575 KB of inline copies are gone), so both get the same 3D look.
- Exterior car: in the animated side view the wheels turn with the car's speed (with a little motion blur). In the animated front view the body dives while the car brakes and rocks back when it stops (damped suspension), and front/back views have a slight road vibration while moving.
- City grid: no dead ends. Streets stop at the outermost street, which runs round the city like a ring road. At the end of a street the car follows the bend by itself (the driver's chosen side, else the navigation side, else right); turns that would leave the city are not offered.
