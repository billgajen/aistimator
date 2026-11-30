/**
 * T-221 tests: a stand-in for the database client that remembers every filter it was given and
 * answers with what a test hands it. Not a test file itself.
 */
export interface Asked {
  table: string
  op: 'select' | 'update' | 'insert' | 'delete' | 'upsert' | 'rpc'
  columns?: string
  values?: unknown
  filters: Array<[string, string, unknown]>
}

export function fakeDb(answer: (asked: Asked) => { data?: unknown; error?: { code?: string; message?: string } | null }) {
  const calls: Asked[] = []
  const builder = (asked: Asked) => {
    const settle = () => Promise.resolve({ data: null, error: null, ...answer(asked) })
    const chain: Record<string, unknown> = {
      select(columns?: string) {
        if (asked.op === 'select') asked.columns = columns
        return chain
      },
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => settle().then(resolve, reject),
      maybeSingle: settle,
      single: settle,
    }
    for (const name of ['eq', 'is', 'in', 'lt', 'gt', 'or', 'not', 'limit', 'order']) {
      chain[name] = (column: unknown, value: unknown) => {
        asked.filters.push([name, String(column), value])
        return chain
      }
    }
    return chain
  }
  const db = {
    from(table: string) {
      const start = (op: Asked['op'], more: Partial<Asked> = {}) => {
        const asked: Asked = { table, op, filters: [], ...more }
        calls.push(asked)
        return builder(asked)
      }
      return {
        select: (columns?: string) => start('select', { columns }),
        update: (values: unknown) => start('update', { values }),
        insert: (values: unknown) => start('insert', { values }),
        upsert: (values: unknown) => start('upsert', { values }),
        delete: () => start('delete'),
      }
    },
    rpc(name: string, values: unknown) {
      const asked: Asked = { table: name, op: 'rpc', values, filters: [] }
      calls.push(asked)
      return Promise.resolve({ data: null, error: null, ...answer(asked) })
    },
  }
  return { db: db as never, calls }
}

export const has = (asked: Asked, name: string, column: string, value?: unknown): boolean =>
  asked.filters.some(([n, c, v]) => n === name && c === column && (value === undefined || JSON.stringify(v) === JSON.stringify(value)))
