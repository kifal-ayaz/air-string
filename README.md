# AirString 3.1 — Gesture String Instrument

## Improvements in 3.2
- Each hand keeps its own pinch state, even when the tracker swaps hand order.
- Pinch uses 3D hand measurements, smoothing and glitch filtering.
- Points line up with the video on every screen shape.
- Gold pinch ring, dashed string preview (let go to place) and optional **Calibrate pinch**.
- Fast swipes now pluck strings. Keep `gesture.js` next to `app.js` when deploying.

## Improvements in 3.1
- Pinch detection uses palm-size normalization, separate pinch/release thresholds (hysteresis), and a short confirmation period to reduce accidental detachments.
- A two-hand pinch creates one string per gesture. The app will not create another until both hands have deliberately released.
- Added **Remove a string** mode: enable it, place an index fingertip over the unwanted string, and hold briefly to delete only that string. Disable the mode to return to normal playing.
- Existing tracking, endpoint dragging, plucking and sound controls remain available.

## Run
Use VS Code Live Server: extract the ZIP, open the folder in VS Code, right-click `index.html` and choose **Open with Live Server**, then allow camera access. Camera access requires HTTPS or localhost. Internet is required for the MediaPipe and Tone.js CDNs.

## Gestures
- **Create:** pinch thumb and index on both hands simultaneously; keep the pinch briefly until the string appears, then release.
- **Move endpoint:** pinch with one hand near a string endpoint, drag, then release.
- **Play:** move a fingertip onto/across a string.
- **Remove:** click **Remove a string**, hover your index fingertip over the unwanted string and hold for about 0.65 seconds. Click **Done removing** to return to normal mode.

## Notes
- Tracks up to two hands; camera frames are processed locally and not recorded or uploaded.
- Strings remain in 2D screen coordinates, so they are not world-locked if the camera/stage moves or resizes.
- Pinch stability is improved, but severe occlusion, poor lighting or very fast movement can still interrupt tracking.
