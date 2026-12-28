# Nature sounds

A web app that generates endless wind, waves, rain and animal sounds in your browser: [hummat.github.io/nature-sounds](https://hummat.github.io/nature-sounds/)

Wind, waves and rain are random noise, shaped into gusts, breaking waves and single drops. Crickets, blackbirds and the owl are simple gliding tones. Field recordings served as reference for the frequencies, how they change over time and how often a wave breaks or a bird sings. The page contains the resulting numbers, but none of the audio, and it never loops.

Mix the sounds with the sliders, or let the app pick a random mix. After your first visit the page also works offline, and you can save a mix as an audio file of up to an hour.

## Build

You need [Node.js](https://nodejs.org), nothing else.

```bash
node build.mjs
```

Then open `site/index.html`. A push to `main` publishes the same folder.

| File | Content |
| --- | --- |
| `engine.js` | the sound itself |
| `model.json` | measured frequencies and timing of wind, waves and rain |
| `page.html` | controls and player |
| `recorder.js` | saves a mix as Ogg Opus (or WAV if your browser can't encode Opus) |
| `sw.js` | offline use |
| `analyse.py` | recreates `model.json` from a folder of recordings named `<freesound id>.mp3` |
| `measure_animals.py` | downloads the animal recordings and prints pitch, length and rhythm of their calls |

## References

All recordings are from [Freesound](https://freesound.org):

- **Wind:** [672714](https://freesound.org/people/Philip_Goddard/sounds/672714/) by Philip_Goddard, [84735](https://freesound.org/people/dobroide/sounds/84735/) by dobroide, [503237](https://freesound.org/people/jgrzinich/sounds/503237/) by jgrzinich
- **Waves:** [705548](https://freesound.org/people/yiorgis/sounds/705548/) by yiorgis, [197714](https://freesound.org/people/tim.kahn/sounds/197714/) by tim.kahn, [510236](https://freesound.org/people/felix.blume/sounds/510236/) by felix.blume
- **Rain:** [169031](https://freesound.org/people/tim.kahn/sounds/169031/) by tim.kahn, [416227](https://freesound.org/people/rasunter255/sounds/416227/) by rasunter255, [825592](https://freesound.org/people/akelley6/sounds/825592/) by akelley6
- **Crickets:** [253447](https://freesound.org/people/Otterbahn/sounds/253447/) by Otterbahn, [853972](https://freesound.org/people/fran_marenco/sounds/853972/) by fran_marenco, [568820](https://freesound.org/people/TRP/sounds/568820/) by TRP
- **Blackbirds:** [393517](https://freesound.org/people/Kinoton/sounds/393517/) by Kinoton, [811988](https://freesound.org/people/richwise/sounds/811988/) by richwise, [98741](https://freesound.org/people/reinsamba/sounds/98741/) by reinsamba, [725332](https://freesound.org/people/Sacha.Julien/sounds/725332/) by Sacha.Julien
- **Tawny owl:** [202917](https://freesound.org/people/sean.townsend/sounds/202917/) by sean.townsend, [745208](https://freesound.org/people/Patrick_Corra/sounds/745208/) by Patrick_Corra
