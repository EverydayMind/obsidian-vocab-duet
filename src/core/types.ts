export type LanguageCode = "en" | "ja";
export type Speaker = "female" | "male" | "any";

/** One use of a word: one part of speech with one meaning. Plain text without markup. */
export interface Usage {
  word: string;
  reading: string;
  say: string;
  pos: string;
  meaning: string;
  note: string;
}

/** Lines keep their markup: **word** and {base|reading}. */
export interface Dialogue {
  /** A key of SCENES, or a label that this version does not know. "" if there is none. */
  scene: string;
  situation: string;
  question: string;
  questionKo: string;
  answer: string;
  answerKo: string;
  asker: Speaker;
  answerer: Speaker;
}

export interface UsageGroup {
  usage: Usage;
  dialogues: Dialogue[];
}
