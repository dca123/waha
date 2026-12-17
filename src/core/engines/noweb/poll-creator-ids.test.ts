import { pollCreatorKeyIds } from '@waha/core/engines/noweb/poll-creator-ids';

const GROUP = '120363000000000000@g.us';
const logger = { trace() {} };

describe('pollCreatorKeyIds', () => {
  it('uses the creation key, the stored poll key and the lid mapping', async () => {
    const ids = await pollCreatorKeyIds(
      { remoteJid: GROUP, id: 'P', fromMe: false, participant: '555@lid' },
      {
        loadMessage: async () => ({
          key: {
            participant: '555@lid',
            participantAlt: '9455@s.whatsapp.net',
          },
        }),
        lidMapping: {
          getPNForLID: async (lid) =>
            lid === '555@lid' ? '9455:3@s.whatsapp.net' : null,
          getLIDForPN: async () => null,
        },
        logger: logger,
      },
    );
    expect(ids).toEqual(['555@lid', '9455@s.whatsapp.net']);
  });

  it('resolves the LID from a PN creator when the poll is not stored', async () => {
    const ids = await pollCreatorKeyIds(
      {
        remoteJid: GROUP,
        id: 'P',
        fromMe: false,
        participant: '9455@s.whatsapp.net',
      },
      {
        loadMessage: async () => null,
        lidMapping: {
          getPNForLID: async () => null,
          getLIDForPN: async (pn) =>
            pn === '9455@s.whatsapp.net' ? '555@lid' : null,
        },
        logger: logger,
      },
    );
    expect(ids).toEqual(['9455@s.whatsapp.net', '555@lid']);
  });

  it('returns an empty list without throwing when nothing is available', async () => {
    const ids = await pollCreatorKeyIds(
      { remoteJid: GROUP, id: 'P', fromMe: true },
      { logger: logger },
    );
    expect(ids).toEqual([]);
  });

  it('ignores failing lookups', async () => {
    const ids = await pollCreatorKeyIds(
      { remoteJid: GROUP, id: 'P', fromMe: false, participant: '555@lid' },
      {
        loadMessage: async () => {
          throw new Error('boom');
        },
        lidMapping: {
          getPNForLID: async () => {
            throw new Error('boom');
          },
          getLIDForPN: async () => null,
        },
        logger: logger,
      },
    );
    expect(ids).toEqual(['555@lid']);
  });
});
