# Sound

- Everything is synthesized. Recordings are only measured, never shipped, looped or blended in. `README.md` lists every recording used, also those in `compare/recordings.json`.
- Look for the physical cause first (drops, bubbles, gusts, shock waves) and tie it to a setting a person can imagine. Tune what is left by measuring recordings.
- Compare a changed sound with real recordings: `uv run compare/compare.py score <sound>`, and `--old <commit>` for the version before. Keep the closer one. Where the score says UNSURE or is about equal, a person listening decides, in one short `round` for all changes.
- Every sound has a place in metres, made with `spot(pan, far, z)`. It sets loudness, air loss, delay and direction, so don't pan or dull a sound by hand. New calls go into `engine.calls`, so that the map can show them.
- Nothing may sound canned, even after an hour. Combine three sources: physics for how a sound comes about and changes, papers for what is already known about it, recordings for its numbers and how much they vary. Physics comes first, because it never repeats and keeps the sliders meaningful. A number from a paper has to hold up against recordings: the bubbles of the brook glided as published and sounded like lasers. Set a number by hand only for taste, such as softer high tones, and say so in a comment. If it still fails after two listening rounds, trace many real ones, learn from them what is typical and how much it varies, and draw every event new from that. Don't replay a trace.
- Aim for low, soft and varied. Steady hiss, high-pitched tones and anything monotone are what listeners turn off first.
- Shaped noise tends to sound like wind, whatever it was meant to be. Listen to new waves, rain or thunder alone as well as in a preset. Thunder needs all three: when each piece of the bolt is heard comes from its shape, what the air swallows and how the ears hear it from papers, and hardness, claps and fading from recordings.
- Before asking anyone to listen, look at the spectrogram of the new sound right above that of a recording. The score misses faults that the eye finds at once: a tail that stays equally loud, single tones on silence, exact repetition, weak overtones.
- A version that scores worse than the old one doesn't go into a listening round without a reason. In the second round, all four such comparisons went the way of the score.
- Every sound is only its own thing: no wind in the campfire, no rain bed under single drops. Mixing is up to the presets and the listener.
- Before somebody compares a made sound with a real one, match both in pitch, tempo, density and loudness, and check what the recording really shows. Rain on a metal sill doesn't stand in for rain on glass.
- Check the balance after changing a sound: wind easily covers the quieter ones. Being covered now and then is fine, never being heard is not. `BALANCE` in `engine.js` makes equal levels about equally loud.
- A preset needs at least five sounds, or people could just move two sliders themselves. `presets.js` is sorted: each one differs as much as possible from all before it, starting with "Evening lake". A new one goes where it fits that order.
- `engine.weather` holds the wind and rain at the lake for the picture. A change to wind or rain has to keep it going: calm means a mirror.
- `storm()` in `engine.js` keeps a strike that would overlap another one (`kind.ready`). Don't draw a new one instead: long ground strikes overlap more often, so redrawing leaves mostly lightning inside clouds.
- An audio model can name a clip, but it needs a fair test: one unlabelled clip per question, with a real recording among them. Its answers vary, so ask about several clips. The final word belongs to a person listening.

# Page

- After a change in `engine.js` or `model.json`, run `node profiles.mjs && node build.mjs`. For everything else, `node build.mjs` is enough.
- `site/index.html` has to work when opened from disk, offline after one visit, in Chromium and Firefox, from 320 px width, and by day and night.
- No backticks in comments inside the shader strings in `view.js` and `pictures/`. They end the string and break the page.
- Every picture keeps its rules by day and at night: one colour per kind of sound, pitch in one direction, louder is clearly more. Day and night are different scenes in the same geometry. Gusts and single calls come from `view.js` (`frame.calls`, `frame.gust`, the uniforms `gusts` and `calls`), so that sound and picture move together. None may need more than 1.1 times the lake's time per frame.
- Moving a slider locks it, and random mixes must not touch locked settings. A new slider has to follow that too.
- `README.md` and the page say what the app does now, in plain words: no "I" or "we", no history, no em dashes.

# Publishing

- A push to `main` publishes the page if `check.mjs` and `speed.mjs` pass. Neither opens a browser, so look at the page yourself first.
- **Publishing stops with `No artifacts named "github-pages"`:** GitHub didn't find the upload in time. A plain restart uploads a second one and fails on the duplicate, so delete the run's artifacts first (`gh api -X DELETE repos/hummat/nature-sounds/actions/artifacts/<id>`), then `gh run rerun <run> --failed`.
- `thumbnail.webp` is also the teaser on hummat.com and the preview for shared links. It is loaded from its published address, so replacing the file changes all of them.
- Don't rename the repository casually: GitHub doesn't redirect Pages addresses, so shared links and installed apps would break.

# Playback checks

After changing sound generation, buffering, or presets, follow [Checking playback on a phone](README.md#checking-playback-on-a-phone). Use `node speed.mjs --old <folder with the version before>` for a comparison, then test the built page on a real phone: cold start, Evening lake to Summer storm, and playback with the screen off. Record the phone, browser, chunk timings, and any audible gaps or `GAP` lines. If no phone is available, report what remains unverified. The Node estimate does not substitute for listening on the phone.
