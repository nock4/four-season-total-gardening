/**
 * Editing session: the current project plus undo/redo history.
 * Every change goes through the engine's command executor; undo runs the exact inverse
 * commands the executor returned, redo re-runs the original commands.
 */
import type { Command, Project, ValidationReport } from '@fstg/schemas';
import { executeAll, validate, type EngineContext } from '@fstg/engine';

export interface HistoryEntry {
  label: string;
  cmds: Command[];
  inverse: Command[];
}

export interface Session {
  project: Project;
  report: ValidationReport;
  past: HistoryEntry[];
  future: HistoryEntry[];
  /** Bumps on every change (used for autosave). */
  rev: number;
}

export const HISTORY_LIMIT = 300;

export function openSession(project: Project, ctx: EngineContext): Session {
  return { project, report: validate(project, ctx), past: [], future: [], rev: 0 };
}

export type ApplyOutcome =
  { ok: true; session: Session; result?: unknown } | { ok: false; error: string };

/** Apply a list of commands as one undoable step. */
export function applyCommands(
  s: Session,
  cmds: Command[],
  label: string,
  ctx: EngineContext,
): ApplyOutcome {
  if (!cmds.length) return { ok: false, error: 'nothing to do' };
  const r = executeAll(s.project, cmds, ctx);
  if (!r.ok) return { ok: false, error: r.error ?? 'command failed' };
  const readOnly = cmds.every((c) => c.type === 'query');
  if (readOnly) return { ok: true, session: s, result: r.result };
  const past = [...s.past, { label, cmds, inverse: r.inverse }].slice(-HISTORY_LIMIT);
  return {
    ok: true,
    session: { project: r.project, report: r.report, past, future: [], rev: s.rev + 1 },
    ...(r.result !== undefined ? { result: r.result } : {}),
  };
}

export const canUndo = (s: Session) => s.past.length > 0;
export const canRedo = (s: Session) => s.future.length > 0;

export function undo(s: Session, ctx: EngineContext): Session {
  const e = s.past[s.past.length - 1];
  if (!e) return s;
  const r = executeAll(s.project, e.inverse, ctx);
  if (!r.ok) throw new Error(`undo failed: ${r.error}`);
  return {
    project: r.project,
    report: r.report,
    past: s.past.slice(0, -1),
    future: [e, ...s.future],
    rev: s.rev + 1,
  };
}

export function redo(s: Session, ctx: EngineContext): Session {
  const e = s.future[0];
  if (!e) return s;
  const r = executeAll(s.project, e.cmds, ctx);
  if (!r.ok) throw new Error(`redo failed: ${r.error}`);
  return {
    project: r.project,
    report: r.report,
    past: [...s.past, { ...e, inverse: r.inverse }],
    future: s.future.slice(1),
    rev: s.rev + 1,
  };
}
