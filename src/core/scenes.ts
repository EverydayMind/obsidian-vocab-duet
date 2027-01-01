export const SCENES = {
  home: "🏠",
  family: "👪",
  friends: "🤝",
  dating: "💕",
  workplace: "💼",
  school: "🏫",
  restaurant_cafe: "☕",
  shopping: "🛒",
  phone_text: "📱",
  transport_directions: "🚌",
  travel_hotel: "🏨",
  health_clinic: "🏥",
  bank_government: "🏦",
  neighbors: "🏡",
  sports_hobby: "⚽",
  movies_music_sns: "🎵",
  weather_smalltalk: "⛅",
  trouble_emergency: "🚨",
  party_ceremony: "🎉",
  salon_repair: "💇",
} as const;

const keys = new Map(
  Object.entries(SCENES).map(([key, label]) => [label as string, key]),
);

export function isScene(scene: string): scene is keyof typeof SCENES {
  return Object.prototype.hasOwnProperty.call(SCENES, scene);
}

export function sceneIcon(scene: string): string {
  return isScene(scene) ? SCENES[scene] : "";
}

export function sceneKey(icon: string): string {
  return keys.get(icon) ?? "";
}
