// review-core.mjs を、ブラウザ側（TypeScript）から使うための型。
export interface ReviewInput<T> {
  id: string;
  topics: T[];
  facts: string[];
  address?: string;
}

export interface BuiltReview<T> {
  roomId: string;
  savedAt: string;
  model: string;
  facts: string[];
  map?: { place: string };
  concerns?: Concern[];
  topics: (T & { aiComment: string; score: number | null; estimated: boolean })[];
}

/** 貸主や仲介会社が強調しない懸念点。kind は「不利な条件」「記載なし」「見せ方」のどれか。 */
export interface Concern {
  kind: string;
  title: string;
  /** 入力のどの事実からそう考えたか */
  basis: string;
  /** 内見や問い合わせで何を見るか、どう聞くか */
  ask: string;
}

export interface Generated {
  model: string;
  /** 10項目それぞれの { score, estimated, comment } と、concerns（懸念点の一覧） */
  review: Record<string, unknown>;
}

export const concernKinds: string[];
export function cleanConcerns(value: unknown): Concern[] | undefined;
export const topicIds: string[];
export const DEFAULT_MODEL: string;
export const instructions: string;
export function validScore(score: unknown): boolean;
export function generateReview(facts: string[], options: { apiKey: string; model?: string; fetcher?: typeof fetch }): Promise<Generated>;
export function buildReview<T extends { id: string }>(
  input: ReviewInput<T>,
  tools: { generate: (facts: string[]) => Promise<Generated>; nearby: (address: string) => Promise<{ place: string; lines: string[]; concerns?: string } | null> },
): Promise<BuiltReview<T>>;
export function describeProblem(error: unknown): string;
