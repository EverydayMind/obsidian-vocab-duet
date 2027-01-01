// Answers as a model gives them, for the example provider.
const line = (text, ko) => ({ text, ko });
const headword = (number, word, pos_ko, meaning_ko, reading, say = word) => ({
  number,
  word,
  pos_ko,
  meaning_ko,
  reading,
  say,
  note_ko: "",
});
const dialogue = (number, scene, situation_ko, question, answer) => ({
  headword: number,
  scene,
  situation_ko,
  question,
  answer,
  asker: "any",
  answerer: "any",
});
const answer = (headwords, dialogues) =>
  JSON.stringify({ understood: true, message_ko: "", headwords, dialogues });

export const CHARGE = answer(
  [
    headword(1, "charge", "타동사", "(요금을) 청구하다", "/tʃɑːrdʒ/"),
    headword(2, "charge", "타동사", "(배터리를) 충전하다", "/tʃɑːrdʒ/"),
  ],
  [
    dialogue(
      1,
      "restaurant_cafe",
      "카페에서 우유 변경 요금을 묻는 손님",
      line(
        "Do you **charge** extra for oat milk?",
        "귀리 우유로 바꾸면 **추가 요금을 받나요**?",
      ),
      line("Just fifty cents.", "50센트만 더 받아요."),
    ),
    dialogue(
      1,
      "salon_repair",
      "수리점에서 견적을 묻는 손님",
      line(
        "How much do you **charge** for a new screen?",
        "화면 교체는 얼마를 **받으세요**?",
      ),
      line("It's $80, parts included.", "부품 포함 80달러예요."),
    ),
    dialogue(
      2,
      "home",
      "외출하기 전의 부부",
      line("Did you **charge** the camera?", "카메라 **충전했어**?"),
      line("Yeah, it's full.", "응, 꽉 찼어."),
    ),
  ],
);

export const AKU = answer(
  [headword(1, "開く", "자동사", "열리다", "あく", "あく")],
  [
    dialogue(
      1,
      "shopping",
      "가게 앞에서 기다리는 손님",
      line(
        "この{店|みせ}、{何時|なんじ}に**{開|あ}く**？",
        "이 가게 몇 시에 **열어**?",
      ),
      line("{10時|じゅうじ}だよ。", "10시야."),
    ),
  ],
);

export const KOREAN_TRANSLATION = {
  translation: "ko",
  languages: [
    { code: "en", folder: "Vocabulary/English" },
    { code: "ja", folder: "Vocabulary/Japanese" },
  ],
};
