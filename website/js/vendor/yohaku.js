/**
 * Declares an unresolved human decision and returns its provisional value.
 *
 * At runtime this is the identity function on `assume`. Everything else happens
 * statically: `yohaku check` tracks what depends on the value, and
 * `yohaku check --production` fails until a human has approved it.
 */
export function decision(spec) {
    return spec.assume;
}
