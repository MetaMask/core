import type { JsonRpcNotification, JsonRpcRequest } from '@metamask/utils';
import { Transform } from 'readable-stream';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import {
  createDuplicateRequestFilterStream,
  THREE_MINUTES,
} from './duplicate-filter-stream.js';

function createTestStream(
  output: JsonRpcRequest[] = [],
  StreamClass = Transform,
): ReturnType<typeof createDuplicateRequestFilterStream> {
  const transformStream = createDuplicateRequestFilterStream();
  const testOutStream = new StreamClass({
    transform: (chunk: JsonRpcRequest, _, callback): void => {
      output.push(chunk);
      callback();
    },
    objectMode: true,
  });

  transformStream.pipe(testOutStream);

  return transformStream;
}

function runStreamTest(
  requests: (JsonRpcRequest | JsonRpcNotification)[] = [],
  advanceTimersTime = 10,
  StreamClass = Transform,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const output: JsonRpcRequest[] = [];
    const testStream = createTestStream(output, StreamClass);

    testStream
      .on('finish', () => resolve(output))
      .on('error', (error) => reject(error as Error));

    requests.forEach((request) => testStream.write(request));
    testStream.end();

    vi.advanceTimersByTime(advanceTimersTime);
  });
}

describe('createDuplicateRequestFilterStream', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 10 });
  });

  it('lets through requests with ids being seen for the first time', async () => {
    const requests = [
      { id: 1, method: 'foo' },
      { id: 2, method: 'bar' },
    ].map((request) => ({ ...request, jsonrpc: '2.0' as const }));

    const expectedOutput = [
      { id: 1, method: 'foo' },
      { id: 2, method: 'bar' },
    ].map((output) => ({ ...output, jsonrpc: '2.0' }));

    const output = await runStreamTest(requests);
    expect(output).toStrictEqual(expectedOutput);
  });

  it('does not let through the request if the id has been seen before', async () => {
    const requests = [
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' }, // duplicate
    ].map((request) => ({ ...request, jsonrpc: '2.0' as const }));

    const expectedOutput = [{ id: 1, method: 'foo' }].map((output) => ({
      ...output,
      jsonrpc: '2.0',
    }));

    const output = await runStreamTest(requests);
    expect(output).toStrictEqual(expectedOutput);
  });

  it("lets through requests if they don't have an id", async () => {
    const requests = [{ method: 'notify1' }, { method: 'notify2' }].map(
      (request) => ({ ...request, jsonrpc: '2.0' as const }),
    );

    const expectedOutput = [{ method: 'notify1' }, { method: 'notify2' }].map(
      (output) => ({ ...output, jsonrpc: '2.0' }),
    );

    const output = await runStreamTest(requests);
    expect(output).toStrictEqual(expectedOutput);
  });

  it('handles a mix of request types', async () => {
    const requests = [
      { id: 1, method: 'foo' },
      { method: 'notify1' },
      { id: 1, method: 'foo' },
      { id: 2, method: 'bar' },
      { method: 'notify2' },
      { id: 2, method: 'bar' },
      { id: 3, method: 'baz' },
    ].map((request) => ({ ...request, jsonrpc: '2.0' as const }));

    const expectedOutput = [
      { id: 1, method: 'foo' },
      { method: 'notify1' },
      { id: 2, method: 'bar' },
      { method: 'notify2' },
      { id: 3, method: 'baz' },
    ].map((output) => ({ ...output, jsonrpc: '2.0' }));

    const output = await runStreamTest(requests);
    expect(output).toStrictEqual(expectedOutput);
  });

  it('expires single id after three minutes', () => {
    const output: JsonRpcRequest[] = [];
    const testStream = createTestStream(output);

    const requests1 = [
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
    ];
    const expectedOutputBeforeExpiryTime = [{ id: 1, method: 'foo' }];

    requests1.forEach((request) => testStream.write(request));
    expect(output).toStrictEqual(expectedOutputBeforeExpiryTime);

    const requests2 = [
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
    ];
    const expectedOutputAfterExpiryTime = [
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
    ];

    vi.advanceTimersByTime(THREE_MINUTES);

    requests2.forEach((request) => testStream.write(request));
    expect(output).toStrictEqual(expectedOutputAfterExpiryTime);
  });

  it('does not expire single id after less than three', () => {
    const output: JsonRpcRequest[] = [];
    const testStream = createTestStream(output);

    const requests1 = [
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
    ];
    const expectedOutputBeforeTimeElapses = [{ id: 1, method: 'foo' }];

    requests1.forEach((request) => testStream.write(request));
    expect(output).toStrictEqual(expectedOutputBeforeTimeElapses);

    const requests2 = [
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
    ];
    const expectedOutputAfterTimeElapses = expectedOutputBeforeTimeElapses;

    vi.advanceTimersByTime(THREE_MINUTES - 1);

    requests2.forEach((request) => testStream.write(request));
    expect(output).toStrictEqual(expectedOutputAfterTimeElapses);
  });

  it('expires multiple ids after three minutes', () => {
    const output: JsonRpcRequest[] = [];
    const testStream = createTestStream(output);

    const requests1 = [
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
      { id: 2, method: 'bar' },
      { id: 2, method: 'bar' },
      { id: 3, method: 'baz' },
      { id: 3, method: 'baz' },
    ];
    const expectedOutputBeforeExpiryTime = [
      { id: 1, method: 'foo' },
      { id: 2, method: 'bar' },
      { id: 3, method: 'baz' },
    ];

    requests1.forEach((request) => testStream.write(request));
    expect(output).toStrictEqual(expectedOutputBeforeExpiryTime);

    const requests2 = [
      { id: 3, method: 'baz' },
      { id: 3, method: 'baz' },
      { id: 2, method: 'bar' },
      { id: 2, method: 'bar' },
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
    ];
    const expectedOutputAfterExpiryTime = [
      { id: 1, method: 'foo' },
      { id: 2, method: 'bar' },
      { id: 3, method: 'baz' },
      { id: 3, method: 'baz' },
      { id: 2, method: 'bar' },
      { id: 1, method: 'foo' },
    ];

    vi.advanceTimersByTime(THREE_MINUTES);

    requests2.forEach((request) => testStream.write(request));
    expect(output).toStrictEqual(expectedOutputAfterExpiryTime);
  });

  it('expires single id in three minute intervals', () => {
    const output: JsonRpcRequest[] = [];
    const testStream = createTestStream(output);

    const requests1 = [
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
    ];
    const expectedOutputBeforeExpiryTime = [{ id: 1, method: 'foo' }];

    requests1.forEach((request) => testStream.write(request));
    expect(output).toStrictEqual(expectedOutputBeforeExpiryTime);

    const requests2 = [
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
    ];
    const expectedOutputAfterFirstExpiryTime = [
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
    ];

    vi.advanceTimersByTime(THREE_MINUTES);

    requests2.forEach((request) => testStream.write(request));
    expect(output).toStrictEqual(expectedOutputAfterFirstExpiryTime);

    const requests3 = [
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
    ];
    const expectedOutputAfterSecondExpiryTime = [
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
      { id: 1, method: 'foo' },
    ];

    vi.advanceTimersByTime(THREE_MINUTES);

    requests3.forEach((request) => testStream.write(request));
    expect(output).toStrictEqual(expectedOutputAfterSecondExpiryTime);
  });

  it('expires somes ids at intervals while not expiring others', () => {
    const output: JsonRpcRequest[] = [];
    const testStream = createTestStream(output);

    const requests1 = [
      { id: 1, method: 'foo' },
      { id: 2, method: 'bar' },
    ];
    const expectedOutputBeforeExpiryTime = [
      { id: 1, method: 'foo' },
      { id: 2, method: 'bar' },
    ];

    requests1.forEach((request) => testStream.write(request));
    expect(output).toStrictEqual(expectedOutputBeforeExpiryTime);

    const requests2 = [{ id: 3, method: 'baz' }];
    const expectedOutputAfterFirstExpiryTime = [
      { id: 1, method: 'foo' },
      { id: 2, method: 'bar' },
      { id: 3, method: 'baz' },
    ];

    vi.advanceTimersByTime(THREE_MINUTES - 1);

    requests2.forEach((request) => testStream.write(request));
    expect(output).toStrictEqual(expectedOutputAfterFirstExpiryTime);

    const requests3 = [
      { id: 1, method: 'foo' },
      { id: 2, method: 'bar' },
      { id: 3, method: 'baz' },
      { id: 4, method: 'buzz' },
    ];
    const expectedOutputAfterSecondExpiryTime = [
      { id: 1, method: 'foo' },
      { id: 2, method: 'bar' },
      { id: 3, method: 'baz' },
      { id: 1, method: 'foo' },
      { id: 2, method: 'bar' },
      { id: 4, method: 'buzz' },
    ];

    vi.advanceTimersByTime(THREE_MINUTES - 1);

    requests3.forEach((request) => testStream.write(request));
    expect(output).toStrictEqual(expectedOutputAfterSecondExpiryTime);
  });

  it('handles running expiry job without seeing any ids', () => {
    const output: JsonRpcRequest[] = [];
    const testStream = createTestStream(output);

    const requests1 = [{ id: 1, method: 'foo' }];
    const expectedOutputBeforeExpiryTime = [{ id: 1, method: 'foo' }];

    requests1.forEach((request) => testStream.write(request));
    expect(output).toStrictEqual(expectedOutputBeforeExpiryTime);

    vi.advanceTimersByTime(THREE_MINUTES + 1);

    expect(output).toStrictEqual(expectedOutputBeforeExpiryTime);
  });
});
