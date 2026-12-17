/**
 * Merge poll vote updates into the stored pollUpdates of a poll message.
 *
 * Each "messages.update" event carries only the newest vote, so assigning it
 * over the stored message would drop every earlier vote.
 * See https://github.com/devlikeapro/waha/issues/1915
 *
 * Rules (same idea as Baileys updateMessageWithPollUpdate):
 * - one voter = any overlap of normalized ids from pollUpdateMessageKey
 *   (participant, participantAlt; remoteJid/remoteJidAlt in direct chats),
 *   optionally widened with LID <-> PN alternates via `altOf(id)`
 * - all fromMe votes are the same voter
 * - a vote with no selected options withdraws that voter's vote
 * - an older vote (by senderTimestampMs) never replaces a newer one
 * Inputs are never mutated, a new array is returned.
 */

const ME = 'me';

export type PollVoterAltLookup = (id: string) => string | null | undefined;

export interface PollUpdateKeyLike {
  remoteJid?: string | null;
  remoteJidAlt?: string | null;
  participant?: string | null;
  participantAlt?: string | null;
  fromMe?: boolean | null;
  id?: string | null;
}

export interface PollUpdateLike {
  pollUpdateMessageKey?: PollUpdateKeyLike | null;
  vote?: { selectedOptions?: ArrayLike<unknown> | null } | null;
  senderTimestampMs?: any;
}

/**
 * user@server without device, c.us -> s.whatsapp.net (like jidNormalizedUser)
 */
export function normalizeJid(jid: unknown): string | null {
  if (!jid || typeof jid !== 'string') {
    return null;
  }
  const at = jid.indexOf('@');
  if (at < 0) {
    return null;
  }
  const user = jid.slice(0, at).split(':')[0];
  let server = jid.slice(at + 1);
  if (server === 'c.us') {
    server = 's.whatsapp.net';
  }
  if (!user) {
    return null;
  }
  return `${user}@${server}`;
}

function isGroupOrBroadcast(jid: unknown): boolean {
  return (
    typeof jid === 'string' &&
    (jid.endsWith('@g.us') ||
      jid.endsWith('@broadcast') ||
      jid.endsWith('@newsletter'))
  );
}

export function pollVoterIds(
  key: PollUpdateKeyLike | null | undefined,
  altOf?: PollVoterAltLookup,
): Set<string> {
  const ids = new Set<string>();
  if (!key) {
    return ids;
  }
  if (key.fromMe) {
    ids.add(ME);
    return ids;
  }
  const raw = [key.participant, key.participantAlt];
  if (!isGroupOrBroadcast(key.remoteJid)) {
    raw.push(key.remoteJid, key.remoteJidAlt);
  }
  for (const value of raw) {
    const id = normalizeJid(value);
    if (id) {
      ids.add(id);
    }
  }
  if (altOf) {
    for (const id of Array.from(ids)) {
      const alt = normalizeJid(altOf(id));
      if (alt) {
        ids.add(alt);
      }
    }
  }
  return ids;
}

export function pollUpdateTimestamp(
  update: PollUpdateLike | null | undefined,
): number {
  const ts = update?.senderTimestampMs;
  if (ts === null || ts === undefined) {
    return 0;
  }
  if (typeof ts === 'number') {
    return ts;
  }
  if (typeof ts.toNumber === 'function') {
    return ts.toNumber();
  }
  if (typeof ts === 'object' && 'low' in ts) {
    // Long serialized to JSON: { low, high, unsigned }
    return (ts.high >>> 0) * 4294967296 + (ts.low >>> 0);
  }
  const n = Number(ts);
  return Number.isFinite(n) ? n : 0;
}

function hasSelectedOptions(update: PollUpdateLike): boolean {
  const options = update?.vote?.selectedOptions;
  return !!options && (options.length ?? 0) > 0;
}

function overlaps(a: Set<string>, b: Set<string>): boolean {
  for (const id of a) {
    if (b.has(id)) {
      return true;
    }
  }
  return false;
}

/**
 * @param existing stored pollUpdates (may be undefined)
 * @param incoming pollUpdates from a messages.update event
 * @param altOf optional LID <-> PN alternate lookup
 * @returns a new pollUpdates array
 */
export function mergePollUpdates<T extends PollUpdateLike>(
  existing: T[] | null | undefined,
  incoming: T[] | null | undefined,
  altOf?: PollVoterAltLookup,
): T[] {
  let result: T[] = Array.isArray(existing) ? existing.slice() : [];
  for (const update of incoming || []) {
    if (!update?.pollUpdateMessageKey) {
      continue;
    }
    const ids = pollVoterIds(update.pollUpdateMessageKey, altOf);
    if (ids.size === 0) {
      // Unknown voter: keep it rather than lose a vote
      result.push(update);
      continue;
    }
    const ts = pollUpdateTimestamp(update);
    const same = result.filter((stored) =>
      overlaps(ids, pollVoterIds(stored?.pollUpdateMessageKey, altOf)),
    );
    const hasNewer = same.some((stored) => pollUpdateTimestamp(stored) > ts);
    if (hasNewer) {
      // Late, older vote: the stored one wins
      continue;
    }
    result = result.filter((stored) => !same.includes(stored));
    if (hasSelectedOptions(update)) {
      result.push(update);
    }
  }
  return result;
}
