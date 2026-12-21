// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebBluetoothTransport, WebUsbTransport } from '../src/output/transports/browser-transports.js';

beforeEach(() => vi.stubGlobal('isSecureContext', true));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function bluetooth(flowControl?: 'phomemo-credit') {
  const listeners = new Set<(event: Event) => void>();
  const characteristic = {
    startNotifications: vi.fn(async () => characteristic),
    writeValueWithoutResponse: vi.fn(async (_bytes: BufferSource) => {}),
    addEventListener: (_: string, listener: (event: Event) => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: (event: Event) => void) => listeners.delete(listener),
  };
  const server = {
    getPrimaryService: async () => ({ getCharacteristic: async () => characteristic }),
    disconnect: vi.fn(),
  };
  const transport = new WebBluetoothTransport(
    { service: 'service', writeCharacteristic: 'write', notifyCharacteristic: 'notify', flowControl },
    { requestDevice: async () => ({ gatt: { connected: true, connect: async () => server, disconnect: vi.fn() } }) },
  );
  return {
    transport,
    characteristic,
    listeners,
    emit: (...value: number[]) => {
      for (const listener of listeners)
        listener({ target: { value: new DataView(Uint8Array.from(value).buffer) } } as unknown as Event);
    },
  };
}

function usb() {
  const reads: ((value: { data: DataView }) => void)[] = [];
  const device = {
    opened: true,
    configuration: {
      interfaces: [
        {
          interfaceNumber: 0,
          alternates: [
            {
              alternateSetting: 0,
              endpoints: [
                { direction: 'out' as const, type: 'bulk', endpointNumber: 1, packetSize: 64 },
                { direction: 'in' as const, type: 'bulk', endpointNumber: 2, packetSize: 64 },
              ],
            },
          ],
        },
      ],
    },
    open: vi.fn(async () => {}),
    selectConfiguration: vi.fn(async () => {}),
    claimInterface: vi.fn(async () => {}),
    selectAlternateInterface: vi.fn(async () => {}),
    transferOut: vi.fn(async () => ({ status: 'ok' })),
    transferIn: vi.fn(() => new Promise<{ data: DataView }>((resolve) => reads.push(resolve))),
    close: vi.fn(async () => {}),
  };
  return {
    transport: new WebUsbTransport({ filters: [] }, { requestDevice: async () => device }),
    device,
    reply: (index: number, value: number) => reads[index]({ data: new DataView(Uint8Array.of(value).buffer) }),
  };
}

describe('Bluetooth notification lifecycle', () => {
  it('does not duplicate replies after repeated or concurrent subscriptions', async () => {
    const { transport, characteristic, emit } = bluetooth();
    await transport.connect();
    await Promise.all([transport.subscribe('printer'), transport.subscribe('printer')]);
    emit(1);
    expect([...(await transport.waitResponse('printer', 100))]).toEqual([1]);
    await transport.subscribe('printer');
    emit(2);
    expect([...(await transport.waitResponse('printer', 100))]).toEqual([2]);
    expect(characteristic.startNotifications).toHaveBeenCalledTimes(1);
    await transport.disconnect();
  });

  it('removes listeners and queued replies before reconnecting', async () => {
    const { transport, listeners, emit } = bluetooth();
    await transport.connect();
    await transport.subscribe('printer');
    emit(1);
    await transport.disconnect();
    expect(listeners.size).toBe(0);
    await transport.connect();
    await transport.subscribe('printer');
    emit(2);
    expect([...(await transport.waitResponse('printer', 100))]).toEqual([2]);
    await transport.disconnect();
  });

  it('allows retrying a failed notification subscription', async () => {
    const { transport, characteristic, listeners } = bluetooth();
    characteristic.startNotifications.mockRejectedValueOnce(new Error('Unavailable'));
    await transport.connect();
    await expect(transport.subscribe('printer')).rejects.toThrow('Unavailable');
    expect(listeners.size).toBe(0);
    await transport.subscribe('printer');
    expect(listeners.size).toBe(1);
    await transport.disconnect();
  });
});

describe('M110S Bluetooth flow control', () => {
  it('gates each write, honours the advertised size and keeps grants out of status replies', async () => {
    const { transport, emit, characteristic } = bluetooth('phomemo-credit');
    await transport.connect();
    const write = characteristic.writeValueWithoutResponse;
    const first = transport.write(Uint8Array.of(1));
    await Promise.resolve();
    expect(write).not.toHaveBeenCalled();
    emit(2, 64, 0);
    emit(1, 2);
    emit(0x1a, 4, 0xa2);
    await first;
    await transport.write(Uint8Array.of(2));
    expect(transport.physicalWriteLimit).toBe(64);
    expect([...(await transport.waitResponse('printer', 100))]).toEqual([0x1a, 4, 0xa2]);
    const third = transport.write(Uint8Array.of(3));
    await Promise.resolve();
    expect(write).toHaveBeenCalledTimes(2);
    emit(1, 1);
    await third;
    expect(write).toHaveBeenCalledTimes(3);
    await transport.disconnect();
  });

  it('cancels or times out missing grants and discards leftover credits on disconnect', async () => {
    vi.useFakeTimers();
    const { transport, emit, characteristic } = bluetooth('phomemo-credit');
    await transport.connect();
    emit(1, 2);
    await transport.disconnect();
    await transport.connect();
    const controller = new AbortController();
    const waiting = transport.write(Uint8Array.of(1), controller.signal);
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    const timeout = expect(transport.write(Uint8Array.of(2))).rejects.toThrow(/write credit/);
    await vi.advanceTimersByTimeAsync(5000);
    await timeout;
    const pending = transport.write(Uint8Array.of(3));
    await transport.disconnect();
    await expect(pending).rejects.toMatchObject({ code: 'device-disconnected' });
    expect(characteristic.writeValueWithoutResponse).not.toHaveBeenCalled();
  });

  it('keeps the grant if a write is cancelled or too large before delivery', async () => {
    const { transport, emit, characteristic } = bluetooth('phomemo-credit');
    await transport.connect();
    const controller = new AbortController();
    const waiting = transport.write(Uint8Array.of(1), controller.signal);
    emit(1, 1);
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    emit(2, 64, 0);
    await expect(transport.write(new Uint8Array(65))).rejects.toThrow(/exceeds/);
    await transport.write(Uint8Array.of(2));
    expect(characteristic.writeValueWithoutResponse).toHaveBeenCalledTimes(1);
    await transport.disconnect();
  });

  it('does not retry a possibly accepted fragment', async () => {
    const { transport, emit, characteristic } = bluetooth('phomemo-credit');
    await transport.connect();
    emit(1, 3);
    characteristic.writeValueWithoutResponse.mockRejectedValueOnce(
      new Error('GATT operation failed for unknown reason'),
    );
    await expect(transport.write(new Uint8Array(100))).rejects.toThrow(/unknown reason/);
    expect(characteristic.writeValueWithoutResponse).toHaveBeenCalledTimes(1);
    await transport.disconnect();
  });
});

describe('USB pending reads', () => {
  it('reuses the pending transfer after timeout so the next response is not lost', async () => {
    vi.useFakeTimers();
    const { transport, device, reply } = usb();
    await transport.connect();
    const first = expect(transport.waitResponse('printer', 20)).rejects.toMatchObject({ code: 'response-timeout' });
    await vi.advanceTimersByTimeAsync(20);
    await first;
    const next = transport.waitResponse('printer', 100);
    expect(device.transferIn).toHaveBeenCalledTimes(1);
    reply(0, 2);
    expect([...(await next)]).toEqual([2]);
    await transport.disconnect();
  });

  it('preserves a reply arriving between cancellation and the next waiter', async () => {
    const { transport, device, reply } = usb();
    await transport.connect();
    const controller = new AbortController();
    const first = expect(transport.waitResponse('printer', 100, undefined, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    controller.abort();
    await first;
    reply(0, 3);
    await Promise.resolve();
    expect([...(await transport.waitResponse('printer', 100))]).toEqual([3]);
    expect(device.transferIn).toHaveBeenCalledTimes(1);
    await transport.disconnect();
  });

  it('does not reuse a previous connection pending read after reconnecting', async () => {
    const { transport, device, reply } = usb();
    await transport.connect();
    const controller = new AbortController();
    const first = expect(transport.waitResponse('printer', 100, undefined, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    controller.abort();
    await first;
    await transport.disconnect();
    await transport.connect();
    const next = transport.waitResponse('printer', 100);
    expect(device.transferIn).toHaveBeenCalledTimes(2);
    reply(0, 1);
    reply(1, 2);
    expect([...(await next)]).toEqual([2]);
    expect(device.close).toHaveBeenCalledTimes(1);
    await transport.disconnect();
  });
});
