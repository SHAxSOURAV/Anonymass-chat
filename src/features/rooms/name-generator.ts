const ADJECTIVES = [
  "Swift",
  "Quiet",
  "Silver",
  "Amber",
  "Crisp",
  "Cobalt",
  "Lunar",
  "Velvet",
  "Bright",
  "Misty",
  "Calm",
  "Solar",
];

const NOUNS = [
  "Fox",
  "Owl",
  "Wave",
  "Pine",
  "Hawk",
  "Drift",
  "Spark",
  "Cloud",
  "Reed",
  "Wolf",
  "Star",
  "Brook",
];

export function generateDisplayName(): string {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)] ?? "Swift";
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)] ?? "Fox";
  return `${adj}${noun}`;
}
