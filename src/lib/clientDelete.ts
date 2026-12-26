// Pure rule for the Delete client button. Projects and to-dos keep their rows when their client is deleted
// (their client link is cleared), so a client is deleted only once nothing points at it — counting to-dos still
// waiting in the offline outbox, which would otherwise arrive pointing at a client that no longer exists.
export const canDeleteClient = (counts: { projects: number; tasks: number; unsentTasks?: number }) =>
  counts.projects === 0 && counts.tasks === 0 && (counts.unsentTasks ?? 0) === 0

/** Outbox changes to to-dos that point at this client. */
export const unsentTasksFor = (outbox: { table: string; values?: Record<string, unknown> }[], clientId: string) =>
  outbox.filter((c) => c.table === 'tasks' && c.values?.client_id === clientId).length
