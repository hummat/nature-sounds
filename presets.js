// Mixes to start from. Whatever a preset leaves out is silent or keeps the value in BASE.
// `pace`, `strikes` (flashes per minute) and `distance` (km) are powers of two.
const BASE = {
  strength: 0.25, swing: 1.4, pace: 0, spacing: 6.5, hoot: -6, brightness: -0.25, width: 1,
  strikes: 1, distance: 2, power: 0.5, bangs: 0,
};
const PRESETS = {
  "Evening lake": { original: 0.5, swell: 0.3, loon: 0.4, frogs: 0.25, toads: 0.2, crickets: 0.1, strength: 0.15, spacing: 8 },
  "Campfire by the lake": { campfire: 0.55, swell: 0.2, original: 0.25, crickets: 0.1, owl: 0.3, strength: 0.1, spacing: 9, brightness: -0.35 },
  "Calm bay": { swell: 0.6, original: 0.35, gulls: 0.3, strength: 0.15, spacing: 7.5, brightness: -0.35 },
  "Atlantic surf": { breakers: 0.85, swell: 0.35, open: 0.6, strength: 0.42, spacing: 9.5, swing: 1.5 },
  "Forest morning": { forest: 0.7, original: 0.3, blackbirds: 0.25, cuckoo: 0.3, pigeon: 0.4, woodpecker: 0.4, strength: 0.15 },
  "Dawn chorus": { original: 0.4, forest: 0.2, thrush: 0.35, blackbirds: 0.3, greattit: 0.15, chaffinch: 0.15, strength: 0.12, brightness: -0.35 },
  "After the rain": { leaves: 0.25, plinks: 0.22, blackbirds: 0.35, original: 0.45, strength: 0.14 },
  "In the tent": { tent: 0.65, distant: 0.3, leaves: 0.25, forest: 0.25, creak: 0.25, strength: 0.25, brightness: -0.35 },
  "Under the roof": { roof: 0.6, distant: 0.3, plinks: 0.1, original: 0.35, thunder: 1, lightning: 0.5, distance: 2.3, strikes: 1, power: 0.4, brightness: -0.35 },
  "Distant thunder": { thunder: 1, lightning: 0.8, distance: 2.8, strikes: 2, power: 0.6, original: 0.4, crickets: 0.15, strength: 0.18 },
  "Summer storm": { thunder: 1, lightning: 1, distance: 0.6, strikes: 2.5, power: 0.85, drops: 0.33, heavy: 0.25, leaves: 0.25, distant: 0.32, forest: 0.25, strength: 0.4, swing: 1, brightness: -0.35 },
  "Storm in the city": { thunder: 1, lightning: 1, distance: 1.2, strikes: 1.8, power: 0.7, walls: 0.4, street: 0.6, window: 0.35, car: 0.3, distant: 0.3, leaves: 0.12, mountain: 0.25, original: 0.25, strength: 0.28, swing: 1, brightness: -0.35 },
  "Gale in the pines": { forest: 0.9, creak: 0.5, open: 0.35, strength: 0.5, swing: 1.8, brightness: -0.35 },
  "Mountain pass": { mountain: 0.9, open: 0.35, raven: 0.3, strength: 0.38, swing: 1.6 },
  "Alpine meadow": { original: 0.45, mountain: 0.25, cowbells: 0.35, bees: 0.25, raven: 0.2, strength: 0.15 },
  "Whale song": { swell: 0.4, whales: 0.55, strength: 0.15, spacing: 10, brightness: -0.4 },
  "Seal bank": { swell: 0.35, seals: 0.5, strength: 0.18, spacing: 8, brightness: -0.35 },
  "Wolf country": { mountain: 0.55, forest: 0.45, wolves: 0.45, owl: 0.4, strength: 0.22 },
};
