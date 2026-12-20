import { useSyncExternalStore } from 'react';
import type { SyncFilters, TransferTask } from '../../types';
import { startSync, subscribeTasks, getTasksNow, removeTransfer } from './transferStore';

/**
 * Automatic transfer rules: "every hour, copy new photos from Downloads to the cloud".
 * A rule copies (add + update) or moves files from one folder to another on a schedule, with optional filters.
 * Mirror (which deletes) is not offered for rules on purpose: nothing should be deleted without someone looking.
 * Rules run while the app is open; when it opens, a rule that is overdue runs once.
 */
export type RuleMode = 'update' | 'move';
export type RuleSchedule = { kind: 'every'; minutes: number } | { kind: 'daily'; at: string };
export interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  src: { remote: string; path: string };
  dst: { remote: string; path: string };
  mode: RuleMode;
  filters: SyncFilters;
  schedule: RuleSchedule;
  /** when it last started (ms) */
  lastRun?: number;
  lastStatus?: 'completed' | 'failed' | 'nothing';
  lastError?: string;
}

const KEY = 'reclone_rules_v1';
let rules: Rule[] = load();
const listeners = new Set<() => void>();

function load(): Rule[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(rules)); } catch { /* storage unavailable */ } listeners.forEach((l) => l()); };

export const useRules = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => rules);
export const upsertRule = (r: Rule) => { rules = rules.some((x) => x.id === r.id) ? rules.map((x) => (x.id === r.id ? r : x)) : [...rules, r]; save(); };
export const deleteRule = (id: string) => { rules = rules.filter((r) => r.id !== id); save(); };
export const setRuleEnabled = (id: string, enabled: boolean) => { rules = rules.map((r) => (r.id === id ? { ...r, enabled } : r)); save(); };
const patchRule = (id: string, p: Partial<Rule>) => { rules = rules.map((r) => (r.id === id ? { ...r, ...p } : r)); save(); };

/** Is a run of this rule still going (so the next one waits)? */
const busy = (id: string) => getTasksNow().some((t) => t.ruleId === id && (t.status === 'queued' || t.status === 'running' || t.status === 'paused'));

/** When the rule should run next, from its schedule and last run. */
export const nextRunAt = (r: Rule, now = Date.now()): number => {
  if (r.schedule.kind === 'every') return (r.lastRun ?? 0) + r.schedule.minutes * 60_000;
  const [h, m] = r.schedule.at.split(':').map(Number);
  const today = new Date(now); today.setHours(h || 0, m || 0, 0, 0);
  const due = today.getTime();
  // today's time has passed and it has not run since then: due now; otherwise the next slot
  if (due <= now) return (r.lastRun ?? 0) < due ? due : due + 86_400_000;
  return due;
};

export const runRule = (r: Rule) => {
  if (busy(r.id)) return;
  patchRule(r.id, { lastRun: Date.now() });
  startSync({
    name: r.name, srcRemote: r.src.remote, srcPath: r.src.path, dstRemote: r.dst.remote, dstPath: r.dst.path,
    mode: r.mode, size: 0, filters: r.filters, ruleId: r.id,
  });
};

const tick = () => {
  const now = Date.now();
  for (const r of rules) if (r.enabled && nextRunAt(r, now) <= now) runRule(r);
};

/** Remember each rule's last result; an automatic run that found nothing to do leaves no row in the transfers list. */
const seen = new Set<string>();
const onTasks = () => {
  for (const t of getTasksNow() as TransferTask[]) {
    if (!t.ruleId || seen.has(t.id) || (t.status !== 'completed' && t.status !== 'failed')) continue;
    seen.add(t.id);
    if (t.status === 'failed') { patchRule(t.ruleId, { lastStatus: 'failed', lastError: t.error }); continue; }
    const nothing = !t.totalTransfersCount && !t.transferred;
    patchRule(t.ruleId, { lastStatus: nothing ? 'nothing' : 'completed', lastError: undefined });
    if (nothing) setTimeout(() => removeTransfer(t.id), 0);
  }
};

/** Start the scheduler (once, from the app). Checks every 30 seconds. Returns the stop function. */
export const startRuleScheduler = (): (() => void) => {
  const unsub = subscribeTasks(onTasks);
  const first = setTimeout(tick, 5000); // let the app settle first
  const timer = setInterval(tick, 30_000);
  return () => { unsub(); clearTimeout(first); clearInterval(timer); };
};
