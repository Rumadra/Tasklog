/** A source file for the `no-unused-env` cases: it reads one variable. */
export const readSecret = (env: { USED_SECRET?: string }) => env.USED_SECRET;
