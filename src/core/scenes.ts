export const SCENES = {
  home: "집",
  family: "가족",
  friends: "친구",
  dating: "연애",
  workplace: "직장",
  school: "학교",
  restaurant_cafe: "식당·카페",
  shopping: "쇼핑",
  phone_text: "전화·메시지",
  transport_directions: "교통·길 찾기",
  travel_hotel: "여행·숙소",
  health_clinic: "병원·건강",
  bank_government: "은행·관공서",
  neighbors: "이웃·동네",
  sports_hobby: "운동·취미",
  movies_music_sns: "영화·음악·SNS",
  weather_smalltalk: "날씨·안부",
  trouble_emergency: "곤란한 상황",
  party_ceremony: "행사·모임",
  salon_repair: "미용실·수리",
} as const;

const keys = new Map(
  Object.entries(SCENES).map(([key, label]) => [label as string, key]),
);

export function isScene(scene: string): scene is keyof typeof SCENES {
  return Object.prototype.hasOwnProperty.call(SCENES, scene);
}

export function sceneLabel(scene: string): string {
  return isScene(scene) ? SCENES[scene] : scene;
}

export function sceneKey(label: string): string {
  return keys.get(label) ?? label;
}
