# Nature sounds

**[Listen here](https://hummat.github.io/nature-sounds/)**: endless wind, waves, rain, thunder and animals, generated live in your browser.

![Three phone screens: a lake at night and a forest by day, where every hill is one of the sounds playing, and the settings for random mixes](phone.webp)

## Why?

Listening to nature is relaxing, but often there's no nature around, or it isn't making the right sounds. Sure, there are recordings, but those are like canned food: useful, but a bit repetitive and bland.

Recorded sounds can be taken apart into their frequencies and built up again with some random variation. The result sounds similar, never repeats and can be changed to your taste. More wind? Fewer crickets? A lower owl? There's a slider for that.

## How does it work?

Everything you hear is calculated on your device from random numbers and a bit of physics. What makes it sound like nature was measured in real recordings (listed [below](#references)). The app contains those measurements, but none of the recorded audio.

**Wind** has a speed in metres per second, with gusts like the ones measured over open land. Grass, needles and twigs hum in it, and the faster it blows, the higher they hum. Gaps in the rock have a tone of their own, which jumps when the wind gets stronger.

**Waves** come in groups, a few bigger ones and then smaller ones again, but never on a beat: how high they are and how long the next one takes varies as at sea. Each one swells, crashes and runs back, while the foam bursts and gurgles between the stones. Farther along the beach, other waves break at their own times, so the sea never falls quiet in between.

**Rain** starts with how much falls in an hour. Heavy rain has bigger drops, which fall faster and sound deeper. It also matters what they hit: a tent thuds and sheet metal rings for a moment. On water, bigger drops pull bubbles under, and those ring too.

**The brook** gurgles because water traps air behind the stones. The bubbles ring, and bigger ones ring lower. Several places along the stream each gurgle in their own way.

**The campfire** is mostly the wood: dry snaps in bunches, most of them faint and a few much louder, some with a short woody ring. Now and then something pops or a log settles. Under it all the flame only murmurs.

**Animals** are built from simple tones, plus a bit of noise for breath and friction. Their pitch, length and rhythm come from real calls. A cuckoo needs only two whistles and a woodpecker a few knocks, while more complicated voices (gulls or whales, for example) follow the measured pitch and loudness of single calls. Most songbirds make up their own songs. A new note is a blend of two similar ones from real birds, a little higher or lower, longer or shorter, and it keeps the small irregularities of one of them. A new phrase follows the plan of a real one, with other parts that fit it. After a longer silence, it's another bird with other songs. Each kind also has rules of its own: a blackbird has no fixed songs, puts fluted motifs together anew each time and often ends on a soft twitter, a great tit repeats one song several times and then picks another, a chaffinch always ends on its flourish, and a song thrush sings each phrase two or three times and rarely comes back to it. A nightingale has well over a hundred songs, a robin builds each song from high and low motifs, a wren has a few long ones with trills in fixed places, and a skylark goes on for minutes without a break. Some animals are lower than in reality, since high sounds get annoying quickly.

**Thunder** starts with a random, crooked bolt of lightning. Every piece of it sends out a short shock wave, and the nearest ones reach you first. Many at once make the crack; stragglers and echoes make it roll for another 20 seconds. The more energy the lightning has, the louder and deeper it gets. "Loud bangs" adds a very strong strike close by every now and then. Air swallows high tones, so distant thunder only rumbles. It follows the flash after about three seconds per kilometre, and the page counts down for you.

**Distance and direction:** every sound has its place, many metres or even kilometres away. Farther off, it gets quieter and duller. With headphones, every sound passes a head and outer ears that were measured (a dummy head from the [HUTUBS database](#references)): it reaches one ear a little later and duller, and the folds of the ears colour it differently from ahead, behind and above. That's how you hear where it comes from. Thunder is so dull that a plain ball does for a head.

**In front or all around:** sounds come from the front, from around you or from everywhere. Around you are the woods, the animals, the wind and the rain. Rain on a roof or a tent comes from above, and the brook runs past. Waves, whales and everything else in the water stay ahead, as on a beach. With "Everywhere", they are all around you too.

**The landscape** shows what you hear. Every hill is one sound, with its low tones on the left and its high tones on the right. The trees on the shore are the finished mix, and the lake holds the last half minute. Wind roughens the lake: it's a mirror when it's calm, and gusts darken it in patches. Rain draws rings on it, more and bigger ones the harder it falls.

**Random mixes** come in two flavours. "Anything" throws any sounds together. "Realistic" makes up a place, a time of day and the weather, and then follows a few rules: strong wind makes the waves break, most birds sing where, when and in which season they do in Central Europe, and thunderstorms bring heavy rain and silence the animals. These rules are simplified and partly guesswork, though.

## Usage

- Pick a preset, like "Evening lake" or "Summer storm". A click on the landscape starts and stops the sound.
- Press "Random mix" for something new. The button next to it leads to the rules, and back up again: which sounds may be combined, whether the mix changes on its own, and what it may change.
- Scroll further down for the sliders. A slider you move yourself is locked, so random mixes leave it alone until you unlock it.
- Birds and animals that are silent are just names. Tap one to add it, and the cross next to its slider takes it out again. The button next to a heading switches off the whole group.
- The sound is made for headphones, so that every sound comes from its own direction. Listening without them? Choose "Loudspeakers" at the top of the sliders.
- Right below, choose where sounds come from: "The front", "Around you" or "Everywhere". With loudspeakers, this only moves sounds left and right.
- "Behind the sound" shows a map with you in the middle and every sound around you, and the last 20 seconds taken apart by pitch. Thunder spreads across the map at the speed of sound.
- Save up to an hour as an audio file.
- Day and night follow your device. The button in the corner overrules it.

### On your phone

Choose "Add to home screen" in the browser menu, and the page becomes an app with its own icon and no browser bars. It also works offline after your first visit, installed or not. When you come back to the app and nothing is playing, it gets the newest version by itself, unless you have made a mix of your own.

## Build

You need [Node.js](https://nodejs.org), nothing else.

```bash
node build.mjs
```

Then open `site/index.html`. A push to `main` publishes the same folder, unless one of these checks fails:

- `node check.mjs` looks for broken code in the built page and listens to every sound and preset for a minute. Name some to check only those: `node check.mjs thunder 'Summer storm'`.
- `node speed.mjs` estimates whether a phone can keep up. With `--old <folder>`, it also shows how much processor time the engine takes compared with the version in that folder.

| File | Content |
| --- | --- |
| `engine.js` | the sound itself |
| `mixer.js` | random mixes, weather rules and changes over time |
| `model.json` | everything measured: frequencies and timing of wind, waves and rain, animal calls |
| `player.js` | computes the sound ahead of time in the background, so that slow phones don't stutter |
| `presets.js` | the presets |
| `page.html`, `style.css`, `app.js` | the page and its controls |
| `view.js` | the landscape |
| `map.js` | the pictures under "Behind the sound" |
| `profiles.json` | typical loudness of each sound per pitch, shown before you press play; `node profiles.mjs` recreates it |
| `font.woff2` | [National Park](https://github.com/google/fonts/tree/main/ofl/nationalpark), under the license in `font-license.txt` |
| `recorder.js` | saves a mix as Ogg Opus (or WAV if your browser can't encode Opus) |
| `sw.js` | offline use |
| `manifest.webmanifest`, `icon.svg`, `icon-*.png` | name and icon of the installed app; the PNGs are drawn from `icon.svg` without its round corners |
| `analyse.py` | recreates wind, waves and rain in `model.json` from a folder of recordings named `<freesound id>.mp3` |
| `measure_calls.py` | downloads recordings of birds, toads, whales, deer and seals and updates the measured calls in `model.json` |
| `measure_animals.py` | downloads recordings of most other animals and prints pitch, length and rhythm of their calls |
| `measure_rain.py` | does the same for single drops on leaves, tents, roofs and metal |
| `compare/` | compares every sound with real recordings, see [below](#comparing-with-real-recordings) |

### Comparing with real recordings

`compare/` measures how close each sound is to real recordings. You need [uv](https://docs.astral.sh/uv/), ffmpeg and Linux. The recordings are downloaded once, which takes a while.

```bash
uv run compare/compare.py score            # every sound, or name some: score thunder owl
uv run compare/compare.py page thunder     # listen to recordings and the app side by side
```

- A score of 1.0 means a sound is as different from the recordings as they are from one another. Lower is closer. `--old <commit>` scores an older version.
- What `score` and `prove` work out is kept in `~/.cache/nature-sounds`, so the next run is much faster. It is worked out again when the recordings, the engine, the settings or the measures change. Delete the folder to free the space.
- `look <sound>` saves one picture with the spectrograms of the app and up to four recordings. It shows faults that the score misses.
- `fit <sound>` looks for the settings that come closest to each recording.
- `round <list.json>` asks which of two versions sounds better and saves the answers. It works on a phone too, with `--host 0.0.0.0`.
- `prove` tests the score itself: it recognises about three quarters of the recordings and rejects nearly all the noise that only has the same frequencies. The sounds marked UNSURE need more recordings or better measures, so trust your ears there.

To add a recording, put its Freesound number, or its address and page for other sites, and its clean parts into `compare/recordings.json`. Rumble below a bird's voice is cut from its recordings (`LOWEST` in `compare/sounds.py`).

Where a sound comes from is heard through the shape of the outer ears, and a stranger's ears suit some listeners better than others. `uv run compare/ears.py --host 0.0.0.0` opens a short test for a phone with headphones: tap where each sound comes from. It tries five measured heads and a plain sphere, takes about 3 minutes and keeps the answers in `compare/ears.jsonl`. `uv run compare/ears.py result` prints how often each head was right. The heads are in `heads.json`; `make` builds that file from the measurements and `check` shows how close it comes to them.

### Adding a bird

A bird that sings in phrases needs no new code:

1. Find a few clean recordings and add a row to `BIRDS` in `measure_calls.py`, with the times of single phrases.
2. `uv run measure_calls.py ~/.cache/nature-sounds <name>` measures them and writes the calls to `model.json`.
3. Describe its song in `BIRDS` in `engine.js`: where the birds sit, how many songs each one knows, how often it repeats them and how long it pauses. Add the name to `LAYERS` and its loudness to `BALANCE`.
4. Add its slider in `app.js`, and in `mixer.js` its places, hours and months (`HABITS`).
5. To compare it with recordings, add it to `recordings.json`, `settings.json` and `EVENTS` in `score.py`, and to `ANIMALS` in `render.mjs`, all in `compare/`.

### Checking playback on a phone

A chunk holds about 46 ms of sound. A few chunks can take longer to make if there's enough sound in reserve, but if the average goes over 46 ms for long enough, playback will stutter. Switching presets is worth checking on its own: for two seconds, the old and new sounds overlap.

1. Start with `node speed.mjs 'Summer storm'` on your computer, or leave off the name to check every preset. The script switches off V8's optimising compiler, because some phone browsers run without it, and converts all times to those of a Fairphone 6. It doesn't run the browser's audio thread.
2. On Android, copy `trace.mjs` and the `site/` folder from a fresh `node build.mjs` into the same directory in Termux. Run `node trace.mjs` there and open `http://localhost:8765` in the phone's usual browser. You can also start the server and read its output over SSH while using the browser on the phone. Use localhost on the phone so the browser can run the audio worklet.
3. Start **Evening lake** from a fresh page, then switch to **Summer storm** without stopping. Listen for a delayed start, gaps during the switch, and gaps during steady playback. Turn the screen off and keep listening, then unlock and check the server output. Compare chunk timings and `GAP` lines across builds on the same phone and browser. `GAP: ran dry` means the engine was too slow. `GAP in the output` means the sound was ready, but the browser played it too late. Only Chrome counts these, so in other browsers you have to listen for them.

Firefox on Android can crackle even with a clean log. It keeps only about 6 ms of sound ready and ignores the page's request for more ([Firefox bug 2087144](https://bugzilla.mozilla.org/show_bug.cgi?id=2087144)).

## License

The code is under the [MIT license](LICENSE), so you can use it in your own project, also a commercial one. The font has [its own license](font-license.txt).

The recordings below belong to the people who made them, and some may only be used non-commercially. None of their audio is in the app or in this repository, only measurements: how loud each pitch is, how gusts come and go, and how the pitch and loudness of some calls change.

## References

The app wears one of the heads in `heads.json` (`EAR` in `engine.js` chooses it). They come from the [HUTUBS HRTF database](https://doi.org/10.14279/depositonce-8487) by Fabian Brinkmann and others (TU Berlin), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): subjects 1 (the FABIAN dummy head), 14, 25, 54 and 78. The file holds them with the average over all directions taken out, smoothed and at fewer directions and pitches.

The physics behind the sounds:

- **Wind:** gusts after [Kaimal and others (1972)](https://doi.org/10.1002/qj.49709841707), wind noise at the ears after [van den Berg (2006)](https://pure.rug.nl/ws/portalfiles/portal/14548137/17_thesis.pdf), tones of gaps after [Rossiter](https://cwrowley.princeton.edu/papers/RowleyARFM2006.pdf)
- **Waves:** their heights after [Longuet-Higgins (1952)](https://elischolar.library.yale.edu/journal_of_marine_research/774/)
- **Brook:** bubbles after [van den Doel (2005)](http://persianney.com/kvdoelcsubc/publications/tap05.pdf), but gliding as little as in recordings
- **Campfire:** a low roar of the flame with crackles on top, an idea from [Chadwick and James (2011)](https://www.cs.cornell.edu/projects/Sound/fire/)
- **Rain:** drop sizes after Marshall and Palmer (1948), their speed after Atlas and others (1973), bubbles after [van den Doel (2005)](http://persianney.com/kvdoelcsubc/publications/tap05.pdf)
- **Red deer:** the resonances of the throat, which gets longer while the stag roars, after [Fitch and Reby (2001)](https://doi.org/10.1098/rspb.2001.1704)
- **Nightingale:** about 180 songs per male after [Kipper and others (2006)](https://doi.org/10.1016/j.anbehav.2005.04.011), songs of 2 to 4 seconds with pauses about as long after [Jäckel and others (2022)](https://doi.org/10.3389/fevo.2022.778610), with whistle songs among them, as [Naguib and others (2011)](https://camargue.unibas.ch/fileadmin/user_upload/camargue/Naguib_Kunc_Sprau_Roth_Amrhein_2011_Advances_in_the_Study_of_Behavior.pdf) describe
- **Dawn and dusk:** when the birds start and stop around sunrise and sunset, after [Da Silva and others (2015)](https://doi.org/10.1098/rstb.2014.0126)
- **Blackbird:** no fixed songs, but fluted motifs put together anew and a twittering end, after [Hesler and others (2012)](https://doi.org/10.1163/156853912X649920)
- **Great tit:** one to six songs per male, each a short phrase repeated, after Dhondt and Lambrechts (1991)
- **Chaffinch:** two or three songs per male, sung a few times each, after [Deoniziak and Osiejuk (2020)](https://doi.org/10.1007/s00265-020-2825-2)
- **Song thrush:** harsh twitter among the fluted phrases and its share of the song, after [Deoniziak and Osiejuk (2019)](https://doi.org/10.1186/s12898-019-0255-7)
- **Golden oriole:** 28 to 50 phrases per male, figures of others quoted by Dragonetti in "Singing activity of Golden oriole"
- **Robin:** songs put together from short motifs, after [Brémond (1968)](https://doi.org/10.3406/revec.1968.4520)
- **Wren:** 5 to 9 songs per male, each with its own order of syllables, after the [thesis of Camacho-Schlenker (2011)](https://theses.hal.science/tel-00712924)
- **Skylark:** a song flight of several minutes without a break after [Briefer and others (2008)](https://doi.org/10.1242/jeb.013359)
- **Thunder:** shock waves after [Few (1969)](https://doi.org/10.1029/jc074i028p06926) and [Jones, Goyer and Plooster (1968)](https://doi.org/10.1029/JB073i010p03121)

There are 293 recordings, from [Freesound](https://freesound.org) and, for some animals, [iNaturalist](https://www.inaturalist.org):

<details>
<summary>List of recordings</summary>

- **Wind:** [672714](https://freesound.org/people/Philip_Goddard/sounds/672714/) by Philip_Goddard, [84735](https://freesound.org/people/dobroide/sounds/84735/) by dobroide, [503237](https://freesound.org/people/jgrzinich/sounds/503237/) by jgrzinich, [215414](https://freesound.org/people/felix.blume/sounds/215414/), [165526](https://freesound.org/people/felix.blume/sounds/165526/), [156414](https://freesound.org/people/felix.blume/sounds/156414/) and [160469](https://freesound.org/people/felix.blume/sounds/160469/) by felix.blume, [246244](https://freesound.org/people/klankbeeld/sounds/246244/), [768410](https://freesound.org/people/klankbeeld/sounds/768410/), [802136](https://freesound.org/people/klankbeeld/sounds/802136/), [768388](https://freesound.org/people/klankbeeld/sounds/768388/), [463562](https://freesound.org/people/klankbeeld/sounds/463562/) and [174095](https://freesound.org/people/klankbeeld/sounds/174095/) by klankbeeld, [696108](https://freesound.org/people/lakewoodsound/sounds/696108/) by lakewoodsound, [454092](https://freesound.org/people/kyles/sounds/454092/) by kyles, [242430](https://freesound.org/people/tim.kahn/sounds/242430/) by tim.kahn, [395801](https://freesound.org/people/schneidi67/sounds/395801/) by schneidi67, [81797](https://freesound.org/people/silencyo/sounds/81797/) by silencyo
- **Waves:** [705548](https://freesound.org/people/yiorgis/sounds/705548/) by yiorgis, [197714](https://freesound.org/people/tim.kahn/sounds/197714/) by tim.kahn, [510236](https://freesound.org/people/felix.blume/sounds/510236/) by felix.blume, [251981](https://freesound.org/people/Jillismolenaar/sounds/251981/) by Jillismolenaar, [464798](https://freesound.org/people/guyburns/sounds/464798/) and [464799](https://freesound.org/people/guyburns/sounds/464799/) by guyburns, [67884](https://freesound.org/people/Benboncan/sounds/67884/) by Benboncan, [163155](https://freesound.org/people/juskiddink/sounds/163155/) by juskiddink, [148461](https://freesound.org/people/RTB45/sounds/148461/) by RTB45, [396445](https://freesound.org/people/klankbeeld/sounds/396445/) by klankbeeld, [164043](https://freesound.org/people/GaryEdstrom/sounds/164043/) by GaryEdstrom, [111003](https://freesound.org/people/dobroide/sounds/111003/) and [79264](https://freesound.org/people/dobroide/sounds/79264/) by dobroide, [446478](https://freesound.org/people/reinsamba/sounds/446478/) by reinsamba, [426076](https://freesound.org/people/chris_dagorne/sounds/426076/) by chris_dagorne, [463250](https://freesound.org/people/DylanTheFish/sounds/463250/) by DylanTheFish, [54577](https://freesound.org/people/digifishmusic/sounds/54577/) by digifishmusic
- **Rain:** [169031](https://freesound.org/people/tim.kahn/sounds/169031/) by tim.kahn, [416227](https://freesound.org/people/rasunter255/sounds/416227/) by rasunter255, [825592](https://freesound.org/people/akelley6/sounds/825592/) by akelley6, [445631](https://freesound.org/people/lungimahlaresound/sounds/445631/) by lungimahlaresound, [190635](https://freesound.org/people/ftpaddict/sounds/190635/) by ftpaddict, [319568](https://freesound.org/people/Soojay/sounds/319568/) by Soojay, [376567](https://freesound.org/people/AlienXXX/sounds/376567/) by AlienXXX, [734235](https://freesound.org/people/yfjesse/sounds/734235/) by yfjesse, [321173](https://freesound.org/people/InspectorJ/sounds/321173/) by InspectorJ, [59149](https://freesound.org/people/Robinhood76/sounds/59149/) by Robinhood76, [462774](https://freesound.org/people/LG/sounds/462774/), [462775](https://freesound.org/people/LG/sounds/462775/), [73181](https://freesound.org/people/LG/sounds/73181/) and [73182](https://freesound.org/people/LG/sounds/73182/) by LG, [194209](https://freesound.org/people/klangfabrik/sounds/194209/) by klangfabrik
- **Rain on water:** [399281](https://freesound.org/people/Mjeno/sounds/399281/) by Mjeno, [326443](https://freesound.org/people/YleArkisto/sounds/326443/) by YleArkisto, [182684](https://freesound.org/people/bigfriendlyjiant/sounds/182684/) by bigfriendlyjiant, [572429](https://freesound.org/people/TRP/sounds/572429/) by TRP, [827833](https://freesound.org/people/Sassaby/sounds/827833/) by Sassaby, [713355](https://freesound.org/people/RyanKingArt/sounds/713355/) by RyanKingArt
- **Rain on leaves:** [28283](https://freesound.org/people/acclivity/sounds/28283/) by acclivity, [678435](https://freesound.org/people/Borgory/sounds/678435/) by Borgory, [715698](https://freesound.org/people/TRP/sounds/715698/) by TRP, [370154](https://freesound.org/people/dobroide/sounds/370154/) by dobroide, [367698](https://freesound.org/people/lol451/sounds/367698/) by lol451
- **Rain on a tent:** [251233](https://freesound.org/people/pulswelle/sounds/251233/) by pulswelle, [462850](https://freesound.org/people/Eelke/sounds/462850/) by Eelke, [457594](https://freesound.org/people/dr19/sounds/457594/) by dr19, [353183](https://freesound.org/people/billox30/sounds/353183/) by billox30, [397916](https://freesound.org/people/Bronxio/sounds/397916/) by Bronxio, [20129](https://freesound.org/people/barredowl/sounds/20129/) by barredowl, [427879](https://freesound.org/people/Sassaby/sounds/427879/) by Sassaby, [736845](https://freesound.org/people/bruno.auzet/sounds/736845/) by bruno.auzet
- **Rain on a roof:** [466241](https://freesound.org/people/richwise/sounds/466241/) by richwise, [107187](https://freesound.org/people/shawnjamesseymour/sounds/107187/) by shawnjamesseymour, [475468](https://freesound.org/people/o_ciz/sounds/475468/) by o_ciz, [350957](https://freesound.org/people/matucha/sounds/350957/) by matucha, [456823](https://freesound.org/people/naturenutt/sounds/456823/) by naturenutt, [78522](https://freesound.org/people/joedeshon/sounds/78522/) by joedeshon, [451156](https://freesound.org/people/kyles/sounds/451156/) by kyles, [45477](https://freesound.org/people/daveincamas/sounds/45477/) by daveincamas
- **Rain on metal:** [23087](https://freesound.org/people/digifishmusic/sounds/23087/) by digifishmusic, [611424](https://freesound.org/people/cocaine/sounds/611424/) by cocaine, [771981](https://freesound.org/people/Sassaby/sounds/771981/) by Sassaby, [132823](https://freesound.org/people/Benboncan/sounds/132823/) by Benboncan, [477336](https://freesound.org/people/VMan533/sounds/477336/) by VMan533, [451152](https://freesound.org/people/kyles/sounds/451152/) by kyles, [102172](https://freesound.org/people/LeviDT/sounds/102172/) by LeviDT, [239939](https://freesound.org/people/GregorQuendel/sounds/239939/) by GregorQuendel
- **Thunder:** [840628](https://freesound.org/people/loganzsound/sounds/840628/) by loganzsound, [534023](https://freesound.org/people/Fission9/sounds/534023/) by Fission9, [39885](https://freesound.org/people/csengeri/sounds/39885/), [161503](https://freesound.org/people/csengeri/sounds/161503/) and [249508](https://freesound.org/people/csengeri/sounds/249508/) by csengeri, [574416](https://freesound.org/people/TRP/sounds/574416/), [717907](https://freesound.org/people/TRP/sounds/717907/), [717909](https://freesound.org/people/TRP/sounds/717909/) and [574386](https://freesound.org/people/TRP/sounds/574386/) by TRP, [160770](https://freesound.org/people/inchadney/sounds/160770/) by inchadney, [350505](https://freesound.org/people/Spennnyyy/sounds/350505/) and [350506](https://freesound.org/people/Spennnyyy/sounds/350506/) by Spennnyyy, [868957](https://freesound.org/people/BobVoldar/sounds/868957/) by BobVoldar, [855569](https://freesound.org/people/Shuhmi/sounds/855569/) by Shuhmi, [858322](https://freesound.org/people/Robo9418/sounds/858322/) by Robo9418, [322210](https://freesound.org/people/klankbeeld/sounds/322210/) by klankbeeld, [267551](https://freesound.org/people/Yoyodaman234/sounds/267551/) by Yoyodaman234, [361401](https://freesound.org/people/richwise/sounds/361401/) by richwise, [486557](https://freesound.org/people/xUMR/sounds/486557/) by xUMR, [243782](https://freesound.org/people/bastipictures/sounds/243782/) by bastipictures, [319568](https://freesound.org/people/Soojay/sounds/319568/) by Soojay
- **Crickets:** [253447](https://freesound.org/people/Otterbahn/sounds/253447/) by Otterbahn, [853972](https://freesound.org/people/fran_marenco/sounds/853972/) by fran_marenco, [568820](https://freesound.org/people/TRP/sounds/568820/) and [573827](https://freesound.org/people/TRP/sounds/573827/) by TRP
- **Blackbirds:** [393517](https://freesound.org/people/Kinoton/sounds/393517/) by Kinoton, [811988](https://freesound.org/people/richwise/sounds/811988/) by richwise, [98741](https://freesound.org/people/reinsamba/sounds/98741/) by reinsamba, [725332](https://freesound.org/people/Sacha.Julien/sounds/725332/) by Sacha.Julien
- **Woodpeckers:** [556136](https://freesound.org/people/Walking.With.Microphones/sounds/556136/) by Walking.With.Microphones, [428146](https://freesound.org/people/naturenotesuk/sounds/428146/) by naturenotesuk, [66955](https://freesound.org/people/Benboncan/sounds/66955/) by Benboncan, [13544](https://freesound.org/people/acclivity/sounds/13544/) by acclivity, [344226](https://freesound.org/people/OBXJohn/sounds/344226/) by OBXJohn
- **Frogs:** [738078](https://freesound.org/people/JanRou/sounds/738078/) by JanRou, [17970](https://freesound.org/people/reinsamba/sounds/17970/) by reinsamba, [237499](https://freesound.org/people/klankbeeld/sounds/237499/) by klankbeeld, [117080](https://freesound.org/people/dobroide/sounds/117080/) by dobroide, [91543](https://freesound.org/people/Benboncan/sounds/91543/) by Benboncan
- **Cuckoo:** [855951](https://freesound.org/people/Nordliecht/sounds/855951/) by Nordliecht, [234921](https://freesound.org/people/RTB45/sounds/234921/) by RTB45, [36865](https://freesound.org/people/reinsamba/sounds/36865/) by reinsamba, [72699](https://freesound.org/people/Benboncan/sounds/72699/) by Benboncan, [352125](https://freesound.org/people/YleArkisto/sounds/352125/) by YleArkisto
- **Wood pigeon:** [556323](https://freesound.org/people/Garuda1982/sounds/556323/) by Garuda1982, [20472](https://freesound.org/people/acclivity/sounds/20472/) by acclivity, [319512](https://freesound.org/people/squashy555/sounds/319512/) by squashy555, [613924](https://freesound.org/people/klankbeeld/sounds/613924/) by klankbeeld, [816581](https://freesound.org/people/naturenotesuk/sounds/816581/) by naturenotesuk
- **Raven:** [790261](https://freesound.org/people/EcosuMaia/sounds/790261/) by EcosuMaia, [94382](https://freesound.org/people/reinsamba/sounds/94382/) by reinsamba, [219599](https://freesound.org/people/filmmt/sounds/219599/) by filmmt, [170654](https://freesound.org/people/Raveler1/sounds/170654/) by Raveler1
- **Gulls:** [818829](https://freesound.org/people/Sandy-Ogilvie/sounds/818829/) by Sandy-Ogilvie, [38956](https://freesound.org/people/acclivity/sounds/38956/) by acclivity, [73497](https://freesound.org/people/nigelcoop/sounds/73497/) by nigelcoop, [538015](https://freesound.org/people/Canardo55/sounds/538015/) and [538016](https://freesound.org/people/Canardo55/sounds/538016/) by Canardo55
- **Midwife toads:** [13543](https://freesound.org/people/acclivity/sounds/13543/) by acclivity, [157811](https://freesound.org/people/chrisfurby/sounds/157811/) by chrisfurby, [476056](https://freesound.org/people/dobroide/sounds/476056/) by dobroide
- **Cow bells:** [828467](https://freesound.org/people/iainmccurdy/sounds/828467/) by iainmccurdy, [320677](https://freesound.org/people/aUREa/sounds/320677/) by aUREa, [363107](https://freesound.org/people/TheWoodlandNomad/sounds/363107/) by TheWoodlandNomad, [700525](https://freesound.org/people/bruno.auzet/sounds/700525/) by bruno.auzet
- **Bumblebee:** [96178](https://freesound.org/people/reinsamba/sounds/96178/) by reinsamba, [525078](https://freesound.org/people/ARCHIVES84/sounds/525078/) by ARCHIVES84, [195827](https://freesound.org/people/borgpont/sounds/195827/) by borgpont, [49804](https://freesound.org/people/Angel_Perez_Grandi/sounds/49804/) by Angel_Perez_Grandi, [466795](https://freesound.org/people/Breviceps/sounds/466795/) by Breviceps
- **Whales:** [321497](https://freesound.org/people/listeningtowhales/sounds/321497/), [322000](https://freesound.org/people/listeningtowhales/sounds/322000/), [321386](https://freesound.org/people/listeningtowhales/sounds/321386/), [324386](https://freesound.org/people/listeningtowhales/sounds/324386/), [323048](https://freesound.org/people/listeningtowhales/sounds/323048/), [326532](https://freesound.org/people/listeningtowhales/sounds/326532/) and [325289](https://freesound.org/people/listeningtowhales/sounds/325289/) by listeningtowhales, [448984](https://freesound.org/people/MBARI_MARS/sounds/448984/) by MBARI_MARS
- **Loon:** [432603](https://freesound.org/people/nicStage/sounds/432603/), [432604](https://freesound.org/people/nicStage/sounds/432604/) and [432605](https://freesound.org/people/nicStage/sounds/432605/) by nicStage, [120325](https://freesound.org/people/laurent/sounds/120325/) by laurent
- **Tawny owl:** [202917](https://freesound.org/people/sean.townsend/sounds/202917/) by sean.townsend, [745208](https://freesound.org/people/Patrick_Corra/sounds/745208/) by Patrick_Corra, [59517](https://freesound.org/people/Sparrer/sounds/59517/) by Sparrer, [116663](https://freesound.org/people/Benboncan/sounds/116663/) by Benboncan
- **Wolves:** [500646](https://freesound.org/people/betchkal/sounds/500646/) by betchkal, [762242](https://freesound.org/people/Sacha.Julien/sounds/762242/) by Sacha.Julien, [253087](https://freesound.org/people/YleArkisto/sounds/253087/) by YleArkisto, [143568](https://freesound.org/people/ondrosik/sounds/143568/) by ondrosik, [158780](https://freesound.org/people/Paresh/sounds/158780/) by Paresh
- **Red deer:** [757773](https://freesound.org/people/naturenotesuk/sounds/757773/) by naturenotesuk, [776204](https://freesound.org/people/Robert.Crosley/sounds/776204/) by Robert.Crosley, [104609](https://freesound.org/people/dobroide/sounds/104609/) and [104656](https://freesound.org/people/dobroide/sounds/104656/) by dobroide, [826421](https://freesound.org/people/Sadiquecat/sounds/826421/) by Sadiquecat
- **Grey seals:** [740052](https://freesound.org/people/naturenotesuk/sounds/740052/) by naturenotesuk, [862151](https://freesound.org/people/Sandy-Ogilvie/sounds/862151/) by Sandy-Ogilvie, [638047](https://freesound.org/people/macpanda/sounds/638047/) by macpanda
- **Brook:** [620566](https://freesound.org/people/nlux/sounds/620566/) by nlux, [488324](https://freesound.org/people/Irolan/sounds/488324/) by Irolan, [559955](https://freesound.org/people/Cinetony/sounds/559955/) by Cinetony, [833140](https://freesound.org/people/gregwht/sounds/833140/) by gregwht, [826598](https://freesound.org/people/pepasystem/sounds/826598/) by pepasystem, [697496](https://freesound.org/people/Geoff-Bremner-Audio/sounds/697496/) by Geoff-Bremner-Audio, [184191](https://freesound.org/people/thorvandahl/sounds/184191/) by thorvandahl, [833315](https://freesound.org/people/George_Papargyris/sounds/833315/) by George_Papargyris
- **Campfire:** [681366](https://freesound.org/people/SKrafft/sounds/681366/) by SKrafft, [695769](https://freesound.org/people/RyanKingArt/sounds/695769/) by RyanKingArt, [40699](https://freesound.org/people/Spandau/sounds/40699/) by Spandau, [790754](https://freesound.org/people/JWS24/sounds/790754/) by JWS24, [721816](https://freesound.org/people/ghosting11/sounds/721816/) by ghosting11, [714776](https://freesound.org/people/KVV_Audio/sounds/714776/) by KVV_Audio, [548142](https://freesound.org/people/europa143/sounds/548142/) by europa143

From iNaturalist:

- **Blackbirds:** [127044](https://www.inaturalist.org/observations/55192031) by damiano_oldoni, [167908](https://www.inaturalist.org/observations/70399936) by francescocecere
- **Great tit:** [1037758](https://www.inaturalist.org/observations/215676787), [1861119](https://www.inaturalist.org/observations/350050256), [1807123](https://www.inaturalist.org/observations/343103885) and [1303259](https://www.inaturalist.org/observations/261107556) by gianni_del_bufalo, [72902](https://www.inaturalist.org/observations/42838777) by rowan_m, [191840](https://www.inaturalist.org/observations/74678142) by susan_marley, [352122](https://www.inaturalist.org/observations/105907842) by bemma, [399591](https://www.inaturalist.org/observations/112186253) by maria_pribylova, [943719](https://www.inaturalist.org/observations/204380005) by solokultas, [1790434](https://www.inaturalist.org/observations/341157869) by andrew_skotnicki
- **Chaffinch:** [1081674](https://www.inaturalist.org/observations/221067206) by noncorpum, [501078](https://www.inaturalist.org/observations/126596464) by andrew_skotnicki, [695617](https://www.inaturalist.org/observations/161447082) by oakleafe, [1822263](https://www.inaturalist.org/observations/345067986) by slaven_kljucanin, [60710](https://www.inaturalist.org/observations/39743500) by svendhansen, [1460177](https://www.inaturalist.org/observations/280853667) by vladimir_fuka
- **Song thrush:** [976904](https://www.inaturalist.org/observations/208478153) by solokultas, [265259](https://www.inaturalist.org/observations/85127017) by wildhamandpetersham, [854841](https://www.inaturalist.org/observations/192840294) by spiphany, [106908](https://www.inaturalist.org/observations/49488669) by tbachrach, [927661](https://www.inaturalist.org/observations/202333544) by biocelt, [1717560](https://www.inaturalist.org/observations/330961554) by sharpsparks
- **Chiffchaff:** [72900](https://www.inaturalist.org/observations/42838775) by rowan_m, [934687](https://www.inaturalist.org/observations/203140676) by vladimir_fuka, [1807472](https://www.inaturalist.org/observations/343151164) by luckilucki, [423728](https://www.inaturalist.org/observations/115178125) by tkoffel, [195250](https://www.inaturalist.org/observations/75238183) by susan_marley, [1054665](https://www.inaturalist.org/observations/217714079) by migru
- **Golden oriole:** [440760](https://www.inaturalist.org/observations/117300118) by yvesbas, [485567](https://www.inaturalist.org/observations/123944148) by sastreo, [104845](https://www.inaturalist.org/observations/49001635) by fittinger, [1575365](https://www.inaturalist.org/observations/290624706) by alex2608h, [239875](https://www.inaturalist.org/observations/80944992) by sylvester_k, [702482](https://www.inaturalist.org/observations/162337511) by igor117, [1887271](https://www.inaturalist.org/observations/353469111) by davidclp
- **Swifts:** [739862](https://www.inaturalist.org/observations/167591704) by francesco_001, [419335](https://www.inaturalist.org/observations/114588956) by margherita_bg, [742491](https://www.inaturalist.org/observations/167960192) by gijsroaming, [749679](https://www.inaturalist.org/observations/169151159) by botaflo, [1882412](https://www.inaturalist.org/observations/352920962) by alejanroza, [537228](https://www.inaturalist.org/observations/135420567) by corehope
- **Cranes:** [1839463](https://www.inaturalist.org/observations/347245636) by andrejus, [215734](https://www.inaturalist.org/observations/78031894) by radoslawpuchalka, [2218141](https://www.inaturalist.org/observations/412559670) by theworldofpaolo, [1842258](https://www.inaturalist.org/observations/347594116) by spiphany, [2202031](https://www.inaturalist.org/observations/409427806) by o-12, [1307958](https://www.inaturalist.org/observations/261832242) by donalddavesne
- **Curlew:** [1698326](https://www.inaturalist.org/observations/327364884) by yvesbas, [189333](https://www.inaturalist.org/observations/74245668) and [752780](https://www.inaturalist.org/observations/169727548) by christoph_moning, [1731737](https://www.inaturalist.org/observations/333314789) by u101125, [1672835](https://www.inaturalist.org/observations/322035226) by doviende, [2167346](https://www.inaturalist.org/observations/402270845) by hamsambly
- **Nightjar:** [721971](https://www.inaturalist.org/observations/165042611) by olliedavis, [195378](https://www.inaturalist.org/observations/75256106) by genghisattenborough, [476331](https://www.inaturalist.org/observations/122464223) by beetle23, [1508965](https://www.inaturalist.org/observations/287391472) by vasquez, [2042059](https://www.inaturalist.org/observations/375181997) by fredeenrich, [574364](https://www.inaturalist.org/observations/144676229) by a_emmerson
- **Nightingale:** [724113](https://www.inaturalist.org/observations/165348546) by vlasta_loya, [1378870](https://www.inaturalist.org/observations/270979145) by gianni_del_bufalo, [1380514](https://www.inaturalist.org/observations/271199684) by alexis_orion, [653248](https://www.inaturalist.org/observations/156192732) by francescocecere, [1427565](https://www.inaturalist.org/observations/276913877) by pavel100, [1511232](https://www.inaturalist.org/observations/287707071) by v_nebenfuehr
- **Robin:** [1771172](https://www.inaturalist.org/observations/339203221), [1731822](https://www.inaturalist.org/observations/333336223) and [1722280](https://www.inaturalist.org/observations/331722185) by andrew_skotnicki, [375771](https://www.inaturalist.org/observations/109134257) by tatiana_efremova, [1854675](https://www.inaturalist.org/observations/349234165) by uusijani, [172446](https://www.inaturalist.org/observations/71239350) by christoph_moning, [858972](https://www.inaturalist.org/observations/193719175) by oakleafe, [2185922](https://www.inaturalist.org/observations/406105906) by gianni_del_bufalo
- **Wren:** [459748](https://www.inaturalist.org/observations/119985769) by hodgeling, [411110](https://www.inaturalist.org/observations/113686477) and [1823569](https://www.inaturalist.org/observations/345243664) by andrew_skotnicki, [1878624](https://www.inaturalist.org/observations/352487855) by eyorksmac, [183455](https://www.inaturalist.org/observations/73229859) by susan_marley, [1018793](https://www.inaturalist.org/observations/213625290) by bessiebo
- **Skylark:** [267729](https://www.inaturalist.org/observations/85585278) by thomas_ellmauer, [965296](https://www.inaturalist.org/observations/206925099) by ahabo, [1496154](https://www.inaturalist.org/observations/285593832) by sadyfox, [1516339](https://www.inaturalist.org/observations/288437146) by jeremybarker, [1029987](https://www.inaturalist.org/observations/214843364) by palakpari, [2034416](https://www.inaturalist.org/observations/373871065) by ade2023
- **Red deer:** [548017](https://www.inaturalist.org/observations/138361274) by andrew_skotnicki, [1645759](https://www.inaturalist.org/observations/316061376) by jo-s, [1202696](https://www.inaturalist.org/observations/242145891) by ddutrey
- **Grey seals:** [1285833](https://www.inaturalist.org/observations/258494470) and [1285834](https://www.inaturalist.org/observations/258494470) by valentinmoser, [2151576](https://www.inaturalist.org/observations/398513890) by scaup, [1200282](https://www.inaturalist.org/observations/241559793) by dhgadd, [2112017](https://www.inaturalist.org/observations/376463207) by gussoni

</details>
