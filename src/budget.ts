import {
  createSpendBudgetLedger,
  createSpendBudgetedModelProvider,
  type ModelProvider,
  type OmegaModelPrice,
  type OmegaSpendBudgetLedger,
} from "@future-agi/omega-core";
import type { LedgerEvent } from "./store.js";

export const TRIAGE_MODEL = "claude-haiku-5-5";

/**
 * Omega prices a paid model by its provider id. `claude-haiku-5-5` is not in Omega's built-in table, so the
 * night budget carries its own entry (assumed at Haiku 4.5 rates; override through `Budget`'s `priceTable`).
 */
export const DEFAULT_PRICE_TABLE: Readonly<Record<string, OmegaModelPrice>> = {
  [TRIAGE_MODEL]: { inputPerMillionUsd: 1, outputPerMillionUsd: 5 },
};

const MICROS_PER_USD = 1_000_000;
const MIN_OMEGA_CEILING_USD = 1e-6;
const USD_MICROS = /usdMicros=(\d+)/;

/** Ledger event kinds whose `detail` carries `usdMicros=<n>`. */
export const SPEND_KINDS: readonly string[] = ["tirion", "triage"];

export function parseUsdMicros(detail: string): number {
  const found = USD_MICROS.exec(detail);
  return found?.[1] === undefined ? 0 : Number(found[1]);
}

/** Spend a previous process already wrote to the ledger (a restart in the same night keeps its budget). */
export function restoredMicros(events: readonly LedgerEvent[]): number {
  return events
    .filter((event) => SPEND_KINDS.includes(event.kind))
    .reduce((sum, event) => sum + parseUsdMicros(event.detail), 0);
}

/**
 * The night's budget: Omega's own model calls (the spend ledger) plus Tirion's `usdMicros` (added by hand,
 * because Omega's ledger only meters calls it makes itself) plus whatever an earlier process already spent.
 */
export class Budget {
  readonly ledger: OmegaSpendBudgetLedger;
  private tirionMicros = 0;

  constructor(
    readonly limitUsd: number,
    private readonly restoredUsdMicros = 0,
    priceTable: Readonly<Record<string, OmegaModelPrice>> = DEFAULT_PRICE_TABLE,
  ) {
    const ceiling = Math.max(limitUsd - restoredUsdMicros / MICROS_PER_USD, MIN_OMEGA_CEILING_USD);
    this.ledger = createSpendBudgetLedger({ id: "night", policy: { maxRunUsd: ceiling, priceTable } });
  }

  /** Triage's provider, metered by the night ledger; going over the ceiling throws `OmegaSpendBudgetExceededError`. */
  wrap(provider: ModelProvider): ModelProvider {
    return createSpendBudgetedModelProvider(provider, this.ledger);
  }

  omegaUsdMicros(): number {
    return Math.round(this.ledger.snapshot().usd * MICROS_PER_USD);
  }

  /** Tokens Triage has used so far (input and output). */
  omegaTokens(): number {
    return this.ledger.snapshot().totalTokens;
  }

  addTirionMicros(micros: number): void {
    this.tirionMicros += micros;
  }

  /** Counts the Tirion spend of a ledger event as it is written. */
  observe(event: LedgerEvent): void {
    if (event.kind === "tirion") this.addTirionMicros(parseUsdMicros(event.detail));
  }

  spentUsd(): number {
    return (this.restoredUsdMicros + this.omegaUsdMicros() + this.tirionMicros) / MICROS_PER_USD;
  }

  /** True once `omegaSpend + tirionSpend` has reached the ceiling: no new issue may start. */
  exhausted(): boolean {
    return this.spentUsd() >= this.limitUsd;
  }
}
