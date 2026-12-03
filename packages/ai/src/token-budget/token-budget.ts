export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  // Conservative ~3.7 chars/token estimate suitable for English prose and JSON
  return Math.ceil(trimmed.length / 3.7);
}

export interface BudgetedItem {
  tokenEstimate?: number;
  content: string;
}

export function selectWithinTokenBudget<T extends BudgetedItem>(
  items: T[],
  maxTokens: number,
): { selected: T[]; totalTokens: number; droppedCount: number } {
  const selected: T[] = [];
  let totalTokens = 0;

  for (const item of items) {
    const tokens = item.tokenEstimate ?? estimateTokens(item.content);
    if (totalTokens + tokens > maxTokens) {
      continue;
    }
    selected.push(item);
    totalTokens += tokens;
  }

  return {
    selected,
    totalTokens,
    droppedCount: items.length - selected.length,
  };
}
