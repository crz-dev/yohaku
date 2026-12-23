/** A value that can be written as a closed literal, and therefore approved exactly as written. */
export type Static =
  | string
  | number
  | boolean
  | null
  | readonly Static[]
  | { readonly [key: string]: Static };

export interface DecisionSpec<T extends Static, A extends Static = never> {
  /** Stable identifier, e.g. `auth.session-ttl`. */
  readonly id: string;
  /** The question a human has to answer. */
  readonly question: string;
  /** The provisional answer the code runs with until then. */
  readonly assume: T;
  /** Other answers on the table. They widen the result type, so branches on them type-check. */
  readonly alternatives?: readonly A[];
  /** Why this assumption was chosen. */
  readonly because?: string;
  /** Set to `false` to report the decision without blocking production. Default `true`. */
  readonly required?: boolean;
}

/**
 * Declares an unresolved human decision and returns its provisional value.
 *
 * At runtime this is the identity function on `assume`. Everything else happens
 * statically: `yohaku check` tracks what depends on the value, and
 * `yohaku check --production` fails until a human has approved it.
 */
export function decision<const T extends Static, const A extends Static = never>(
  spec: DecisionSpec<T, A>,
): T | A {
  return spec.assume;
}
