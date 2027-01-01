export type LanguageCode = string;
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
  /** A key of SCENES, or "" if there is none. */
  scene: string;
  situation: string;
  question: string;
  questionTranslation: string;
  answer: string;
  answerTranslation: string;
  asker: Speaker;
  answerer: Speaker;
}

export interface UsageGroup {
  usage: Usage;
  dialogues: Dialogue[];
}
