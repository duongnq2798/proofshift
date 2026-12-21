import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";

/** Node's own default is 250 ms per address, too short on the WSL path to Sonar and GitHub (P12u). */
export const DEFAULT_CONNECT_ATTEMPT_MS = 2000;
export const CONNECT_ATTEMPT_ENV = "PROOFSHIFT_CONNECT_ATTEMPT_MS";
/** `net` itself raises anything below 10 ms to 10 ms, so a smaller value is a typo, not a setting. */
const MIN_CONNECT_ATTEMPT_MS = 10;

export interface ConnectTimeoutOptions {
  /** Told once when the environment value is invalid; absent: `console.warn`. */
  warn?: (line: string) => void;
  /** Injectable for tests; absent: `net.setDefaultAutoSelectFamilyAttemptTimeout`. */
  set?: (ms: number) => void;
}

/** The attempt timeout the environment asks for; the default, with a warning, when the value is not a usable integer. */
export function connectAttemptMs(env: NodeJS.ProcessEnv, warn: (line: string) => void): number {
  const raw = env[CONNECT_ATTEMPT_ENV]?.trim();
  if (raw === undefined || raw === "") return DEFAULT_CONNECT_ATTEMPT_MS;
  const parsed = Number(raw);
  if (Number.isInteger(parsed) && parsed >= MIN_CONNECT_ATTEMPT_MS) return parsed;
  warn(`warning: ${CONNECT_ATTEMPT_ENV}="${raw}" is not an integer of at least ${MIN_CONNECT_ATTEMPT_MS} (ms); using ${DEFAULT_CONNECT_ATTEMPT_MS}`);
  return DEFAULT_CONNECT_ATTEMPT_MS;
}

/**
 * Sets Node's happy-eyeballs attempt timeout for every connection this process opens. Call it before the first
 * network call. Returns the value it set.
 */
export function applyConnectAttemptTimeout(env: NodeJS.ProcessEnv, options: ConnectTimeoutOptions = {}): number {
  const ms = connectAttemptMs(env, options.warn ?? ((line) => console.warn(line)));
  (options.set ?? setDefaultAutoSelectFamilyAttemptTimeout)(ms);
  return ms;
}
