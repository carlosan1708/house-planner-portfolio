import { isDeepStrictEqual } from "node:util";
import type { FunctionCall } from "@google/genai";
import { generateForTask } from "./model-router";

export const assistantTurnMs = 90_000;

// Bound the wait even if a provider ignores cancellation. Cancel its underlying
// request as well, so the router cannot start a fallback after the deadline.
export async function generateForAssistant(
  task: "receipt" | "assistant", request: Parameters<typeof generateForTask>[1],
  deadline: number, route?: Parameters<typeof generateForTask>[2],
) {
  const ms = Math.min(45_000, deadline - Date.now());
  if (ms <= 0) throw new Error("assistant_timeout");
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("assistant_timeout"));
      controller.abort();
    }, ms);
  });
  try {
    const response = generateForTask(task, { ...request, config: { ...request.config,
      abortSignal: controller.signal, httpOptions: { timeout: ms, retryOptions: { attempts: 1 } },
    } }, route);
    return await Promise.race([response, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Ignore provider call IDs. Stop repeated rounds and alternating A-B-A-B
// cycles, but allow a failed call to succeed after a missing prerequisite.
export function toolRoundGuard() {
  let remaining = 24;
  const history: unknown[] = [];
  return (calls: FunctionCall[]) => {
    remaining -= calls.length;
    if (remaining < 0 || calls.length > 8) return false;
    const round = calls.map(({ name, args }) => [name, args ?? {}]);
    if (round.some((call, i) => round.slice(0, i).some(other => isDeepStrictEqual(call, other)))) return false;
    if (isDeepStrictEqual(round, history.at(-1)) ||
        (history.length >= 3 && isDeepStrictEqual(round, history.at(-2)) && isDeepStrictEqual(history.at(-1), history.at(-3)))) return false;
    history.push(round);
    return true;
  };
}
