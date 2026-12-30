# Nature sounds

**[Listen here](https://hummat.github.io/nature-sounds/)**: endless wind, waves, rain, thunder and animals, generated live in your browser.

![Three phone screens: a lake at night and a forest by day, where every hill is one of the sounds playing, and the settings for random mixes](phone.webp)

## Why?

Listening to nature is relaxing, but often there's no nature around, or it isn't making the right sounds. Sure, there are recordings, but those are like canned food: useful, but a bit repetitive and bland.

Recorded sounds can be taken apart into their frequencies and built up again with some random variation. The result sounds similar, never repeats and can be changed to your taste. More wind? Fewer crickets? A lower owl? There's a slider for that.

## How does it work?

Everything you hear is calculated on your device from random numbers. What makes them sound like nature was measured in real recordings (listed [below](#references)). The app contains those measurements, but none of the recorded audio.

**Wind, waves and rain** are basically noise. You recognise wind by how loud each frequency is and how that changes over time, so the app shapes random noise the same way, about 86 times per second. Gusts, waves and raindrops come at random times and strengths. It also matters what the rain falls on: a tent thuds, sheet metal rings for a moment.

**Animals** are built from simple tones, plus a bit of noise for breath and friction. Their pitch, length and rhythm come from real calls. A cuckoo needs only two whistles and a woodpecker a few knocks, while more complicated voices (gulls or whales, for example) follow the measured pitch and loudness of single calls. Some animals are lower than in reality, since high sounds get annoying quickly.

**Thunder** starts with a random, crooked bolt of lightning. Every piece of it sends out a short shock wave, and the nearest ones reach you first. Many at once make the crack; stragglers and echoes make it roll for another 20 seconds. Air swallows high tones, so distant thunder only rumbles. It follows the flash after about three seconds per kilometre, and the page counts down for you.

**The landscape** shows what you hear. Every hill is one sound, with its low tones on the left and its high tones on the right. The trees on the shore are the finished mix, and the lake holds the last half minute.

**Random mixes** come in two flavours. "Anything" throws any sounds together. "Realistic" makes up a place, a time of day and the weather, and then follows a few rules: strong wind makes the waves break, blackbirds sing most at dawn, gulls stay at the coast, and thunderstorms bring heavy rain and silence the animals. These rules are simplified and partly guesswork, though.

## Usage

- Pick a preset, like "Evening lake" or "Summer storm". A click on the landscape starts and stops the sound.
- Press "Random mix" for something new. The button next to it leads to the rules: which sounds may be combined, whether the mix changes on its own, and what it may change.
- Scroll further down for the sliders. A slider you move yourself is locked, so random mixes leave it alone until you unlock it.
- Don't like an animal? Pull its slider to zero. The button next to a heading switches off the whole group.
- Save up to an hour as an audio file.
- Day and night follow your device. The button in the corner overrules it.

### On your phone

Choose "Add to home screen" in the browser menu, and the page becomes an app with its own icon and no browser bars. It also works offline after your first visit, installed or not.

## Build

You need [Node.js](https://nodejs.org), nothing else.

```bash
node build.mjs
```

Then open `site/index.html`. A push to `main` publishes the same folder, unless one of these checks fails:

- `node check.mjs` looks for broken code in the built page and listens to every sound and preset for a minute.
- `node speed.mjs` estimates whether a phone can keep up. With `--old <folder>`, it also shows how much faster or slower the engine is than the version in that folder.

| File | Content |
| --- | --- |
| `engine.js` | the sound itself |
| `mixer.js` | random mixes, weather rules and changes over time |
| `model.json` | everything measured: frequencies and timing of wind, waves and rain, animal calls |
| `player.js` | computes the sound ahead of time in the background, so that slow phones don't stutter |
| `presets.js` | the presets |
| `page.html`, `style.css`, `app.js` | the page and its controls |
| `view.js` | the landscape |
| `profiles.json` | typical loudness of each sound per pitch, shown before you press play; `node profiles.mjs` recreates it |
| `font.woff2` | [National Park](https://github.com/google/fonts/tree/main/ofl/nationalpark), under the license in `font-license.txt` |
| `recorder.js` | saves a mix as Ogg Opus (or WAV if your browser can't encode Opus) |
| `sw.js` | offline use |
| `manifest.webmanifest`, `icon.svg`, `icon-*.png` | name and icon of the installed app; the PNGs are drawn from `icon.svg` without its round corners |
| `analyse.py` | recreates wind, waves and rain in `model.json` from a folder of recordings named `<freesound id>.mp3` |
| `measure_calls.py` | downloads recordings of five animals and updates the measured calls in `model.json` |
| `measure_animals.py` | downloads recordings of most other animals and prints pitch, length and rhythm of their calls |
| `measure_rain.py` | does the same for single drops on leaves, tents, roofs and metal |

### Checking playback on a phone

A chunk holds about 46 ms of sound. A few chunks can take longer to make if there's enough sound in reserve, but if the average goes over 46 ms for long enough, playback will stutter. Switching presets is worth checking on its own: for two seconds, the old and new sounds overlap.

1. Start with `node speed.mjs 'Summer storm'` on your computer, or leave off the name to check every preset. The script switches off V8's optimising compiler, because some phone browsers run without it, and converts all times to those of a Fairphone 6. It doesn't run the browser's audio thread.
2. On Android, copy `trace.mjs` and the `site/` folder from a fresh `node build.mjs` into the same directory in Termux. Run `node trace.mjs` there and open `http://localhost:8765` in the phone's usual browser. You can also start the server and read its output over SSH while using the browser on the phone. Use localhost on the phone so the browser can run the audio worklet.
3. Start **Evening lake** from a fresh page, then switch to **Summer storm** without stopping. Listen for a delayed start, gaps during the switch, and gaps during steady playback. Turn the screen off and keep listening, then unlock and check the server output. Compare chunk timings and `GAP` lines across builds on the same phone and browser. `GAP: ran dry` means the engine was too slow. `GAP in the output` means the sound was ready, but the browser played it too late. Only Chrome counts these, so in other browsers you have to listen for them.

Firefox on Android can crackle even with a clean log. It keeps only about 6 ms of sound ready and ignores the page's request for more ([Firefox bug 2087144](https://bugzilla.mozilla.org/show_bug.cgi?id=2087144)).

## References

All recordings are from [Freesound](https://freesound.org):

- **Wind:** [672714](https://freesound.org/people/Philip_Goddard/sounds/672714/) by Philip_Goddard, [84735](https://freesound.org/people/dobroide/sounds/84735/) by dobroide, [503237](https://freesound.org/people/jgrzinich/sounds/503237/) by jgrzinich
- **Waves:** [705548](https://freesound.org/people/yiorgis/sounds/705548/) by yiorgis, [197714](https://freesound.org/people/tim.kahn/sounds/197714/) by tim.kahn, [510236](https://freesound.org/people/felix.blume/sounds/510236/) by felix.blume
- **Rain:** [169031](https://freesound.org/people/tim.kahn/sounds/169031/) by tim.kahn, [416227](https://freesound.org/people/rasunter255/sounds/416227/) by rasunter255, [825592](https://freesound.org/people/akelley6/sounds/825592/) by akelley6
- **Rain on leaves:** [28283](https://freesound.org/people/acclivity/sounds/28283/) by acclivity, [678435](https://freesound.org/people/Borgory/sounds/678435/) by Borgory, [715698](https://freesound.org/people/TRP/sounds/715698/) by TRP
- **Rain on a tent:** [251233](https://freesound.org/people/pulswelle/sounds/251233/) by pulswelle, [462850](https://freesound.org/people/Eelke/sounds/462850/) by Eelke, [457594](https://freesound.org/people/dr19/sounds/457594/) by dr19
- **Rain on a roof:** [466241](https://freesound.org/people/richwise/sounds/466241/) by richwise, [107187](https://freesound.org/people/shawnjamesseymour/sounds/107187/) by shawnjamesseymour, [475468](https://freesound.org/people/o_ciz/sounds/475468/) by o_ciz
- **Rain on metal:** [23087](https://freesound.org/people/digifishmusic/sounds/23087/) by digifishmusic, [611424](https://freesound.org/people/cocaine/sounds/611424/) by cocaine, [771981](https://freesound.org/people/Sassaby/sounds/771981/) by Sassaby
- **Near thunder:** [840628](https://freesound.org/people/loganzsound/sounds/840628/) by loganzsound, [534023](https://freesound.org/people/Fission9/sounds/534023/) by Fission9, [39885](https://freesound.org/people/csengeri/sounds/39885/) by csengeri, [574416](https://freesound.org/people/TRP/sounds/574416/), [717907](https://freesound.org/people/TRP/sounds/717907/) and [717909](https://freesound.org/people/TRP/sounds/717909/) by TRP, [160770](https://freesound.org/people/inchadney/sounds/160770/) by inchadney, [350505](https://freesound.org/people/Spennnyyy/sounds/350505/) by Spennnyyy, [868957](https://freesound.org/people/BobVoldar/sounds/868957/) by BobVoldar
- **Distant thunder:** [855569](https://freesound.org/people/Shuhmi/sounds/855569/) by Shuhmi, [858322](https://freesound.org/people/Robo9418/sounds/858322/) by Robo9418, [574386](https://freesound.org/people/TRP/sounds/574386/) by TRP, [322210](https://freesound.org/people/klankbeeld/sounds/322210/) by klankbeeld
- **Crickets:** [253447](https://freesound.org/people/Otterbahn/sounds/253447/) by Otterbahn, [853972](https://freesound.org/people/fran_marenco/sounds/853972/) by fran_marenco, [568820](https://freesound.org/people/TRP/sounds/568820/) by TRP
- **Blackbirds:** [393517](https://freesound.org/people/Kinoton/sounds/393517/) by Kinoton, [811988](https://freesound.org/people/richwise/sounds/811988/) by richwise, [98741](https://freesound.org/people/reinsamba/sounds/98741/) by reinsamba, [725332](https://freesound.org/people/Sacha.Julien/sounds/725332/) by Sacha.Julien
- **Woodpeckers:** [556136](https://freesound.org/people/Walking.With.Microphones/sounds/556136/) by Walking.With.Microphones, [428146](https://freesound.org/people/naturenotesuk/sounds/428146/) by naturenotesuk
- **Frogs:** [738078](https://freesound.org/people/JanRou/sounds/738078/) by JanRou, [17970](https://freesound.org/people/reinsamba/sounds/17970/) by reinsamba
- **Cuckoo:** [855951](https://freesound.org/people/Nordliecht/sounds/855951/) by Nordliecht, [234921](https://freesound.org/people/RTB45/sounds/234921/) by RTB45
- **Wood pigeon:** [556323](https://freesound.org/people/Garuda1982/sounds/556323/) by Garuda1982
- **Raven:** [790261](https://freesound.org/people/EcosuMaia/sounds/790261/) by EcosuMaia
- **Gulls:** [818829](https://freesound.org/people/Sandy-Ogilvie/sounds/818829/) by Sandy-Ogilvie
- **Midwife toads:** [13543](https://freesound.org/people/acclivity/sounds/13543/) by acclivity
- **Cow bells:** [828467](https://freesound.org/people/iainmccurdy/sounds/828467/) by iainmccurdy
- **Bumblebee:** [96178](https://freesound.org/people/reinsamba/sounds/96178/) by reinsamba, [525078](https://freesound.org/people/ARCHIVES84/sounds/525078/) by ARCHIVES84
- **Whales:** [321497](https://freesound.org/people/listeningtowhales/sounds/321497/) by listeningtowhales
- **Loon:** [432603](https://freesound.org/people/nicStage/sounds/432603/) by nicStage, [120325](https://freesound.org/people/laurent/sounds/120325/) by laurent
- **Tawny owl:** [202917](https://freesound.org/people/sean.townsend/sounds/202917/) by sean.townsend, [745208](https://freesound.org/people/Patrick_Corra/sounds/745208/) by Patrick_Corra
- **Wolves:** [500646](https://freesound.org/people/betchkal/sounds/500646/) by betchkal, [762242](https://freesound.org/people/Sacha.Julien/sounds/762242/) by Sacha.Julien
