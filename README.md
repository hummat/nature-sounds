# Nature sounds

**[Listen here](https://hummat.github.io/nature-sounds/)**: endless wind, waves, rain, thunder and animals, generated live in your browser.

![A long row of conifers mirrored in a still lake, shaped like a sound wave](thumbnail.webp)

## Why?

I find listening to nature very relaxing and enjoyable, but often there's no nature around, or it isn't making the sounds I want. Sure, there are recordings, but those are like canned food: useful, but a bit repetitive and bland.

As it turns out, you can take recorded sounds apart into their frequencies and build them up again with some random variation. The result sounds similar, never repeats and can be changed to your taste. More wind? Fewer crickets? A lower owl? There's a slider for that.

## How does it work?

**Wind, waves and rain** are basically noise. What turns noise into wind is how loud each frequency is and how that changes over time, and both can be measured in real recordings (listed [below](#references)). The app draws new random numbers about 86 times per second, gives each frequency a loudness based on those measurements and turns the result into sound. Gusts, single waves and raindrops come at random times and strengths, so there is no loop. Rain can also fall on leaves, a tent, a roof or a sheet of metal, which all answer a drop differently: a tent thuds, metal rings for a moment.

**Animals** need a different approach, because shaped noise doesn't get you a blackbird. For them, the pitch, length and rhythm of real calls were measured, and the app builds new calls from simple tones and a bit of noise for breath and friction: gliding whistles for the birds (the cuckoo needs only two), knocks for the woodpecker, a fast rattle for the frogs. Some are lower than in reality (on purpose), since high sounds get annoying quickly.

**Thunder** starts with the lightning. The app draws a random, crooked channel a few kilometres long and lets every piece of it bang at the same moment. The bangs only decide how loud the thunder is at any time (played one by one, they sounded like an overloaded microphone), the sound itself is noise again, plus a tone around 50 Hz that wanders up and down. The sound of the far pieces takes longer to reach you and loses its high tones on the way, so a flash nearby cracks while a distant one only rumbles (for up to half a minute). You also see the same channel light up on the page, and the thunder follows after about three seconds per kilometre.

**The landscape** shows what you hear. Every ridge is one sound with low tones on the left and high tones on the right, the trees on the shore are the finished mix, and the lake holds the last half minute.

**Random mixes** come in two flavours. "Fully random" throws any sounds together. "Realistic" makes up a place, a time of day and the weather, then works out what you would hear: strong wind makes the waves break, blackbirds sing most at dawn and in light rain, and thunderstorms come up from far away, bring gusts and heavy rain and silence the animals until they have passed. These rules are simplified and partly guesswork, though.

None of the recorded audio is in the app, only numbers measured from it. Everything runs on your device.

## Usage

- Start with one of the presets, like "Evening lake" or "Summer storm".
- Click on the landscape to start and stop.
- Set the sliders yourself or press "Random mix". Only ticked settings change, and moving a slider unticks it.
- Thunder and lightning have their own sliders, so you can have one without the other. Distance, strength and number of flashes decide what kind of storm it is.
- Switch off wind, waves, rain, storm or animals as a whole with the button next to the name.
- Let the mix change on its own, either in steps or continuously, at the speed you like.
- Save up to an hour as an audio file. If the mix is set to change, the recording changes too.
- After your first visit, the page also works offline.

## Build

You need [Node.js](https://nodejs.org), nothing else.

```bash
node build.mjs
```

Then open `site/index.html`. A push to `main` publishes the same folder.

| File | Content |
| --- | --- |
| `engine.js` | the sound itself |
| `mixer.js` | random mixes, weather rules and changes over time |
| `model.json` | measured frequencies and timing of wind, waves and rain |
| `player.js` | computes the sound ahead of time in the background, so that slow phones don't stutter |
| `presets.js` | the presets |
| `page.html`, `style.css`, `app.js` | the page and its controls |
| `view.js` | the landscape |
| `profiles.json` | typical loudness of each sound per pitch, shown before you press play; `node profiles.mjs` recreates it |
| `font.woff2` | [National Park](https://github.com/google/fonts/tree/main/ofl/nationalpark), under the license in `font-license.txt` |
| `recorder.js` | saves a mix as Ogg Opus (or WAV if your browser can't encode Opus) |
| `sw.js` | offline use |
| `analyse.py` | recreates `model.json` from a folder of recordings named `<freesound id>.mp3` |
| `measure_animals.py` | downloads the animal recordings and prints pitch, length and rhythm of their calls |
| `measure_rain.py` | does the same for single drops on leaves, tents, roofs and metal |
| `measure_thunder.py` | does the same for near and distant thunder |

## References

All recordings are from [Freesound](https://freesound.org):

- **Wind:** [672714](https://freesound.org/people/Philip_Goddard/sounds/672714/) by Philip_Goddard, [84735](https://freesound.org/people/dobroide/sounds/84735/) by dobroide, [503237](https://freesound.org/people/jgrzinich/sounds/503237/) by jgrzinich
- **Waves:** [705548](https://freesound.org/people/yiorgis/sounds/705548/) by yiorgis, [197714](https://freesound.org/people/tim.kahn/sounds/197714/) by tim.kahn, [510236](https://freesound.org/people/felix.blume/sounds/510236/) by felix.blume
- **Rain:** [169031](https://freesound.org/people/tim.kahn/sounds/169031/) by tim.kahn, [416227](https://freesound.org/people/rasunter255/sounds/416227/) by rasunter255, [825592](https://freesound.org/people/akelley6/sounds/825592/) by akelley6
- **Rain on leaves:** [28283](https://freesound.org/people/acclivity/sounds/28283/) by acclivity, [678435](https://freesound.org/people/Borgory/sounds/678435/) by Borgory, [715698](https://freesound.org/people/TRP/sounds/715698/) by TRP
- **Rain on a tent:** [251233](https://freesound.org/people/pulswelle/sounds/251233/) by pulswelle, [462850](https://freesound.org/people/Eelke/sounds/462850/) by Eelke, [457594](https://freesound.org/people/dr19/sounds/457594/) by dr19
- **Rain on a roof:** [466241](https://freesound.org/people/richwise/sounds/466241/) by richwise, [107187](https://freesound.org/people/shawnjamesseymour/sounds/107187/) by shawnjamesseymour, [475468](https://freesound.org/people/o_ciz/sounds/475468/) by o_ciz
- **Rain on metal:** [23087](https://freesound.org/people/digifishmusic/sounds/23087/) by digifishmusic, [611424](https://freesound.org/people/cocaine/sounds/611424/) by cocaine, [771981](https://freesound.org/people/Sassaby/sounds/771981/) by Sassaby
- **Near thunder:** [840628](https://freesound.org/people/loganzsound/sounds/840628/) by loganzsound, [534023](https://freesound.org/people/Fission9/sounds/534023/) by Fission9, [574412](https://freesound.org/people/TRP/sounds/574412/) by TRP, [39885](https://freesound.org/people/csengeri/sounds/39885/) by csengeri, [243614](https://freesound.org/people/foad/sounds/243614/) by foad
- **Distant thunder:** [855569](https://freesound.org/people/Shuhmi/sounds/855569/) by Shuhmi, [858322](https://freesound.org/people/Robo9418/sounds/858322/) by Robo9418, [574386](https://freesound.org/people/TRP/sounds/574386/) by TRP, [352574](https://freesound.org/people/dobroide/sounds/352574/) by dobroide, [367702](https://freesound.org/people/BlueDelta/sounds/367702/) by BlueDelta
- **Crickets:** [253447](https://freesound.org/people/Otterbahn/sounds/253447/) by Otterbahn, [853972](https://freesound.org/people/fran_marenco/sounds/853972/) by fran_marenco, [568820](https://freesound.org/people/TRP/sounds/568820/) by TRP
- **Blackbirds:** [393517](https://freesound.org/people/Kinoton/sounds/393517/) by Kinoton, [811988](https://freesound.org/people/richwise/sounds/811988/) by richwise, [98741](https://freesound.org/people/reinsamba/sounds/98741/) by reinsamba, [725332](https://freesound.org/people/Sacha.Julien/sounds/725332/) by Sacha.Julien
- **Woodpeckers:** [556136](https://freesound.org/people/Walking.With.Microphones/sounds/556136/) by Walking.With.Microphones, [428146](https://freesound.org/people/naturenotesuk/sounds/428146/) by naturenotesuk
- **Frogs:** [738078](https://freesound.org/people/JanRou/sounds/738078/) by JanRou, [17970](https://freesound.org/people/reinsamba/sounds/17970/) by reinsamba
- **Cuckoo:** [855951](https://freesound.org/people/Nordliecht/sounds/855951/) by Nordliecht, [234921](https://freesound.org/people/RTB45/sounds/234921/) by RTB45
- **Wood pigeon:** [20472](https://freesound.org/people/acclivity/sounds/20472/) by acclivity, [319512](https://freesound.org/people/squashy555/sounds/319512/) by squashy555
- **Loon:** [432603](https://freesound.org/people/nicStage/sounds/432603/) by nicStage, [120325](https://freesound.org/people/laurent/sounds/120325/) by laurent
- **Tawny owl:** [202917](https://freesound.org/people/sean.townsend/sounds/202917/) by sean.townsend, [745208](https://freesound.org/people/Patrick_Corra/sounds/745208/) by Patrick_Corra
- **Wolves:** [500646](https://freesound.org/people/betchkal/sounds/500646/) by betchkal, [762242](https://freesound.org/people/Sacha.Julien/sounds/762242/) by Sacha.Julien
