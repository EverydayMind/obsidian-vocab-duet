import type { Dialogue, Usage, UsageGroup } from "../../src/core/types";

export const usage: Usage = {
  word: "charge",
  reading: "/tʃɑːrdʒ/",
  say: "a charge",
  pos: "타동사",
  meaning: "(요금을) 청구하다",
  note: "가격을 말할 때 씁니다.",
};

export const dialogue: Dialogue = {
  scene: "restaurant_cafe",
  situation: "카페에서 우유 변경 요금을 묻는 손님",
  question: "Do you **charge** extra for oat milk?",
  questionTranslation: "귀리 우유로 바꾸면 **추가 요금을 받나요**?",
  answer: "Just fifty cents.",
  answerTranslation: "50센트만 더 받아요.",
  asker: "any",
  answerer: "any",
};

export const group: UsageGroup = { usage, dialogues: [dialogue] };

export function rawHeadword(head: Usage = usage, number = 1) {
  return {
    number,
    word: head.word,
    reading: head.reading,
    say: head.say,
    pos_ko: head.pos,
    meaning_ko: head.meaning,
    note_ko: head.note,
  };
}

export function rawDialogue(pair: Dialogue = dialogue, headword = 1) {
  return {
    headword,
    scene: pair.scene,
    situation_ko: pair.situation,
    question: { text: pair.question, ko: pair.questionTranslation },
    answer: { text: pair.answer, ko: pair.answerTranslation },
    asker: pair.asker,
    answerer: pair.answerer,
  };
}
