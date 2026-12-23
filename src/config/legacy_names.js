// ─── Names from before the rename ─────────────────────────────────────────────
// EAKomadori was called EAVexa until 2.6.0. Everything a caller, a template or
// a deployment could depend on keeps working under its old name; the new name
// always wins. The full list for users is docs/renaming.md.

export const ENV_PREFIX        = 'EAKOMADORI_';
export const LEGACY_ENV_PREFIX = 'EAVEXA_';

/**
 * Variables that exist under both prefixes (`EAKOMADORI_PORT` / `EAVEXA_PORT`, …).
 */
export const RENAMED_ENV_KEYS = ['PORT', 'HOST', 'API_KEY', 'PUBLIC_URL'];

/**
 * Prefix of the webhook headers (`X-EAKomadori-Event`, …). Every header is sent
 * under both names with the same value, so existing receivers keep verifying.
 */
export const WEBHOOK_HEADER_PREFIXES = ['X-EAKomadori-', 'X-EAVexa-'];

/** `<video>` elements a template takes out of automatic playback control. */
export const VIDEO_SKIP_SELECTOR = '[data-eakomadori-skip], [data-eavexa-skip]';

/** CSS variables set on `:root` for every video frame: `<prefix>progress`, … */
export const FRAME_CSS_PREFIXES = ['--eakomadori-', '--eavexa-'];

/** Per-frame template hook on `window`; the first one defined is called. */
export const FRAME_HOOKS = ['eakomadori_render_frame', 'eavexa_render_frame'];

/** Temporary frame folders, cleaned up on start after a crash. */
export const TMP_FRAMES_PREFIX   = '.eakomadori_';
export const TMP_FRAMES_PREFIXES = [TMP_FRAMES_PREFIX, '.eavexa_'];

/**
 * Read a renamed variable: the new name, else the old one. A blank value counts
 * as unset — docker compose passes `EAKOMADORI_API_KEY=` when it has nothing to
 * forward, and that must not switch off a key configured under the old name.
 *
 * @param {Object<string, string|undefined>} env
 * @param {string} key  Name without the prefix, e.g. `API_KEY`
 * @returns {string|null}
 */
export function read_renamed_env(env, key) {
  for (const prefix of [ENV_PREFIX, LEGACY_ENV_PREFIX]) {
    const value = env[`${prefix}${key}`];
    if (value !== undefined && value.trim() !== '') return value;
  }

  return null;
}

/**
 * One line for every old variable that is still set, naming the variables but
 * never their values (one of them is the API key).
 *
 * @param {Object<string, string|undefined>} env
 * @returns {string[]}
 */
export function describe_legacy_env(env) {
  const is_set = name => env[name] !== undefined && env[name].trim() !== '';

  return RENAMED_ENV_KEYS
    .map(key => ({ old_name: `${LEGACY_ENV_PREFIX}${key}`, new_name: `${ENV_PREFIX}${key}` }))
    .filter(({ old_name }) => is_set(old_name))
    .map(({ old_name, new_name }) => (is_set(new_name)
      ? `${old_name} is ignored because ${new_name} is set`
      : `${old_name} is deprecated, rename it to ${new_name}`));
}
