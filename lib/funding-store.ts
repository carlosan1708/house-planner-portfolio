import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { firestore } from "./firebase-admin";
import { isProjectCurrency, projectCurrency } from "./currency";
import { FUNDING_KINDS, FUNDING_NOTE_LIMIT, type FundingKind, type FundingSource } from "./funding";
import { cleanExpenseAmount } from "./expense-records";
import { PROJECTS, type MemberRecord } from "./project";

const deriveKey = promisify(scrypt);
const unlockMs = 15 * 60_000;
const pinRetryMs = 15 * 60_000;
const pinAttemptLimit = 5;
type Actor = Pick<MemberRecord, "projectId" | "uid">;
type Pin = { salt: string; hash: string };
type FundingRecord = { pin?: Pin; attempts?: number; retryAt?: number; revision?: number; sources?: FundingSource[] };
type Unlock = { digest?: string; expiresAt?: number; pinSalt?: string };

export class FundingError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

function references({ projectId, uid }: Actor) {
  const funding = firestore.collection("housePlannerFunding").doc(projectId);
  return { funding, unlock: funding.collection("unlocks").doc(uid), project: firestore.collection(PROJECTS).doc(projectId) };
}

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const validPin = (pin: unknown): pin is string => typeof pin === "string" && /^\d{6,12}$/.test(pin);
const validUnlock = (data: FundingRecord, unlock: Unlock | undefined, token: string) => Boolean(
  /^[a-f0-9]{64}$/.test(token) && data.pin && unlock?.pinSalt === data.pin.salt
    && unlock.expiresAt && Date.now() < unlock.expiresAt && unlock.digest === digest(token),
);

async function pinKey(pin: string, salt: string): Promise<Buffer> {
  return await deriveKey(pin, Buffer.from(salt, "hex"), 32) as Buffer;
}

export async function fundingAccess(actor: Actor, token: string) {
  const refs = references(actor);
  const [document, unlock] = await firestore.getAll(refs.funding, refs.unlock);
  const data = (document.data() ?? {}) as FundingRecord;
  const session = unlock.data() as Unlock | undefined;
  if (!validUnlock(data, session, token)) return { configured: Boolean(data.pin), unlocked: false } as const;
  return { configured: true, unlocked: true, sources: data.sources ?? [], revision: data.revision ?? 0 } as const;
}

export async function openFunding(actor: Actor, action: "setup" | "unlock" | "change_pin", pin: unknown, token: string) {
  if (!validPin(pin)) throw new FundingError(400, "invalid_pin");
  const refs = references(actor);
  const newToken = randomBytes(32).toString("hex");
  const result = await firestore.runTransaction(async (tx) => {
    const [document, unlock] = await tx.getAll(refs.funding, refs.unlock);
    const data = (document.data() ?? {}) as FundingRecord;
    const now = Date.now();
    const current = data.pin;
    if (action === "setup" && current) throw new FundingError(409, "already_configured");
    if (action === "change_pin" && !validUnlock(data, unlock.data(), token)) throw new FundingError(423, "locked");
    if (action === "unlock") {
      if (!current) throw new FundingError(409, "pin_required");
      if ((data.retryAt ?? 0) > now) return "too_many_attempts" as const;
      const candidate = await pinKey(pin, current.salt);
      if (!timingSafeEqual(Buffer.from(current.hash, "hex"), candidate)) {
        const attempts = (data.attempts ?? 0) + 1;
        const throttled = attempts >= pinAttemptLimit;
        tx.set(refs.funding, { attempts: throttled ? 0 : attempts, retryAt: throttled ? now + pinRetryMs : 0 }, { merge: true });
        return throttled ? "too_many_attempts" as const : "wrong_pin" as const;
      }
    }
    const salt = action === "unlock" ? current!.salt : randomBytes(16).toString("hex");
    const credential = action === "unlock" ? current! : { salt, hash: (await pinKey(pin, salt)).toString("hex") };
    const expiresAt = Date.now() + unlockMs;
    tx.set(refs.funding, { pin: credential, attempts: 0, retryAt: 0 }, { merge: true });
    tx.set(refs.unlock, { digest: digest(newToken), expiresAt, pinSalt: salt });
    return { token: newToken, expiresAt };
  });
  if (typeof result === "string") throw new FundingError(result === "wrong_pin" ? 401 : 429, result);
  return result;
}

export async function lockFunding(actor: Actor, token: string) {
  const { unlock } = references(actor);
  await firestore.runTransaction(async (tx) => {
    if ((await tx.get(unlock)).data()?.digest === digest(token)) tx.delete(unlock);
  });
}

export async function saveFundingSource(actor: Actor, token: string, body: Record<string, unknown>) {
  const refs = references(actor);
  const { id, revision, currency } = body;
  const remove = body.action === "remove";
  if ((id !== undefined && (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id))) || (remove && !id)
    || !Number.isSafeInteger(revision) || Number(revision) < 0 || !isProjectCurrency(currency)) throw new FundingError(400, "invalid_source");
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const kind = body.kind as FundingKind;
  const notes = typeof body.notes === "string" ? body.notes.trim() : undefined;
  if (!remove && body.notes !== undefined && (notes === undefined || notes.length > FUNDING_NOTE_LIMIT)) {
    throw new FundingError(400, "invalid_notes");
  }
  const committed = typeof body.committed === "number" ? cleanExpenseAmount(body.committed) : null;
  const received = typeof body.received === "number" ? cleanExpenseAmount(body.received) : null;
  const next = !remove && name.length > 0 && name.length <= 120 && FUNDING_KINDS.includes(kind)
    && committed !== null && committed > 0 && received !== null && received <= committed
    ? { id: typeof id === "string" ? id : randomUUID(), name, kind, committed, received, ...(notes === undefined ? {} : { notes }) } : null;
  if (!remove && !next) throw new FundingError(400, "invalid_source");

  return firestore.runTransaction(async (tx) => {
    const [document, unlock, project] = await tx.getAll(refs.funding, refs.unlock, refs.project);
    const data = (document.data() ?? {}) as FundingRecord;
    if (!validUnlock(data, unlock.data(), token)) throw new FundingError(423, "locked");
    if (!project.exists || projectCurrency(project.data()?.currency) !== currency || (data.revision ?? 0) !== revision) {
      throw new FundingError(409, "stale");
    }
    const sources = [...(data.sources ?? [])];
    const index = sources.findIndex((source) => source.id === id);
    if (id && index === -1) throw new FundingError(404, "source_not_found");
    if (remove) sources.splice(index, 1);
    else if (index >= 0) sources[index] = { ...sources[index], ...next! };
    else {
      if (sources.length >= 100) throw new FundingError(400, "source_limit");
      sources.push(next!);
    }
    const updated = { sources, revision: Number(revision) + 1 };
    tx.set(refs.funding, updated, { merge: true });
    if (project.data()?.currencyLocked !== true) tx.update(refs.project, { currencyLocked: true });
    return updated;
  });
}
