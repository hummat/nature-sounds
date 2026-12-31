// Chooses the settings of the engine: random mixes, on demand or on their own, with or without weather rules.
const near = (lo, hi) => lo + ((hi - lo) * (Math.random() + Math.random())) / 2; // mostly near the middle
const chance = (p) => Math.random() < p;
/** Pick a key of `weights`, in proportion to its weight. */
function pick(weights) {
  let at = Math.random() * Object.values(weights).reduce((sum, w) => sum + w, 0);
  return Object.keys(weights).find((key) => (at -= weights[key]) < 0) ?? Object.keys(weights)[0];
}
const blend = (a, b, t) => Object.fromEntries(Object.keys(b).map((key) => [key, a[key] + (b[key] - a[key]) * t]));
/** 0 below `lo`, 1 above `hi`. */
const above = (x, lo, hi) => smoothstep(clamp((x - lo) / (hi - lo), 0, 1));
/** 1 at the hour `time`, fading over `width` hours on both sides, around the clock. */
const around = (hour, time, width) => Math.exp(-(((((hour - time + 36) % 24) - 12) / width) ** 2));

/** Any sounds together: one leads, others may join more quietly. Only harsh and extreme settings are avoided. */
function anyMix(free) {
  const mix = Object.fromEntries(Object.values(LAYERS).flat().map((layer) => [layer, 0]));
  const favour = { original: 2, open: 1, mountain: 0.8, forest: 1, drops: 3, distant: 1, plinks: 0.3, heavy: 0.3, leaves: 2, tent: 2, roof: 2, metal: 1, car: 1, window: 1, street: 1 };
  const groups = {};
  const winds = LAYERS.wind.filter((layer) => layer !== "creak"), choices = { ...LAYERS, wind: winds }; // creaking wood is no wind of its own
  for (const [group, weight] of [["wind", 3], ["waves", 3], ["rain", 3]]) if (choices[group].some((layer) => free.has(layer))) groups[group] = weight;
  const add = (level) => {
    const group = pick(groups), layers = Object.fromEntries(choices[group].filter((layer) => free.has(layer)).map((layer) => [layer, favour[layer] ?? 1]));
    delete groups[group];
    for (let share = 1; Object.keys(layers).length && (share === 1 || chance(0.45)); share = near(0.15, 0.7)) {
      const layer = pick(layers);
      mix[layer] = level * share;
      delete layers[layer];
    }
  };
  const only = !Object.keys(groups).length && LAYERS.animals.filter((animal) => free.has(animal));
  if (Object.keys(groups).length) add(near(0.55, 0.9));
  if (Object.keys(groups).length && chance(0.55)) add(near(0.2, 0.6));
  if (Object.keys(groups).length && chance(0.15)) add(near(0.1, 0.3));
  // about one animal per mix, however many there are to choose from
  for (const animal of LAYERS.animals) if (chance(0.975 / LAYERS.animals.length)) mix[animal] = near(0.15, 0.5);
  if (only.length) mix[only[Math.floor(Math.random() * only.length)]] = near(0.3, 0.6);
  const alone = only && !only.length;
  if (free.has("brook") && chance(0.12)) mix.brook = near(0.3, 0.6);
  if (free.has("creak") && chance(0.1)) mix.creak = near(0.3, 0.6);
  if (free.has("campfire") && chance(0.12) && !LAYERS.rain.some((layer) => mix[layer])) mix.campfire = near(0.3, 0.6);
  if (alone || chance(0.2)) mix.thunder = near(0.35, 0.75);
  const lightning = mix.thunder && near(0.4, 1);
  return { ...mix, lightning, walls: 0, strikes: near(-1, 1.6), distance: near(0, 4), power: near(0.2, 0.9), bangs: chance(0.25) ? near(0.1, 0.6) : 0, strength: near(0.1, 0.45), swing: near(1, 1.9), pace: near(-0.8, 0.8), spacing: near(5, 11), hoot: near(-9, 0), brightness: near(-0.65, 0.1), width: near(0.8, 1) };
}

/** Weather at some place and time, following on from `last` or unrelated to it. Everything runs from 0 to 1, except `hour`. */
function weather(last) {
  const warm = last ? 0.7 * last.warm + 0.3 * Math.random() : near(0.1, 1);
  // a thunderstorm comes up from far away, passes and leaves again; `distance` as a power of two in km
  let storm = 0, distance = FAR, coming = true;
  if (last?.storm) {
    coming = last.coming && last.distance > 1.2;
    distance = last.distance + (coming ? -1 : 1) * uniform(0.8, 1.9);
    if (distance < FAR) storm = clamp(last.storm + near(-0.2, 0.2), 0.3, 1);
    distance = clamp(distance, -0.7, FAR);
  } else if (chance(0.12 + 0.2 * warm)) {
    storm = near(0.3, 1);
    if (!last) { coming = chance(0.5); distance = uniform(-0.5, 3.8); }
  }
  const place = last && chance(0.65) ? PLACES.find((name) => last[name] === 1) : pick({ coast: 3, forest: 3, mountain: 2, pond: 2.5, city: 2 });
  const breeze = near(0, 1) ** 1.4; // more often calm than not
  const wind = Math.max(last ? 0.4 * last.wind + 0.6 * breeze : breeze, gusts({ storm, distance }));
  const raining = chance(!last ? 0.35 : last.rain ? 0.55 : 0.25);
  const rain = Math.max(raining ? clamp(near(0.05, 0.75) + 0.4 * (wind - 0.4), 0.08, 1) : 0, downpour({ storm, distance })); // storms bring the heavy rain
  // out in the open, or listening from below something; nobody camps in the city, there it is an open window or the attic
  const shelter = last && last[place] === 1 ? SHELTERS.find((name) => last[name] === 1) : pick(place === "city" ? { open: 4, roof: 1, metal: 1 } : { open: 3, tent: 2, roof: 2, metal: 1 });
  // the time of year, 0 at New Year, mostly spring and summer; it only counts up, and decides which birds are around
  const season = last ? last.season + uniform(0.004, 0.012) : chance(0.8) ? uniform(2.5, 7.5) / 12 : Math.random();
  const visits = (p) => (chance(p) ? 1 : 0);
  return {
    ...Object.fromEntries(PLACES.map((name) => [name, name === place ? 1 : 0])),
    ...Object.fromEntries(SHELTERS.map((name) => [name, name === shelter ? 1 : 0])),
    wind, rain, storm, distance, coming, warm, season,
    hour: last ? last.hour + uniform(2, 4) : chance(0.6) ? uniform(18, 30) : uniform(5, 18), // most animals call between dusk and dawn
    sea: last ? 0.5 * (last.wind + wind) : clamp(wind + near(-0.2, 0.2), 0, 1), // waves build up and calm down later than the wind
    wet: Math.max(rain, last ? 0.8 * last.rain : chance(0.3) ? near(0.3, 0.8) : 0), // it stays wet for a while after rain
    crickets: visits(0.85), frogs: visits(0.8), wolves: visits(0.35), toads: visits(0.45), cowbells: visits(0.45), bees: visits(0.45),
    whales: 0, // nobody hears them above the water
    bellied: visits(0.45),
    seals: visits(inSeason([[9, 2]], season) ? 0.8 : 0.35), // grey seals gather ashore to pup and moult in autumn and winter
    car: visits(0.6), brook: visits(0.45), campfire: visits(0.3), creak: visits(0.5), // not every wood has two trees that rub
    hoot: near(-9, 0), swing: near(1.1, 1.8), tone: near(-0.15, 0.1), width: near(0.85, 1),
  };
}
const FAR = 4.4; // about 21 km, the limit of hearing
/** Wind and rain that a thunderstorm brings along; the gusts arrive before the rain. */
const gusts = ({ storm, distance }) => 0.8 * storm * (1 - above(distance, 1.2, 3.2));
const downpour = ({ storm, distance }) => (0.4 + 0.55 * storm) * above(storm, 0, 0.3) * (1 - above(distance, 0.8, 2.6));
const PLACES = ["coast", "forest", "mountain", "pond", "city"], SHELTERS = ["open", "tent", "roof", "metal"];
/** Where and at what hour each animal is sure to call, and for birds in which month. */
const HOMES = {
  blackbirds: ["forest", 6, 5], cuckoo: ["forest", 8, 5], pigeon: ["forest", 9, 5], woodpecker: ["forest", 8, 4], loon: ["pond", 21, 5],
  owl: ["forest", 24, 3], crickets: ["pond", 23], frogs: ["pond", 22], wolves: ["mountain", 25],
  raven: ["mountain", 10, 2], gulls: ["coast", 10, 6], toads: ["pond", 23], cowbells: ["mountain", 14], bees: ["pond", 14], whales: ["coast", 12],
  greattit: ["forest", 7, 4], chaffinch: ["forest", 7, 5], thrush: ["forest", 6, 5], chiffchaff: ["forest", 7, 4], oriole: ["pond", 7, 6],
  swift: ["coast", 19, 6], crane: ["pond", 8, 3], curlew: ["pond", 7, 4], nightjar: ["forest", 23, 6],
  nightingale: ["pond", 1, 5], robin: ["forest", 7, 4], wren: ["forest", 7, 4], skylark: ["coast", 10, 5],
  seals: ["coast", 8],
  bellied: ["pond", 22], snipe: ["pond", 20, 4], stork: ["pond", 12, 6],
  dove: ["city", 8, 5], blackcap: ["forest", 7, 5], sparrows: ["city", 9, 5], jackdaws: ["city", 18, 10],
  bittern: ["pond", 5, 5], eagleowl: ["mountain", 20, 2], hoopoe: ["pond", 9, 5], geese: ["pond", 17, 10],
};
/**
 * The months in which the other animals call, first and last one, and the one of them to go to where an animal is sure to
 * call. Water frogs call from April to early July (Schneider 1996), the other seasons
 * are set by hand.
 */
const SEASONS = {
  crickets: { months: [[5, 9]], month: 6 }, frogs: { months: [[4, 7]], month: 5 }, toads: { months: [[3, 8]], month: 5 },
  bees: { months: [[3, 10]], month: 6 }, cowbells: { months: [[6, 9]], month: 7 },
  // fire-bellied toads call from April to August
  bellied: { months: [[4, 8]], month: 5 },
};

const SUNRISE = 6, SUNSET = 20;
/**
 * The day of a bird that sings by daylight: it starts `before` minutes ahead of sunrise, sings most until mid-morning,
 * then `day` as much and towards evening `dusk` as much, and stops `after` minutes past sunset.
 */
const daily = (before, day, dusk, after) => (h) => above(h, SUNRISE - before / 60, SUNRISE - before / 60 + 0.25)
  * (1 - above(h, SUNSET + after / 60 - 0.25, SUNSET + after / 60))
  * Math.max(1 - above(h, 7.5, 9.5), day, dusk * around(h, SUNSET - 0.5, 1.3));
/**
 * When and where each bird is heard in Central Europe (the loon is North American and stays out of the dawn chorus).
 * `level` in a mix: soft fluty voices lead, busy ones stay behind. `often`: chance to be there at a fitting place and
 * time. `months`: first and last one, `lull`: months in which it is half as vocal. `warm`: how warm it has to be. `rain`
 * and `wind`: what silences it.
 * When blackbird, song thrush, great tit, chaffinch and robin start before sunrise and stop after sunset follows the
 * mean times measured by Da Silva et al. (2015); those of the other birds are set by hand.
 * Season and time of day of bittern, eagle owl, hoopoe and greylag goose are set by hand.
 * Season and time of day of cuckoo, wood pigeon and curlew follow Kayser (1999), of the tawny owl Hansen (1952), of the
 * woodpecker's drumming the Lithuanian counts (Naturalit 2021), of the cranes Budka and Kokociński (2021), of the loon
 * Mennill (2014).
 */
const HABITS = {
  blackbirds: { level: 0.55, often: 0.8, months: [[2, 7]], place: { forest: 1, pond: 1, mountain: 0.4, city: 0.8 }, hours: daily(53, 0.5, 1, 19), rain: 0.5 },
  thrush: { level: 0.5, often: 0.7, months: [[3, 7]], place: { forest: 1, pond: 0.6, mountain: 0.2, city: 0.4 }, hours: daily(49, 0.3, 1, 28), rain: 0.9, warm: [0.05, 0.2] },
  cuckoo: { level: 0.5, often: 0.6, months: [[4, 6.3]], place: { forest: 1, pond: 0.7, mountain: 0.4, city: 0.05 }, hours: daily(50, 0.8, 0.5, 0), rain: 0.3 },
  greattit: { level: 0.3, often: 0.65, months: [[1, 6]], place: { forest: 1, pond: 0.7, mountain: 0.3, coast: 0.3, city: 0.8 }, hours: daily(31, 0.5, 0.2, -16), rain: 0.4 },
  chiffchaff: { level: 0.25, often: 0.5, months: [[3, 7]], place: { forest: 1, pond: 0.8, coast: 0.2, city: 0.3 }, hours: daily(25, 0.7, 0.3, -10), rain: 0.4 },
  chaffinch: { level: 0.3, often: 0.65, months: [[2, 7]], place: { forest: 1, pond: 0.5, mountain: 0.6, city: 0.5 }, hours: daily(10, 0.7, 0.3, -26), rain: 0.4 },
  pigeon: { level: 0.5, often: 0.55, months: [[12, 9]], place: { forest: 1, pond: 0.3, coast: 0.2, city: 0.7 }, hours: daily(-5, 0.8, 0.5, 0), rain: 0.7 },
  woodpecker: { level: 0.5, often: 0.65, months: [[1, 6]], place: { forest: 1, mountain: 0.5, pond: 0.4, city: 0.2 }, hours: daily(50, 0.15, 0, -120), rain: 0.3 },
  oriole: {
    level: 0.5, often: 0.4, months: [[5, 7]], place: { pond: 1, forest: 0.6, city: 0.1 }, rain: 0.3, warm: [0.35, 0.55],
    hours: (h) => Math.max(daily(60, 0.15, 0, 0)(h), 0.7 * around(h, 18.5, 1.3)),
  },
  crane: { level: 0.4, often: 0.35, months: [[2, 4], [10, 11]], place: { pond: 1, forest: 0.5, coast: 0.5, mountain: 0.3 }, hours: daily(30, 0.6, 0.8, 30), rain: 0.6, wind: [0.6, 0.95] },
  curlew: {
    level: 0.4, often: 0.45, months: [[3, 6]], place: { pond: 1, coast: 0.8, mountain: 0.2 }, rain: 0.4,
    hours: daily(60, 0.7, 1, 30),
  },
  swift: { // screaming parties, most before sunset
    level: 0.25, often: 0.6, months: [[5, 7]], place: { coast: 1, pond: 0.8, mountain: 0.5, forest: 0.3, city: 1 }, rain: 0.25, warm: [0.35, 0.55], wind: [0.6, 0.95],
    hours: (h) => above(h, 6, 7.5) * (1 - above(h, SUNSET, SUNSET + 0.5)) * Math.max(0.4, around(h, SUNSET - 1, 1.3)),
  },
  nightingale: { // in thickets near water, through the night and most of all before sunrise; from late April on
    level: 0.55, often: 0.7, months: [[4.6, 6]], place: { pond: 1, forest: 0.6, city: 0.3 }, rain: 0.5,
    hours: (h) => Math.max(above(h, SUNSET, SUNSET + 0.5), 1 - above(h, SUNRISE + 1, SUNRISE + 2.5), 0.15),
  },
  robin: { level: 0.35, often: 0.6, months: [[9, 6]], place: { forest: 1, pond: 0.5, mountain: 0.3, city: 0.6 }, hours: daily(60, 0.4, 1, 35), rain: 0.6 },
  wren: { level: 0.3, often: 0.55, months: [[9, 7]], place: { forest: 1, pond: 0.5, mountain: 0.3, coast: 0.2, city: 0.4 }, hours: daily(35, 0.6, 0.5, 0), rain: 0.6 },
  skylark: { level: 0.35, often: 0.75, months: [[2, 7]], place: { coast: 0.8, mountain: 0.7, pond: 0.5, city: 0.05 }, hours: daily(50, 1, 0.6, 0), rain: 0.35, wind: [0.5, 0.9] },
  nightjar: {
    level: 0.4, often: 0.6, months: [[5, 8]], place: { forest: 1, mountain: 0.3, coast: 0.3 }, rain: 0.25, warm: [0.45, 0.65],
    hours: (h) => Math.max(above(h, SUNSET + 0.6, SUNSET + 1), 1 - above(h, SUNRISE - 0.8, SUNRISE - 0.4)),
  },
  raven: { level: 0.4, often: 0.45, months: [[1, 12]], place: { mountain: 1, forest: 0.4, city: 0.1 }, hours: daily(0, 1, 0.5, -30), rain: 0.5 },
  gulls: { level: 0.35, often: 0.75, months: [[1, 12]], place: { coast: 1, city: 0.4 }, hours: daily(30, 1, 0.6, 0), rain: 0.6, wind: [0.7, 1] },
  loon: { // evenings and nights, gone before the first songbird starts
    level: 0.5, often: 0.55, months: [[4, 9]], place: { pond: 1 }, rain: 0.4,
    hours: (h) => Math.max(above(h, SUNSET - 1, SUNSET + 1), 1 - above(h, SUNRISE - 2, SUNRISE - 1.3)),
  },
  owl: { level: 0.5, often: 0.55, months: [[1, 12]], lull: [[6, 7]], place: { forest: 1, pond: 0.3, city: 0.2 }, hours: (h) => 1 - above(h, 5, 7) * (1 - above(h, 19, 21)), rain: 0.25 },
  // drumming over its marsh, most at dusk and after sunrise (hours and months set by hand)
  snipe: {
    level: 0.4, often: 0.45, months: [[4, 6]], place: { pond: 1, coast: 0.3, mountain: 0.2 }, rain: 0.4,
    hours: (h) => Math.max(around(h, SUNSET, 1.3), 0.6 * around(h, SUNRISE, 1)),
  },
  // on its nest by day, from arrival to the young flying (set by hand)
  stork: { level: 0.4, often: 0.4, months: [[3, 8]], place: { pond: 1, coast: 0.3, mountain: 0.1 }, hours: daily(0, 0.8, 0.8, 0), rain: 0.5 },
  // birds of towns and villages; their places, hours and months are set by hand
  dove: { level: 0.4, often: 0.5, months: [[3, 10]], place: { coast: 0.4, pond: 0.25, forest: 0.1, city: 1 }, hours: daily(20, 0.8, 0.7, 0), rain: 0.6 },
  blackcap: { level: 0.4, often: 0.6, months: [[4, 7]], place: { forest: 1, pond: 0.8, mountain: 0.4, coast: 0.3, city: 0.5 }, hours: daily(40, 0.7, 0.5, 0), rain: 0.5 },
  sparrows: { level: 0.3, often: 0.5, months: [[1, 12]], place: { coast: 0.5, pond: 0.3, mountain: 0.2, city: 1 }, hours: daily(0, 0.7, 0.9, -10), rain: 0.6 },
  jackdaws: { level: 0.35, often: 0.45, months: [[1, 12]], place: { coast: 0.4, pond: 0.3, mountain: 0.3, forest: 0.15, city: 0.9 }, hours: daily(20, 0.6, 1, 20), rain: 0.7, wind: [0.6, 0.95] },
  bittern: { // booms in spring, most around dawn, dusk and at night, now and then by day
    level: 0.45, often: 0.35, months: [[3, 6]], place: { pond: 1, coast: 0.2 }, rain: 0.5, wind: [0.4, 0.75],
    hours: (h) => Math.max(0.3, around(h, SUNRISE, 2), around(h, SUNSET + 0.5, 2), 1 - above(h, 3, 4)),
  },
  eagleowl: { // dusk, night and dawn, above all in autumn and late winter
    level: 0.45, often: 0.35, months: [[10, 3]], place: { mountain: 1, forest: 0.7 }, rain: 0.25,
    hours: (h) => 1 - above(h, 5.5, 7) * (1 - above(h, 17, 18.5)),
  },
  hoopoe: { level: 0.4, often: 0.4, months: [[4, 7]], place: { pond: 0.6, coast: 0.5, mountain: 0.3, forest: 0.3 }, hours: daily(-10, 0.6, 0.5, -30), rain: 0.3, warm: [0.4, 0.6] },
  geese: { level: 0.4, often: 0.35, months: [[2, 5], [8, 11]], place: { pond: 1, coast: 0.9, forest: 0.2, mountain: 0.1 }, hours: daily(30, 0.7, 1, 30), rain: 0.6, wind: [0.6, 0.95] },
};
/** 1 while the time of year `season` is within the months, with a short way in and out. */
const inSeason = (months, season) => Math.max(...months.map(([first, last]) => {
  const long = ((last - first + 12) % 12) + 1, into = ((((season % 1) * 12 - first + 1) % 12) + 12) % 12;
  return above(Math.min(into, long - into), -0.15, 0.15);
}));
/** How much bird `name` sings in weather `w`, from 0 to 1. */
function song(name, w) {
  const { months, lull, place, hours, rain, warm = [-1, 0], wind = [0.35, 0.8] } = HABITS[name];
  const calm = (1 - above(w.wind, ...wind)) * (1 - 0.9 * above(w.storm, 0, 0.3) * (1 - above(w.distance, 0.5, 3.5)));
  const season = inSeason(months, w.season) * (lull ? 1 - 0.5 * inSeason(lull, w.season) : 1);
  return calm * PLACES.reduce((sum, p) => sum + w[p] * (place[p] ?? 0), 0) * season * hours(((w.hour % 24) + 24) % 24)
    * above(w.warm, ...warm) * (1 - above(w.rain, 0.4 * rain, rain));
}
/**
 * Set which birds are there in weather `w`: a few species that sing then, mostly two to four and up to six at dawn.
 * Those of `last` tend to stay, `must` is there for sure, and only `free` ones are chosen; `held` others already sing.
 */
function flock(w, last, free, held, must) {
  const hour = ((w.hour % 24) + 24) % 24;
  let room = Number(pick(hour > SUNRISE - 1.2 && hour < SUNRISE + 2.5 ? { 3: 1, 4: 2, 5: 2, 6: 2 } : { 2: 2, 3: 3, 4: 2 })) - held;
  const there = {};
  // on the way from one mix to the next, the old and the new birds sing together, so only a few can be new
  let fresh = 6 - held;
  for (const [name, { often }] of Object.entries(HABITS)) {
    w[name] = 0;
    if (last?.[name]) fresh--;
    const likely = last?.[name] ? Math.min(1, 1.5 * often) : often;
    if (name !== must && free.has(name) && song(name, w) > 0.1 && chance(likely)) there[name] = likely;
  }
  if (must in HABITS) {
    w[must] = 1;
    room--;
    if (!last?.[must]) fresh--;
  }
  while (room > 0 && Object.keys(there).length) {
    const name = pick(there);
    delete there[name];
    if (!last?.[name] && fresh-- <= 0) continue;
    w[name] = 1;
    room--;
  }
}

/** What one would hear in weather `w`; `lively` is how often each animal calls compared to normal. */
function scene(w) {
  const { coast, forest, mountain, pond, city, open, wind, sea, rain, wet, warm } = w, hour = ((w.hour % 24) + 24) % 24;
  const day = above(hour, 5, 7) * (1 - above(hour, 19, 21)), night = 1 - day, dusk = around(hour, 20, 1.8);
  const storming = above(w.storm, 0, 0.3), close = 1 - above(w.distance, 0.5, 3.5);
  const calm = (1 - above(wind, 0.35, 0.8)) * (1 - 0.9 * storming * close), dry = (limit) => 1 - above(rain, 0.4 * limit, limit);
  const surf = coast * (0.4 + 0.45 * sea), pours = Math.sqrt(rain);
  const due = Object.fromEntries(Object.entries(SEASONS).map(([name, { months }]) => [name, inSeason(months, w.season)]));
  const animals = {
    ...Object.fromEntries(Object.entries(HABITS).map(([name, { level }]) => [name, level * w[name] * song(name, w)])),
    crickets: 0.32 * w.crickets * due.crickets * night * above(warm, 0.3, 0.6) * calm * (1 - above(wet, 0.05, 0.4)) * (pond + 0.5 * forest + 0.4 * coast),
    frogs: 0.5 * w.frogs * due.frogs * night * above(warm, 0.15, 0.45) * calm * dry(0.9) * (0.75 + 0.25 * wet) * pond,
    wolves: 0.5 * w.wolves * night * calm * dry(0.4) * (mountain + 0.6 * forest),
    toads: 0.35 * w.toads * due.toads * night * above(warm, 0.25, 0.55) * calm * dry(0.5) * (pond + 0.4 * forest),
    // they call by day as well as at night, most in the evening
    bellied: 0.4 * w.bellied * due.bellied * Math.max(night, dusk, 0.4) * above(warm, 0.25, 0.55) * calm * dry(0.8) * pond,
    cowbells: 0.35 * w.cowbells * due.cowbells * Math.max(day, 0.7 * dusk) * above(warm, 0.2, 0.4) * calm * dry(0.5) * mountain,
    bees: 0.25 * w.bees * due.bees * day * above(warm, 0.4, 0.65) * calm * dry(0.12) * (pond + 0.6 * mountain + 0.4 * forest),
    whales: 0.5 * w.whales * coast,
    seals: 0.4 * w.seals * (0.75 + 0.25 * inSeason([[9, 2]], w.season)) * (1 - above(wind, 0.5, 0.9)) * (1 - 0.9 * storming * close) * dry(0.8) * coast,
  };
  // the wind only takes the lead when it is strong or nothing else is there
  const alone = 1 - above(Math.max(surf, pours, storming * close, ...Object.values(animals)), 0.05, 0.35), blow = 0.2 + 0.6 * wind + 0.25 * alone;
  // songbirds sing most in light rain and right after it, or when it is warm; crickets chirp faster then
  const fresh = 0.7 + 0.8 * above(wet, 0.05, 0.4), mild = 0.7 + 0.6 * warm;
  // a fire is lit towards the evening, where it is calm and dry
  const evening = Math.max(night * (hour > 12 || hour < 1 ? 1 : 0), dusk);
  return {
    ...animals,
    brook: 0.45 * w.brook * (forest + mountain) * (0.8 + 0.3 * wet),
    campfire: 0.5 * w.campfire * evening * calm * dry(0.05) * (1 - above(wet, 0.3, 0.6)) * (pond + forest + mountain),
    original: blow * (pond + 0.35 * coast + 0.5 * city), open: blow * (0.3 * mountain + 0.35 * coast + 0.3 * pond),
    mountain: 0.9 * blow * (mountain + 0.5 * city), forest: blow * forest, // between houses the wind sounds much like among rocks
    creak: 0.6 * w.creak * forest, // the wind strength decides how often it creaks, down to not at all
    // in the city you stand at an open window above a street
    street: 0.8 * pours * city * (0.4 + 0.6 * open), car: 0.5 * pours * city * w.car * (0.4 + 0.6 * open), window: 0.55 * pours * city * (0.5 + 0.5 * wind), walls: 0.4 * city,
    // by design, not physics: light wind leaves a soft swell, strong wind makes the waves break
    swell: surf * (1 - 0.6 * sea), breakers: surf * (0.15 + 0.85 * sea), spacing: 5.5 + 5 * sea,
    distant: 0.6 * rain, drops: 0.75 * pours * (0.15 + 0.85 * open) * (1 - 0.6 * forest) * (1 - city), heavy: 0.6 * above(rain, 0.45, 1) * open * (1 - city),
    tent: 0.75 * pours * w.tent, roof: 0.75 * pours * w.roof, metal: 0.6 * pours * w.metal,
    leaves: (0.75 * pours + 0.2 * above(wet, 0.1, 0.6) * (1 - pours)) * (forest + 0.3 * pond + 0.25 * city) * (0.4 + 0.6 * open),
    plinks: 0.35 * pours * (1 - rain) + 0.25 * above(wet, 0.1, 0.6) * (1 - pours) * (forest + pond), // trees keep dripping
    thunder: storming * (0.5 + 0.25 * w.storm), lightning: storming * (0.6 + 0.4 * w.storm), distance: w.distance,
    strikes: -1 + 2.8 * w.storm * (0.4 + 0.6 * close), power: 0.2 + 0.65 * w.storm, bangs: 0.5 * above(w.storm, 0.6, 1), // only a heavy storm bangs
    hoot: w.hoot, strength: 0.08 + 0.42 * wind, swing: w.swing, pace: -0.5 + 0.9 * wind, brightness: -0.45 + 0.35 * wind + w.tone, width: w.width,
    lively: { blackbirds: fresh, thrush: fresh, greattit: mild, chaffinch: mild, chiffchaff: mild, swift: mild, nightjar: mild, nightingale: mild, robin: mild, wren: mild, skylark: mild, crickets: mild, frogs: 0.7 + 0.5 * wet },
  };
}

/** Runs an engine and moves its `free` settings; the others stay where the user put them. */
class Mixer {
  constructor(engine) {
    Object.assign(this, { engine, values: {}, free: new Set(), auto: "off", style: "realistic", every: 300, clock: 0, hops: 0, ease: 1, fade: 1 });
  }

  /**
   * Take over what the page sends: values, free, auto ("off", "mixes" or "drift"), style ("realistic" or "any"), every (seconds).
   * `preset` tells that all values are new, also those the user holds.
   */
  update({ free, shuffle, preset, fade = 2, path, ...data }) {
    const { auto, style, values: before } = this, added = free?.some((name) => !this.free.has(name));
    Object.assign(this, data);
    if (preset) {
      if (this.engine.kinds) this.engine.kinds.storm.heard = false; // it starts with some thunder
      Object.assign(this, { whole: true, scenic: false, from: { ...this.values }, clock: 0 });
      if (free) this.free = new Set(free);
      this.glide(fade);
      this.start = { ...this.values, ...before };
      this.values = { ...this.start };
      return;
    }
    if (this.whole && this.ease < 1 && !shuffle && this.auto === "off") { // a slider moved on the way
      this.from = { ...this.values };
      this.values = before;
      return;
    }
    this.whole = false;
    if (free) this.free = new Set(free);
    if (path) Object.assign(this, path);
    const drifts = this.auto === "drift", slow = Math.min(20, this.every / 3);
    if (shuffle || (drifts && (!this.from || auto !== "drift" || style !== this.style) && !path)) {
      this.draw();
      this.glide(shuffle ? fade : slow);
    } else if (path) this.glide(fade);
    else if (added && drifts) this.glide(5);
    else if (this.auto !== auto) {
      this.clock = 0;
      this.ease = 1; // stay with what is playing now
    }
    this.apply();
  }
  /** Choose a new mix, and where to go from there. */
  draw() {
    this.scenic = this.style === "realistic";
    this.from = this.point();
    this.to = this.point(this.from);
    this.clock = 0;
  }
  /** Weather if realistic, otherwise a mix. Settings the user holds are part of the weather. */
  point(last) {
    if (!this.scenic) return anyMix(this.free);
    const w = weather(last), { values, free } = this;
    const held = (name) => (free.has(name) ? 0 : values[name] ?? 0), heard = (group) => LAYERS[group].some((layer) => free.has(layer) || held(layer) > 0);
    if (!free.has("strength")) w.wind = clamp((held("strength") - 0.08) / 0.42, 0, 1);
    if (!free.has("distance")) w.distance = values.distance ?? w.distance;
    if (held("thunder") > 0) w.storm = Math.max(w.storm, held("thunder"));
    if (held("thunder") > 0 || !free.has("distance")) {
      w.wind = Math.max(w.wind, gusts(w));
      w.rain = Math.max(w.rain, downpour(w));
    }
    w.rain = Math.max(w.rain, ...LAYERS.rain.map(held));
    const noise = ["wind", "waves", "rain"].some(heard), only = !noise && heard("storm") && !heard("animals");
    if (only) w.storm = Math.max(w.storm, 0.6);
    else if (!heard("wind") && noise) { // something has to be audible
      if (heard("waves")) for (const name of PLACES) w[name] = name === "coast" ? 1 : 0;
      else w.rain = Math.max(w.rain, 0.3);
    }
    w.wet = Math.max(w.wet, w.rain);
    const callers = noise || only ? [] : LAYERS.animals.filter((animal) => free.has(animal) || held(animal) > 0);
    let caller;
    if (callers.length) { // animals alone: a place and time where they call
      caller = callers[Math.floor(callers.length * Math.random())];
      const [home, hour, month] = HOMES[caller];
      for (const name of PLACES) w[name] = name === home ? 1 : 0;
      Object.assign(w, { wind: 0.2, rain: 0, wet: 0.05, warm: 0.8, storm: 0, hour: last ? last.hour + ((((hour - last.hour) % 24) + 24) % 24) : hour + uniform(-0.7, 0.7) });
      // the nearest such month, unless the animal is around anyway
      const { months, month: sure } = SEASONS[caller] ?? { months: HABITS[caller]?.months, month };
      if (sure && inSeason(months, w.season) < 1) w.season = (sure - 0.5) / 12 + Math.round(w.season - (sure - 0.5) / 12);
      for (const animal of LAYERS.animals) w[animal] = 1;
    }
    flock(w, last, free, Object.keys(HABITS).filter((name) => held(name) > 0).length, free.has(caller) ? caller : undefined);
    return w;
  }
  /** Leave the current settings gently, within `seconds`. */
  glide(seconds) {
    this.start = { ...this.values };
    this.fade = seconds;
    this.ease = 0;
  }
  /** Everything another mixer needs to continue the drift from here. */
  get path() {
    const { from, to, clock, scenic } = this;
    return this.auto === "drift" ? { from, to, clock, scenic } : undefined;
  }

  move(seconds) {
    const drifts = this.auto === "drift";
    if (this.auto !== "off" && !this.whole && (this.clock += seconds / this.every) >= 1) {
      if (drifts) {
        this.from = this.to;
        this.to = this.point(this.from);
        this.clock = 0;
      } else {
        this.draw();
        this.glide(Math.min(20, this.every / 3));
      }
    }
    if (this.ease >= 1 && (!drifts || this.whole)) return (this.whole = false);
    this.ease = Math.min(1, this.ease + seconds / this.fade);
    const now = drifts && !this.whole ? blend(this.from, this.to, this.clock) : this.from;
    const { lively = {}, ...goal } = this.scenic ? scene(now) : now;
    this.lively = lively;
    const share = smoothstep(this.ease);
    for (const name of this.whole ? Object.keys(goal) : this.free) this.values[name] = this.start[name] + (goal[name] - this.start[name]) * share;
    this.apply();
    return true;
  }
  apply() {
    const { params } = this.engine;
    Object.assign(params, this.values);
    for (const name of ["pace", "strikes", "distance"]) params[name] = 2 ** this.values[name];
    for (const animal of LAYERS.animals) params.lively[animal] = (this.free.has(animal) && this.lively?.[animal]) || 1;
  }

  /** The next block of sound; `moved` tells whether the settings changed. */
  next() {
    this.moved = this.hops++ % 16 === 0 && this.move(16 * this.engine.dt) && !this.whole;
    return this.engine.next();
  }
}
