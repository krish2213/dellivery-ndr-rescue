export type Row = Record<string, unknown>;

export interface Queryable {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface Tx extends Queryable {
  /** Runs several statements at once, without parameters. For migrations. */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  /** Inside `fn`, use only the `tx` it is given. */
  tx<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}
