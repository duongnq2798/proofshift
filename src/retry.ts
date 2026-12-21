import type { Runner } from "./git.js";

/** Waits before the first, second and third retry of a call that failed on the network. */
export const NETWORK_BACKOFF_MS: readonly number[] = [2000, 5000, 10_000];

const NETWORK_ERROR = /fetch failed|ECONNRESET|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|EAI_AGAIN|HTTP 50[234]\b|\b50[234] (?:Bad Gateway|Service Unavailable|Gateway Time-?out)/i;

export interface RetryOptions {
  /** Injectable so tests do not wait. Absent: a real timer. */
  sleep?: (ms: number) => Promise<void>;
  /** Called once per retry, before the wait: `retrying <what> in 2s after: fetch failed (retry 1 of 3)`. */
  onRetry?: (message: string) => void | Promise<void>;
  delaysMs?: readonly number[];
}

function realSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Every message in the error and its causes, for example `fetch failed` and the `ECONNRESET` code under it. */
function errorTexts(error: unknown, depth = 0): string[] {
  if (typeof error !== "object" || error === null || depth > 3) return [String(error)];
  const { message, code, cause, stderr } = error as { message?: unknown; code?: unknown; cause?: unknown; stderr?: unknown };
  const own = [message, code, stderr].filter((item): item is string => typeof item === "string");
  return cause === undefined ? own : [...own, ...errorTexts(cause, depth + 1)];
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** `ETIMEDOUT: connect ETIMEDOUT 1.2.3.4:443` from `error.cause`; a happy-eyeballs AggregateError has no message of its own, so its first sub-error speaks. */
function causeDetail(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const cause = (error as { cause?: unknown }).cause;
  if (typeof cause !== "object" || cause === null) return undefined;
  const { code, message, errors } = cause as { code?: unknown; message?: unknown; errors?: unknown };
  const first = Array.isArray(errors) ? (errors[0] as { message?: unknown } | undefined)?.message : undefined;
  const reason = text(message) ?? text(first);
  const label = text(code);
  if (label !== undefined && reason !== undefined) return `${label}: ${reason}`;
  return label ?? reason;
}

/** The message of an error with the cause Node hides behind it: `fetch failed (ETIMEDOUT: connect ETIMEDOUT 18.66.102.99:443)`. */
export function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const detail = causeDetail(error);
  return detail === undefined || message.includes(detail) ? message : `${message} (${detail})`;
}

/** True for a network-level failure (`fetch failed`, ECONNRESET, ETIMEDOUT, EAI_AGAIN) or an HTTP 502/503/504. */
export function isNetworkError(error: unknown): boolean {
  return errorTexts(error).some((text) => NETWORK_ERROR.test(text));
}

/** The line that says why: the first one that looks like a network error, else the first line of the message. */
function reasonOf(error: unknown): string {
  if (causeDetail(error) !== undefined) return describeError(error).split("\n")[0] ?? "";
  const lines = errorTexts(error).flatMap((text) => text.split("\n").map((line) => line.trim()));
  return lines.find((line) => NETWORK_ERROR.test(line)) ?? lines[0] ?? "";
}

/**
 * Runs `call`; when it fails with a network-level error, waits and runs it again, up to three times (2 s, 5 s,
 * 10 s). Any other error, and the last network error, is thrown as it is.
 */
export async function withNetworkRetry<T>(what: string, call: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const delays = options.delaysMs ?? NETWORK_BACKOFF_MS;
  const sleep = options.sleep ?? realSleep;
  for (let retry = 0; ; retry++) {
    try {
      return await call();
    } catch (error) {
      const delay = delays[retry];
      if (delay === undefined || !isNetworkError(error)) throw error;
      await options.onRetry?.(`retrying ${what} in ${delay / 1000}s after: ${reasonOf(error)} (retry ${retry + 1} of ${delays.length})`);
      await sleep(delay);
    }
  }
}

/** A `gh` runner that retries a network failure of `gh` (its stderr carries the message). `git` and the rest run once. */
export function retryingRunner(run: Runner, options: RetryOptions = {}): Runner {
  return (file, args, runOptions) => {
    if (file !== "gh") return run(file, args, runOptions);
    return withNetworkRetry(`gh ${args.slice(0, 2).join(" ")}`, () => run(file, args, runOptions), options);
  };
}
