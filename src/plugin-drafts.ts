import { createContext } from 'react';
import type { useConfirmation } from './Confirmation';

type Draft = { resource: string; data: unknown; save?: () => Promise<boolean> };
type Confirm = ReturnType<typeof useConfirmation>;

// The session is owned by PluginWorkspaces. No part of an editor, including
// sensitive fields, is serialized to persistent storage by this mechanism.
export class DraftSession {
  private record?: Draft & { schema: string };
  private discarded = false;
  guards = new Set<symbol>();

  read<T>(schema: string): T | undefined {
    if (this.record?.schema === schema && !this.discarded) return this.record.data as T;
  }
  publish(schema: string, draft: Draft | null) {
    if (this.discarded && (!draft || schema !== this.record?.schema || draft.resource !== this.record.resource ||
        JSON.stringify(draft.data) !== JSON.stringify(this.record.data))) this.discarded = false;
    const current = draft ? { ...draft, schema } : undefined;
    this.record = current;
    return () => { if (current) delete current.save; };
  }
  get dirty() { return !!this.record || !!this.guards.size; }
  cancelDiscard() { this.discarded = false; }
  detach() {
    if (this.discarded) this.record = undefined;
    this.discarded = false;
  }
  async approve(confirm: Confirm, name?: string) {
    if (!this.dirty) return true;
    const initial = this.record;
    let keep = false;
    const accepted = await confirm({
      title: '插件中有未保存的编辑',
      context: name,
      detail: initial?.save ? '可以先保存，再继续变更插件。保存失败时会保留当前编辑。'
        : initial ? '保留的草稿只在本次会话有效，重新打开兼容的栏目后可以继续编辑。'
        : '变更插件将关闭编辑器。可以取消操作，返回栏目保存当前编辑。',
      cancel: '继续编辑', confirm: '放弃更改并继续',
      alternative: initial && { label: initial.save ? '保存并继续' : '保留草稿并继续', choose() { keep = true; } },
    });
    if (!accepted) return false;
    if (initial && (!this.record || initial.schema !== this.record.schema || initial.resource !== this.record.resource ||
        JSON.stringify(initial.data) !== JSON.stringify(this.record.data))) return !this.dirty;
    if (keep && this.record?.save) {
      try { if (!await this.record.save()) return false; }
      catch { return false; }
    } else if (keep) return true;
    // Leave the mounted editor intact if installation fails or is cancelled
    // later. A newer edit invalidates this decision before a remount.
    this.discarded = true;
    return true;
  }
}

export const DraftContext = createContext<DraftSession | null>(null);

type Check = { session: DraftSession; confirm: Confirm; name?: string };
export function registerDraftGuard(id: string, session: DraftSession, confirm: Confirm, name?: string) {
  const guard = (event: Event) => {
    const detail = (event as CustomEvent<{ id?: string; checks?: Check[] }>).detail;
    if (detail?.id !== id || !session.dirty) return;
    if (detail.checks) detail.checks.push({ session, confirm, name });
    else event.preventDefault();
  };
  window.addEventListener('devkit-plugin-before-remove', guard);
  return () => window.removeEventListener('devkit-plugin-before-remove', guard);
}

export async function canReplace(id: string | string[]) {
  const checks: Check[] = [];
  for (const target of new Set(typeof id === 'string' ? [id] : id)) {
    const event = new CustomEvent('devkit-plugin-before-remove', { detail: { id: target, checks }, cancelable: true });
    if (!window.dispatchEvent(event)) return false;
  }
  for (const { session, confirm, name } of checks) {
    if (!await session.approve(confirm, name)) {
      // A later section can cancel a multi-workspace replacement.
      for (const item of checks) item.session.cancelDiscard();
      return false;
    }
  }
  return true;
}
