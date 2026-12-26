/**
 * A call that starts only when awaited. Supabase Storage calls start the moment they are made, unlike database
 * queries, so run()'s "needs internet" check would come too late: the file would upload with no receipt row.
 */
export const deferred = <T>(start: () => PromiseLike<T>): PromiseLike<T> => ({
  then: (ok, fail) => start().then(ok, fail),
})
