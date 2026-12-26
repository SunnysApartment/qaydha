import { installmentsByProject } from '@/lib/calculations'
import { db, fetchAll } from '@/lib/data'
import type { Client, Project, Transaction } from '@/types'

type Res<T> = { data: T | null; error: { message: string } | null }
export type ProjectData = { projects: Project[]; installments: Record<string, Transaction[]>; clients: Client[] }

/** A projects query plus each project's installments and all clients (names + picker). */
export async function loadProjects(query: PromiseLike<Res<unknown>>): Promise<Res<ProjectData>> {
  const p = await query
  if (p.error) return { data: null, error: p.error }
  const projects = (p.data ?? []) as Project[]
  // All project installments (RLS keeps them to this user); grouping below picks each project's own.
  const [i, c] = await Promise.all([
    fetchAll(() => db().from('transactions').select('*').in('source_type', ['salla', 'freelance'])),
    db().from('clients').select('*').order('name'),
  ])
  const error = i.error ?? c.error
  if (error) return { data: null, error }
  return {
    data: { projects, installments: installmentsByProject((i.data ?? []) as Transaction[]), clients: (c.data ?? []) as Client[] },
    error: null,
  }
}
