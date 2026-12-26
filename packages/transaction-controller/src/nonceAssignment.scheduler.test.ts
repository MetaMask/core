import { describe, expect, it } from 'vitest';

import { CLIENTS, forEachSchedule } from '../tests/SchedulerWorld.js';

type Integer = (min: number, max: number) => number;

// Two to four sends, each on either network client.
const drawSends = (integer: Integer): string[] =>
  Array.from({ length: integer(2, 4) }, () => CLIENTS[integer(0, 1)]);

/**
 * Safety: two transactions from one account on one chain that the wallet has
 * not marked failed never carry the same nonce. Each test checks this over 100
 * seeded orders of approvals, signatures, node replies and blocks.
 */
describe('nonce assignment under reordering', () => {
  it('gives concurrent sends distinct consecutive nonces', async () => {
    await forEachSchedule(async (world, integer) => {
      const clients = drawSends(integer);
      const blocks = integer(0, 3);
      for (const client of clients) {
        await world.send(client);
      }
      // Held back so blocks also land after transactions are published.
      const mining = Array.from({ length: blocks }, () =>
        world.later('block mined', world.mine, integer(0, 30)),
      );
      await world.settle();
      await Promise.all(mining);

      const { transactions } = world.controller.state;
      expect(
        transactions.filter(({ status }) => status === 'failed'),
      ).toStrictEqual([]);
      expect(
        transactions
          .map(({ txParams }) => Number(txParams.nonce))
          .sort((a, b) => a - b),
      ).toStrictEqual(clients.map((_, index) => index));
    });
  }, 120_000);

  it('keeps live nonces distinct when some publishes are rejected', async () => {
    let failures = 0;
    await forEachSchedule(async (world, integer) => {
      const first = drawSends(integer);
      const second = drawSends(integer);
      world.faults.send = Array.from(
        { length: integer(0, 4) },
        () => integer(0, 1) === 1,
      );
      for (const client of first) {
        await world.send(client);
      }
      // The second wave starts at any point during the first.
      const secondWave = second.map((client) =>
        world.later(`user sends again on ${client}`, () => world.send(client)),
      );
      await world.settle();
      await Promise.all(secondWave);

      const { transactions } = world.controller.state;
      expect(transactions).toHaveLength(first.length + second.length);
      const live = transactions
        .filter(({ status }) => status !== 'failed')
        .map(({ txParams }) => txParams.nonce)
        .filter(Boolean);
      failures += transactions.length - live.length;
      expect(new Set(live).size).toBe(live.length);
    });
    // Guards against a run that never exercised a rejected publish.
    expect(failures).toBeGreaterThan(0);
  }, 120_000);
});
