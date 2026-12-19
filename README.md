# Bangla accent trainer

A phone-first practice page for sounding closer to standard Dhaka Bangla: ear drills for the sounds English speakers merge, mouth filming, and a Shadow tab for copying real speakers line by line.

This copy runs outside claude.ai so the Shadow tab can use the microphone directly:

- **Record** takes one tap. With "Play the model first" ticked, you hear the line and recording starts as soon as it ends. Tap **Stop** when you've said it, or it stops by itself after 20 seconds.
- Recording asks the browser to switch off echo cancelling, noise reduction and automatic volume, so the pitch line shows your voice as you said it.
- After a take, your pitch and loudness are lined up with the model's by matching the sounds (dynamic time warping), so each of your syllables sits under the model's even if you dragged or rushed part of the line. A switch shows the plain stretched view instead.
- **Daily lines** (the Shadow step on Today): three real lines at a time, each for about five practice days. Each day is a cold take, a practice round that gets harder as the days go on, and a final take. On the last day you hear your day-1 cold take against today's.
- Takes are never uploaded, and the page has no account or server. For the daily lines, the day-1 cold take and the latest takes are kept in the browser's storage on the phone (IndexedDB, as 16 kHz WAV, about 32 KB a second) so they can be compared across days. A finished line's takes are deleted 30 days later, and "Delete all my recordings" clears them. Other takes stay in the tab only.
- The camera, phone recorder and file options are still there under "Other ways to record".

There's no accent score. The pitch line was checked against Praat on 124 of the app's real clips (98.6% of drawn points within 3 semitones), but not yet on phone recordings, so it's a picture to compare by eye and ear, not a grade.

## Files

- `index.html`: the app
- `data.js`: word lists, sentences and clip timings
- `prosody.js`: pitch and loudness tracking (YIN at 16 kHz)
- `audio/`: trimmed recordings and computer-voice clips, credited in [ATTRIBUTION.md](ATTRIBUTION.md)

It's a static site, so any static host works. To try it locally, run `python3 -m http.server` in this folder and open http://localhost:8000. Browsers only allow the microphone on https pages or on localhost.
