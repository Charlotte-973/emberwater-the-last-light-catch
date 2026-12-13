// The lake's eight residents. Depth is the lure depth (0 = just under the surface,
// 1 = the lake bed) where each species likes to cruise; strength drives the reel fight,
// value is coins per kilogram at the dockside buyer.
export const SPECIES = [
  { id: 'minnow',  name: 'Moon Minnow',   depth: 0.18, size: 0.55, weight: [0.1, 0.4],  value: 26,  strength: 0.35, speed: 46, rarity: 30,
    body: '#cfd8e8', belly: '#f4f7ff', fin: '#8fa8c8', pattern: 'stripe', stripe: '#7d97bd', blurb: 'A silver flicker that follows the moon.' },
  { id: 'perch',   name: 'Ember Perch',   depth: 0.34, size: 0.8,  weight: [0.4, 1.2],  value: 34,  strength: 0.55, speed: 40, rarity: 26,
    body: '#e07b39', belly: '#ffd9a0', fin: '#b34a24', pattern: 'bars', stripe: '#8c3418', blurb: 'Warm as coals, bold as a campfire spark.' },
  { id: 'trout',   name: 'Copper Trout',  depth: 0.48, size: 1.0,  weight: [0.8, 2.4],  value: 46,  strength: 0.8,  speed: 52, rarity: 19,
    body: '#b87333', belly: '#f0c297', fin: '#7e4a1e', pattern: 'spots', stripe: '#5d3410', blurb: 'It wears the sunset on its flanks.' },
  { id: 'koi',     name: 'Lantern Koi',   depth: 0.42, size: 1.15, weight: [1.2, 3.4],  value: 58,  strength: 0.95, speed: 38, rarity: 10,
    body: '#f3ead8', belly: '#fffaf0', fin: '#e8b04b', pattern: 'patches', stripe: '#d9542b', blurb: 'Said to carry a little light of its own.' },
  { id: 'catfish', name: 'Velvet Catfish', depth: 0.78, size: 1.35, weight: [2.0, 5.5], value: 52,  strength: 1.25, speed: 30, rarity: 8,
    body: '#4a4360', belly: '#8d84a8', fin: '#332c47', pattern: 'whiskers', stripe: '#241f33', blurb: 'Slow, soft, and stronger than it looks.' },
  { id: 'eel',     name: 'Glass Eel',     depth: 0.66, size: 1.05, weight: [0.6, 1.8],  value: 76,  strength: 1.05, speed: 64, rarity: 5,
    body: '#9fd8c9', belly: '#e6fff6', fin: '#5fae9c', pattern: 'glow', stripe: '#3f8f7c', blurb: 'Half river, half windowpane.' },
  { id: 'sunscale', name: 'Sunscale',     depth: 0.58, size: 1.25, weight: [1.6, 4.2],  value: 112, strength: 1.45, speed: 56, rarity: 3,
    body: '#f2b53a', belly: '#ffe9a8', fin: '#d97e1e', pattern: 'scales', stripe: '#b45f10', blurb: 'Every scale keeps a coin of daylight.' },
  { id: 'sturgeon', name: 'Dusk Sturgeon', depth: 0.9, size: 1.8,  weight: [5.0, 11.0], value: 95,  strength: 1.9,  speed: 34, rarity: 2,
    body: '#5d6b7a', belly: '#c3cedb', fin: '#3d4754', pattern: 'plates', stripe: '#2c333d', blurb: 'Older than the dock. Older than the town.' },
];

export const JUNK = [
  { id: 'boot', name: 'Old Boot', size: 0.8, weight: [0.8, 0.8], value: 1, strength: 0.2, speed: 0, depth: 0.95,
    body: '#6b4a2f', belly: '#8a6540', fin: '#4c331e', pattern: 'boot', stripe: '#3a2716', blurb: 'Someone, somewhere, hops home.' },
  { id: 'kettle', name: 'Lost Kettle', size: 0.7, weight: [1.1, 1.1], value: 6, strength: 0.3, speed: 0, depth: 0.95,
    body: '#9aa4ae', belly: '#d4dbe2', fin: '#6d7780', pattern: 'kettle', stripe: '#525b63', blurb: 'Still faintly warm. Do not ask.' },
];

export function pickSpecies(rng, lureLevel) {
  // Lure upgrades quietly re-weight the lake toward the rare and valuable.
  let total = 0;
  const weights = SPECIES.map((s) => {
    const w = s.rarity * (1 + lureLevel * 0.35 * (s.value / 60));
    total += w;
    return w;
  });
  let roll = rng() * total;
  for (let i = 0; i < SPECIES.length; i += 1) {
    roll -= weights[i];
    if (roll <= 0) return SPECIES[i];
  }
  return SPECIES[0];
}
