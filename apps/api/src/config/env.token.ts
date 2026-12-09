/**
 * Injection token for the validated configuration.
 *
 * Kept in its own file rather than `app.module` because the guard needs it and
 * the module imports the guard — together they would create a circular import.
 *
 * Exists because `Env` is an interface: at runtime it is erased,
 * `emitDecoratorMetadata` emits `Object`, and Nest cannot resolve it. A symbol
 * resolves it unambiguously.
 */
export const ENV = Symbol('ENV');
