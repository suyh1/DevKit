import { Transaction, type TransactionSpec } from '@codemirror/state';

export function replaceEditorText(length: number, value: string, outputOnly: boolean): TransactionSpec {
  return {
    changes: { from: 0, to: length, insert: value },
    // Log tail snapshots and generated results have no user edits to undo.
    // Temporarily locked input editors must keep their normal history.
    annotations: outputOnly ? Transaction.addToHistory.of(false) : undefined,
  };
}
