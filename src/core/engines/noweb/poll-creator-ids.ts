import type { WAMessageKey } from '@adiwajshing/baileys';
import { normalizeJid } from '@waha/core/engines/noweb/store/poll-updates-merge';
import { isLidUser, isPnUser } from '@waha/core/utils/jids';
import * as lodash from 'lodash';

export interface PollCreatorLidMapping {
  getPNForLID(lid: string): Promise<string | null | undefined>;
  getLIDForPN(pn: string): Promise<string | null | undefined>;
}

export interface PollCreatorIdsDeps {
  loadMessage?: (
    jid: string,
    id: string,
  ) => Promise<{ key?: Partial<WAMessageKey> | null } | null | undefined>;
  lidMapping?: PollCreatorLidMapping | null;
  logger: { trace(obj: any, msg?: string): void };
}

/**
 * Poll creator ids for decrypting a vote.
 *
 * For a group poll created by someone else the creator is
 * pollCreationMessageKey.participant (LID or PN), not the voter.
 * Adds the stored poll key and the LID <-> PN alternate from lidMapping.
 * See https://github.com/devlikeapro/waha/issues/1915
 */
export async function pollCreatorKeyIds(
  creationMsgKey: Partial<WAMessageKey> | null | undefined,
  deps: PollCreatorIdsDeps,
): Promise<string[]> {
  const ids: string[] = [
    creationMsgKey?.participant,
    creationMsgKey?.participantAlt,
  ];
  if (deps.loadMessage && creationMsgKey) {
    try {
      const stored = await deps.loadMessage(
        creationMsgKey.remoteJid,
        creationMsgKey.id,
      );
      ids.push(stored?.key?.participant, stored?.key?.participantAlt);
    } catch (err) {
      deps.logger.trace(
        { err: err?.message },
        'poll creator: stored poll key lookup failed',
      );
    }
  }
  const lidMapping = deps.lidMapping;
  if (lidMapping) {
    for (const id of ids.filter(Boolean)) {
      try {
        if (isLidUser(id)) {
          ids.push(await lidMapping.getPNForLID(id));
        } else if (isPnUser(id)) {
          ids.push(await lidMapping.getLIDForPN(id));
        }
      } catch (err) {
        deps.logger.trace(
          { err: err?.message, id: id },
          'poll creator: lid mapping lookup failed',
        );
      }
    }
  }
  return lodash.uniq(
    ids
      .filter(Boolean)
      .map((id) => normalizeJid(id))
      .filter(Boolean),
  );
}
