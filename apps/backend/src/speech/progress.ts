/** 进度只增不减：上传→转码切片→识别→翻译→合并。 */

export type SpeechProgressStage =
  | "upload"
  | "normalize"
  | "segment"
  | "recognize"
  | "translate"
  | "finalize";

export function calculateProgress(input: {
  stage: SpeechProgressStage;
  recognizedSegments: number;
  translatedSegments: number;
  totalSegments: number;
  previous?: number;
}): number {
  const total = Math.max(0, input.totalSegments);
  const recognized = Math.max(0, Math.min(input.recognizedSegments, total || input.recognizedSegments));
  const translated = Math.max(0, Math.min(input.translatedSegments, total || input.translatedSegments));

  let next = 0;
  switch (input.stage) {
    case "upload":
      next = 8;
      break;
    case "normalize":
      next = 12;
      break;
    case "segment":
      next = 18;
      break;
    case "recognize":
      next = total > 0 ? 20 + Math.floor((recognized / total) * 50) : 25;
      break;
    case "translate":
      next = total > 0 ? 70 + Math.floor((translated / total) * 25) : 80;
      break;
    case "finalize":
      next = 100;
      break;
    default:
      next = input.previous ?? 0;
  }
  return Math.max(input.previous ?? 0, Math.min(100, next));
}
