import { NowebPersistentStore } from '@waha/core/engines/noweb/store/NowebPersistentStore';
import makeInMemoryStore from '@waha/core/engines/noweb/store/memory/make-in-memory-store';
import {
  mergePollUpdates,
  PollUpdateKeyLike,
  pollUpdateTimestamp,
} from '@waha/core/engines/noweb/store/poll-updates-merge';
import esm from '@waha/vendor/esm';
import { EventEmitter } from 'events';

// Baileys is ESM-only, the stores reach it through esm.b (stubbed below)
jest.mock('@adiwajshing/baileys', () => ({}));

const GROUP = '120363000000000000@g.us';
const A = { participant: '111@lid', participantAlt: '9411@s.whatsapp.net' };
const B = { participant: '222@lid' };

let counter = 0;

function vote(key: Partial<PollUpdateKeyLike>, options: string[], ts: any) {
  counter += 1;
  return {
    pollUpdateMessageKey: {
      remoteJid: GROUP,
      id: `V${counter}`,
      fromMe: false,
      ...key,
    },
    vote: { selectedOptions: options.map((o) => Buffer.from(o)) },
    senderTimestampMs: ts,
  };
}

function voters(list: any[]): string[] {
  return list
    .map((u) => {
      const key = u.pollUpdateMessageKey;
      if (key.fromMe) {
        return 'me';
      }
      return key.participant || key.remoteJid;
    })
    .sort();
}

function options(update: any): string {
  return update.vote.selectedOptions
    .map((o) => Buffer.from(o.data ?? o).toString())
    .join(',');
}

function jidNormalizedUser(jid: string) {
  if (!jid) {
    return '';
  }
  const [user, server] = jid.split('@');
  return `${user.split(':')[0]}@${
    server === 'c.us' ? 's.whatsapp.net' : server
  }`;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

describe('mergePollUpdates', () => {
  it('keeps two voters', () => {
    const first = mergePollUpdates([], [vote(A, ['x'], 1000)]);
    const result = mergePollUpdates(first, [vote(B, ['y'], 2000)]);
    expect(voters(result)).toEqual(['111@lid', '222@lid']);
  });

  it('replaces only the own vote when a voter changes the vote', () => {
    let result = mergePollUpdates([], [vote(A, ['x'], 1000)]);
    result = mergePollUpdates(result, [vote(B, ['y'], 1500)]);
    result = mergePollUpdates(result, [vote(A, ['z'], 2000)]);
    expect(result).toHaveLength(2);
    const own = result.find(
      (u) => u.pollUpdateMessageKey.participant === '111@lid',
    );
    expect(options(own)).toBe('z');
  });

  it('withdraws the vote on an empty selection', () => {
    let result = mergePollUpdates(
      [],
      [vote(A, ['x'], 1000), vote(B, ['y'], 1100)],
    );
    result = mergePollUpdates(result, [vote(A, [], 2000)]);
    expect(voters(result)).toEqual(['222@lid']);
  });

  it('does not let a late older vote or withdrawal replace a newer vote', () => {
    let result = mergePollUpdates([], [vote(A, ['new'], 5000)]);
    result = mergePollUpdates(result, [vote(A, ['old'], 4000)]);
    expect(result).toHaveLength(1);
    expect(options(result[0])).toBe('new');
    result = mergePollUpdates(result, [vote(A, [], 4500)]);
    expect(result).toHaveLength(1);
  });

  it('counts the same voter as LID then PN (participantAlt on key) once', () => {
    let result = mergePollUpdates(
      [],
      [
        vote(
          { participant: '111@lid', participantAlt: '9411@s.whatsapp.net' },
          ['x'],
          1000,
        ),
      ],
    );
    result = mergePollUpdates(result, [
      vote({ participant: '9411@s.whatsapp.net' }, ['y'], 2000),
    ]);
    expect(result).toHaveLength(1);
    expect(options(result[0])).toBe('y');
  });

  it('counts the same voter as LID then PN via lid map lookup once', () => {
    const map = {
      '111@lid': '9411@s.whatsapp.net',
      '9411@s.whatsapp.net': '111@lid',
    };
    function altOf(id: string) {
      return map[id] ?? null;
    }
    let result = mergePollUpdates(
      [],
      [vote({ participant: '111@lid' }, ['x'], 1000)],
      altOf,
    );
    result = mergePollUpdates(
      result,
      [vote({ participant: '9411:12@s.whatsapp.net' }, ['y'], 2000)],
      altOf,
    );
    expect(result).toHaveLength(1);
    expect(options(result[0])).toBe('y');
  });

  it('treats all fromMe votes as one voter, regardless of device', () => {
    let result = mergePollUpdates(
      [],
      [vote({ fromMe: true, participant: '333@lid' }, ['x'], 1000)],
    );
    result = mergePollUpdates(result, [vote(A, ['x'], 1100)]);
    result = mergePollUpdates(result, [
      vote({ fromMe: true, participant: '9433@s.whatsapp.net' }, ['y'], 2000),
    ]);
    expect(result).toHaveLength(2);
    expect(options(result.find((u) => u.pollUpdateMessageKey.fromMe))).toBe(
      'y',
    );
  });

  it('identifies the voter by remoteJid in a direct chat', () => {
    const dm = '9455@s.whatsapp.net';
    let result = mergePollUpdates([], [vote({ remoteJid: dm }, ['x'], 1)]);
    result = mergePollUpdates(result, [vote({ remoteJid: dm }, ['y'], 2)]);
    expect(result).toHaveLength(1);
    expect(options(result[0])).toBe('y');
  });

  it('does not merge group voters by the group remoteJid', () => {
    const result = mergePollUpdates(
      [],
      [
        vote({ participant: '1@lid' }, ['x'], 1),
        vote({ participant: '2@lid' }, ['x'], 2),
      ],
    );
    expect(result).toHaveLength(2);
  });

  it('compares Long and JSON-Long senderTimestampMs numerically', () => {
    let result = mergePollUpdates(
      [],
      [vote(A, ['new'], { low: 5000, high: 0, unsigned: true })],
    );
    result = mergePollUpdates(result, [
      vote(A, ['old'], { toNumber: () => 4000 }),
    ]);
    expect(options(result[0])).toBe('new');
    expect(pollUpdateTimestamp(vote(A, ['x'], { low: 1, high: 1 }))).toBe(
      4294967297,
    );
  });

  it('does not mutate its inputs', () => {
    const existing = [vote(A, ['x'], 1)];
    const incoming = [vote(B, ['y'], 2)];
    const existingCopy = existing.slice();
    const incomingCopy = incoming.slice();
    mergePollUpdates(existing, incoming);
    expect(existing).toEqual(existingCopy);
    expect(incoming).toEqual(incomingCopy);
  });

  it('accumulates five voters', () => {
    let result = [];
    for (let i = 1; i <= 4; i++) {
      result = mergePollUpdates(result, [
        vote({ participant: `${i}00@lid` }, ['opt'], i * 100),
      ]);
    }
    result = mergePollUpdates(result, [
      vote({ fromMe: true, participant: '999@lid' }, ['opt'], 999),
    ]);
    expect(result).toHaveLength(5);
  });
});

describe('poll votes in NOWEB stores', () => {
  const originalBaileys = esm.b;

  beforeAll(() => {
    esm.b = {
      jidNormalizedUser: jidNormalizedUser,
      isRealMessage: () => true,
    } as any;
  });

  afterAll(() => {
    esm.b = originalBaileys;
  });

  it('NowebPersistentStore.onMessageUpdate merges votes per voter', async () => {
    const rows = new Map<string, any>();
    const pollKey = {
      remoteJid: GROUP,
      fromMe: true,
      id: 'POLL1',
      participant: '999@lid',
    };
    rows.set('POLL1', {
      key: pollKey,
      message: { pollCreationMessageV3: { name: 'Poll?' } },
      messageTimestamp: 1,
    });
    const messagesRepo = {
      getByJidById: async (jid: string, id: string) =>
        rows.has(id) ? clone(rows.get(id)) : null,
      getById: async (id: string) =>
        rows.has(id) ? clone(rows.get(id)) : null,
      upsertOne: async (m: any) => {
        rows.set(m.key.id, clone(m));
      },
      deleteByJidByIds: jest.fn(),
    };
    const lidMap = { '111@lid': '9411@s.whatsapp.net' };
    const lidRepo = {
      findPNByLid: async (lid: string) => lidMap[lid] ?? null,
      findLidByPN: async (pn: string) =>
        Object.keys(lidMap).find((k) => lidMap[k] === pn) ?? null,
    };
    const storage = {
      getChatRepository: () => ({}),
      getGroupRepository: () => ({}),
      getContactsRepository: () => ({}),
      getMessagesRepository: () => messagesRepo,
      getLabelsRepository: () => ({}),
      getLabelAssociationRepository: () => ({}),
      getLidPNRepository: () => lidRepo,
      getGroupMemberTagsRepository: () => ({}),
    };
    const logger = { warn() {}, debug() {}, info() {}, trace() {} };
    const store = new NowebPersistentStore(
      logger as any,
      storage as any,
      { include: () => true } as any,
    );
    const events = [
      vote({ participant: '111@lid' }, ['a'], 1000),
      vote({ participant: '222@lid' }, ['b'], 1100),
      // A again, via PN
      vote({ participant: '9411@s.whatsapp.net' }, ['c'], 1200),
      vote({ fromMe: true, participant: '999@lid' }, ['a'], 1300),
      vote({ participant: '333@lid' }, ['a'], 1400),
      // withdraw
      vote({ participant: '333@lid' }, [], 1500),
      // late, older
      vote({ participant: '222@lid' }, ['old'], 900),
    ].map((pollUpdate) => ({
      key: pollKey,
      update: { pollUpdates: [pollUpdate] },
    }));

    for (const event of events) {
      const before = event.update.pollUpdates;
      const first = before[0];
      await (store as any).onMessageUpdate([event]);
      // the poll.vote webhook reads update.pollUpdates[0]
      expect(event.update.pollUpdates).toBe(before);
      expect(event.update.pollUpdates).toHaveLength(1);
      expect(event.update.pollUpdates[0]).toBe(first);
    }

    const stored = rows.get('POLL1').pollUpdates;
    const summary = stored
      .map((u) => {
        const key = u.pollUpdateMessageKey;
        return `${key.fromMe ? 'me' : key.participant}=${options(u)}`;
      })
      .sort();
    expect(summary).toEqual(['222@lid=b', '9411@s.whatsapp.net=c', 'me=a']);
    expect(messagesRepo.deleteByJidByIds).not.toHaveBeenCalled();
  });

  it('in-memory store merges votes on messages.update', async () => {
    const logger = {
      warn() {},
      debug() {},
      info() {},
      trace() {},
      child() {
        return this;
      },
    };
    const store = makeInMemoryStore({ logger: logger as any });
    const ev = new EventEmitter();
    store.bind(ev as any);
    const pollKey = { remoteJid: GROUP, fromMe: true, id: 'POLL2' };
    ev.emit('messages.upsert', {
      type: 'append',
      messages: [
        {
          key: pollKey,
          message: { pollCreationMessageV3: { name: 'Poll?' } },
          messageTimestamp: 1,
        },
      ],
    });
    const first = {
      key: pollKey,
      update: { pollUpdates: [vote({ participant: '1@lid' }, ['a'], 1)] },
    };
    const second = {
      key: pollKey,
      update: { pollUpdates: [vote({ participant: '2@lid' }, ['b'], 2)] },
    };
    ev.emit('messages.update', [first]);
    ev.emit('messages.update', [second]);

    expect(second.update.pollUpdates).toHaveLength(1);
    const message = await store.loadMessage(GROUP, 'POLL2');
    expect(message).toBeTruthy();
    expect(voters(message.pollUpdates)).toEqual(['1@lid', '2@lid']);
  });
});
