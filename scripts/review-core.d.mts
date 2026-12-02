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
  topics: (T & { aiComment: string; score: number | null; estimated: boolean })[];
}

export interface Generated {
  model: string;
  review: Record<string, { score: number | null; estimated: boolean; comment: string }>;
}

export const topicIds: string[];
export const DEFAULT_MODEL: string;
export const instructions: string;
export function validScore(score: unknown): boolean;
export function generateReview(facts: string[], options: { apiKey: string; model?: string; fetcher?: typeof fetch }): Promise<Generated>;
export function buildReview<T extends { id: string }>(
  input: ReviewInput<T>,
  tools: { generate: (facts: string[]) => Promise<Generated>; nearby: (address: string) => Promise<{ place: string; lines: string[] } | null> },
): Promise<BuiltReview<T>>;
export function describeProblem(error: unknown): string;
