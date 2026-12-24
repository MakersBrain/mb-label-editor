// SPDX-License-Identifier: AGPL-3.0-or-later
import * as printerNode from '@makersbrain/printer-sdk/node';
import { describe, expect, it } from 'vitest';
import {
  EDITOR_PLAN_SOURCE,
  sdkPlanExecutor,
  toSdkPlan,
  type SdkExecutePlan,
  type SdkExecutionPlan,
} from '../src/engine/sdk-executor.js';
import type { ProtocolExecutionTransport, ProtocolPlan } from '../src/engine/sdk-types.js';

/**
 * Story E2-45b: the executor passes the printer module the plan object, with its `Uint8Array` writes, instead of plan
 * JSON. A plan the editor assembled has no `sdkActions` and no `sdkSourceCommit`: the executor still fills them in
 * (`toSdkPlanActions`, `EDITOR_PLAN_SOURCE`), and the module writes the same bytes as it did for the plan JSON the
 * executor gave it before (`toSdkPlanJson` at mb-studio a22c863, recorded below), against the real Node build of the
 * printer module.
 */

/** A plan the editor assembled: every kind of action, with a command that delays after it and a chunked raster. */
const assembled = (): ProtocolPlan => ({
  protocol: 'm-series',
  totalBytes: 11,
  actions: [
    { type: 'job-boundary', phase: 'start', id: 'job-start' },
    { type: 'subscribe', channel: 'printer' },
    {
      type: 'write',
      data: Uint8Array.of(0x1b, 0x40),
      chunkable: false,
      atomic: true,
      logicalChunkSize: 2,
      delayAfterMs: 0,
    },
    {
      type: 'write',
      data: Uint8Array.of(0x1f, 0x11, 0x02),
      chunkable: false,
      atomic: true,
      logicalChunkSize: 3,
      delayAfterMs: 1,
    },
    {
      type: 'write',
      data: Uint8Array.of(1, 2, 3, 4, 5, 6),
      chunkable: true,
      atomic: false,
      logicalChunkSize: 4,
      delayAfterMs: 0,
    },
    { type: 'delay', milliseconds: 1 },
    { type: 'wait-response', channel: 'printer', timeoutMs: 1, fallbackDelayMs: 1 },
    { type: 'job-boundary', phase: 'end', id: 'job-end' },
  ],
});

/** The plan JSON `toSdkPlanJson` wrote for `assembled()` before story E2-45b, which `executePlan` was given. */
const BEFORE =
  '{"protocol":"m-series","source_commit":"mb-studio","actions":[{"action":"job-boundary","kind":"start"},' +
  '{"action":"subscribe-notifications"},{"action":"command-write","name":"editor-command-2","bytes":[27,64],' +
  '"atomic":true},{"action":"command-write","name":"editor-command-3","bytes":[31,17,2],"atomic":true},' +
  '{"action":"delay","milliseconds":1},{"action":"raster-write","bytes":[1,2,3,4,5,6],"logical_chunk":4,' +
  '"delay_after_each_physical_write_ms":0},{"action":"delay","milliseconds":1},{"action":"wait-for-response",' +
  '"timeout_ms":1,"fallback_delay_ms":1,"validation":"any-notification"},{"action":"job-boundary","kind":"end"}]}';

/** A transport of 4-byte writes that records each write with its kind. */
const recording = () => {
  const writes: string[] = [];
  const transport: ProtocolExecutionTransport = {
    payloadLimit: 4,
    subscribeNotifications: async () => false,
    write: async (bytes, _signal, kind) => {
      writes.push(`${kind}:${Array.from(bytes).join(',')}`);
    },
    waitForResponse: async () => ({ kind: 'timeout' }),
  };
  return { writes, transport };
};

describe('the SDK plan executor (E2-45b)', () => {
  it('executes a plan without sdkActions or sdkSourceCommit to the bytes of its plan JSON before', async () => {
    const given: SdkExecutionPlan[] = [];
    const execute = sdkPlanExecutor(((plan, ...rest) => {
      given.push(plan);
      return printerNode.executePlan(plan, ...rest);
    }) as SdkExecutePlan);
    const now = recording();
    const result = await execute(assembled(), now.transport);
    const before = recording();
    const expected = await printerNode.executePlan(BEFORE, { ...before.transport, async disconnect() {} }, {}, null);

    expect(result.status).toBe('completed');
    expect(result).toMatchObject({
      status: expected.status,
      lastCompletedAction: expected.lastCompletedAction,
      bytesWritten: expected.bytesWritten,
    });
    expect(now.writes).toEqual(before.writes);
    expect(now.writes).toEqual(['command:27,64', 'command:31,17,2', 'raster:1,2,3,4', 'raster:5,6']);
    // The module got the plan object, not JSON: the editor's source commit, and each write a Uint8Array.
    expect(given).toHaveLength(1);
    expect(typeof given[0]).toBe('object');
    expect(given[0].source_commit).toBe(EDITOR_PLAN_SOURCE);
    for (const action of given[0].actions) if ('bytes' in action) expect(action.bytes).toBeInstanceOf(Uint8Array);
    expect(
      JSON.stringify(given[0], (_key, value: unknown) => (value instanceof Uint8Array ? Array.from(value) : value)),
    ).toBe(BEFORE);
  });

  it("passes a module plan's own actions and source commit as they are", () => {
    const actions = [
      { action: 'command-write' as const, name: 'init', bytes: Uint8Array.of(0x1b, 0x40), atomic: true },
    ];
    const plan = toSdkPlan({
      protocol: 'm110',
      actions: [],
      totalBytes: 2,
      sdkActions: actions,
      sdkSourceCommit: 'abc',
    });
    expect(plan).toEqual({ protocol: 'm110', source_commit: 'abc', actions });
    expect(plan.actions).toBe(actions);
  });

  it('turns writes given as arrays of numbers into Uint8Arrays', () => {
    const plan = toSdkPlan({
      protocol: 'm110',
      actions: [],
      totalBytes: 2,
      sdkActions: [{ action: 'command-write', name: 'init', bytes: [0x1b, 0x40], atomic: true }],
    });
    expect(plan.actions).toEqual([
      { action: 'command-write', name: 'init', bytes: Uint8Array.of(0x1b, 0x40), atomic: true },
    ]);
  });
});
