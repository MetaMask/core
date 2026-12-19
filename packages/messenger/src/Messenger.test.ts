import type { Patch } from 'immer';
import { describe, expect, it, vi } from 'vitest';

import { Messenger, MOCK_ANY_NAMESPACE } from './Messenger.js';
import type { ActionConstraint } from './Messenger.js';
import type { MockAnyNamespace } from './Messenger.js';

describe('Messenger', () => {
  describe('registerActionHandler and call', () => {
    it('allows registering and calling an action handler', () => {
      type CountAction = {
        type: 'Fixture:count';
        handler: (increment: number) => void;
      };
      const messenger = new Messenger<'Fixture', CountAction, never>({
        namespace: 'Fixture',
      });

      let count = 0;
      messenger.registerActionHandler('Fixture:count', (increment: number) => {
        count += increment;
      });
      messenger.call('Fixture:count', 1);

      expect(count).toBe(1);
    });

    it('allows registering and calling an action handler for a different namespace using MOCK_ANY_NAMESPACE', () => {
      type CountAction = {
        type: 'Fixture:count';
        handler: (increment: number) => void;
      };
      const messenger = new Messenger<MockAnyNamespace, CountAction, never>({
        namespace: MOCK_ANY_NAMESPACE,
      });

      let count = 0;
      messenger.registerActionHandler('Fixture:count', (increment: number) => {
        count += increment;
      });
      messenger.call('Fixture:count', 1);

      expect(count).toBe(1);
    });

    it('automatically delegates actions to parent upon registration', () => {
      type CountAction = {
        type: 'Fixture:count';
        handler: (increment: number) => void;
      };
      const parentMessenger = new Messenger<'Parent', CountAction, never>({
        namespace: 'Parent',
      });
      const messenger = new Messenger<
        'Fixture',
        CountAction,
        never,
        typeof parentMessenger
      >({
        namespace: 'Fixture',
        parent: parentMessenger,
      });

      let count = 0;
      messenger.registerActionHandler('Fixture:count', (increment: number) => {
        count += increment;
      });
      parentMessenger.call('Fixture:count', 1);

      expect(count).toBe(1);
    });

    it('allows registering and calling multiple different action handlers', () => {
      // These 'Other' types are included to demonstrate that messenger generics can indeed be unions
      // of actions and events from different modules.
      type GetOtherState = {
        type: `OtherController:getState`;
        handler: () => { stuff: string };
      };

      type OtherStateChange = {
        type: `OtherController:stateChange`;
        payload: [{ stuff: string }, Patch[]];
      };

      type MessageAction =
        | { type: 'Fixture:concat'; handler: (message: string) => void }
        | { type: 'Fixture:reset'; handler: (initialMessage: string) => void };
      const messenger = new Messenger<
        'Fixture',
        MessageAction | GetOtherState,
        OtherStateChange
      >({ namespace: 'Fixture' });

      let message = '';
      messenger.registerActionHandler(
        'Fixture:reset',
        (initialMessage: string) => {
          message = initialMessage;
        },
      );

      messenger.registerActionHandler('Fixture:concat', (input: string) => {
        message += input;
      });

      messenger.call('Fixture:reset', 'hello');
      messenger.call('Fixture:concat', ', world');

      expect(message).toBe('hello, world');
    });

    it('allows registering and calling an action handler with no parameters', () => {
      type IncrementAction = { type: 'Fixture:increment'; handler: () => void };
      const messenger = new Messenger<'Fixture', IncrementAction, never>({
        namespace: 'Fixture',
      });

      let count = 0;
      messenger.registerActionHandler('Fixture:increment', () => {
        count += 1;
      });
      messenger.call('Fixture:increment');

      expect(count).toBe(1);
    });

    it('allows registering and calling an action handler with multiple parameters', () => {
      type MessageAction = {
        type: 'Fixture:message';
        handler: (to: string, message: string) => void;
      };
      const messenger = new Messenger<'Fixture', MessageAction, never>({
        namespace: 'Fixture',
      });

      const messages: Record<string, string> = {};
      messenger.registerActionHandler('Fixture:message', (to, message) => {
        messages[to] = message;
      });
      messenger.call('Fixture:message', '0x123', 'hello');

      expect(messages['0x123']).toBe('hello');
    });

    it('allows registering and calling an action handler with a return value', () => {
      type AddAction = {
        type: 'Fixture:add';
        handler: (a: number, b: number) => number;
      };
      const messenger = new Messenger<'Fixture', AddAction, never>({
        namespace: 'Fixture',
      });

      messenger.registerActionHandler('Fixture:add', (a, b) => {
        return a + b;
      });
      const result = messenger.call('Fixture:add', 5, 10);

      expect(result).toBe(15);
    });

    it('does not allow registering multiple action handlers under the same name', () => {
      type PingAction = { type: 'Fixture:ping'; handler: () => void };
      const messenger = new Messenger<'Fixture', PingAction, never>({
        namespace: 'Fixture',
      });

      messenger.registerActionHandler('Fixture:ping', () => undefined);

      expect(() => {
        messenger.registerActionHandler('Fixture:ping', () => undefined);
      }).toThrow('A handler for Fixture:ping has already been registered');
    });

    it('allows overriding the action handler in child classes', () => {
      type Action = { type: 'Fixture:ping'; handler: () => string };

      const handler = vi.fn().mockReturnValue('foo');

      class CustomMessenger extends Messenger<'Fixture', Action> {
        protected getAction(
          _actionType: Action['type'],
        ): ActionConstraint['handler'] | undefined {
          return handler;
        }
      }

      const messenger = new CustomMessenger({
        namespace: 'Fixture',
      });

      const realHandler = vi.fn().mockReturnValue('bar');
      messenger.registerActionHandler('Fixture:ping', realHandler);

      expect(messenger.call('Fixture:ping')).toBe('foo');
      expect(handler).toHaveBeenCalled();
      expect(realHandler).not.toHaveBeenCalled();
    });

    it('throws when calling unregistered action', () => {
      type PingAction = { type: 'Fixture:ping'; handler: () => void };
      const messenger = new Messenger<'Fixture', PingAction, never>({
        namespace: 'Fixture',
      });

      expect(() => {
        messenger.call('Fixture:ping');
      }).toThrow('A handler for Fixture:ping has not been registered');
    });

    it('throws when registering an action handler for a different namespace', () => {
      type CountAction = {
        type: 'Fixture:count';
        handler: (increment: number) => void;
      };
      const messenger = new Messenger<'Different', CountAction, never>({
        namespace: 'Different',
      });

      expect(() =>
        // @ts-expect-error Intentionally invalid parameter
        messenger.registerActionHandler('Fixture:count', vi.fn()),
      ).toThrow(
        `Only allowed registering action handlers prefixed by 'Different:'`,
      );
    });

    it('throws when unregistering an action handler for a different namespace', () => {
      type CountAction = {
        type: 'Source:count';
        handler: (increment: number) => void;
      };
      const sourceMessenger = new Messenger<'Source', CountAction, never>({
        namespace: 'Source',
      });
      const messenger = new Messenger<'Destination', CountAction, never>({
        namespace: 'Destination',
      });
      sourceMessenger.delegate({ actions: ['Source:count'], messenger });

      expect(() =>
        // @ts-expect-error Intentionally invalid parameter
        messenger.unregisterActionHandler('Source:count'),
      ).toThrow(
        `Only allowed unregistering action handlers prefixed by 'Destination:'`,
      );
    });

    it('throws when calling an action from a different namespace that has been unregistered using MOCK_ANY_NAMESPACE', () => {
      type PingAction = { type: 'Fixture:ping'; handler: () => void };
      const messenger = new Messenger<MockAnyNamespace, PingAction, never>({
        namespace: MOCK_ANY_NAMESPACE,
      });

      expect(() => {
        messenger.call('Fixture:ping');
      }).toThrow('A handler for Fixture:ping has not been registered');

      let pingCount = 0;
      messenger.registerActionHandler('Fixture:ping', () => {
        pingCount += 1;
      });

      messenger.unregisterActionHandler('Fixture:ping');

      expect(() => {
        messenger.call('Fixture:ping');
      }).toThrow('A handler for Fixture:ping has not been registered');
      expect(pingCount).toBe(0);
    });

    it('throws when calling an action that has been unregistered', () => {
      type PingAction = { type: 'Fixture:ping'; handler: () => void };
      const messenger = new Messenger<'Fixture', PingAction, never>({
        namespace: 'Fixture',
      });

      expect(() => {
        messenger.call('Fixture:ping');
      }).toThrow('A handler for Fixture:ping has not been registered');

      let pingCount = 0;
      messenger.registerActionHandler('Fixture:ping', () => {
        pingCount += 1;
      });

      messenger.unregisterActionHandler('Fixture:ping');

      expect(() => {
        messenger.call('Fixture:ping');
      }).toThrow('A handler for Fixture:ping has not been registered');
      expect(pingCount).toBe(0);
    });

    it('throws when calling an action after actions have been reset', () => {
      type PingAction = { type: 'Fixture:ping'; handler: () => void };
      const messenger = new Messenger<'Fixture', PingAction, never>({
        namespace: 'Fixture',
      });

      expect(() => {
        messenger.call('Fixture:ping');
      }).toThrow('A handler for Fixture:ping has not been registered');

      let pingCount = 0;
      messenger.registerActionHandler('Fixture:ping', () => {
        pingCount += 1;
      });

      messenger.clearActions();

      expect(() => {
        messenger.call('Fixture:ping');
      }).toThrow('A handler for Fixture:ping has not been registered');
      expect(pingCount).toBe(0);
    });

    it('throws when calling a delegated action after actions have been reset', () => {
      type PingAction = { type: 'Fixture:ping'; handler: () => void };
      const messenger = new Messenger<'Fixture', PingAction, never>({
        namespace: 'Fixture',
      });
      let pingCount = 0;
      messenger.registerActionHandler('Fixture:ping', () => {
        pingCount += 1;
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        PingAction,
        never
      >({
        namespace: 'Destination',
      });
      messenger.delegate({
        messenger: delegatedMessenger,
        actions: ['Fixture:ping'],
      });

      messenger.clearActions();

      expect(() => {
        delegatedMessenger.call('Fixture:ping');
      }).toThrow('A handler for Fixture:ping has not been registered');
      expect(pingCount).toBe(0);
    });
  });

  describe('getRegisteredActionTypes', () => {
    it('returns an empty array when no actions are registered', () => {
      type PingAction = { type: 'Fixture:ping'; handler: () => void };
      const messenger = new Messenger<'Fixture', PingAction, never>({
        namespace: 'Fixture',
      });

      expect(messenger.getRegisteredActionTypes()).toStrictEqual([]);
    });

    it('returns the types of registered actions', () => {
      type MessageAction =
        | { type: 'Fixture:concat'; handler: (message: string) => void }
        | { type: 'Fixture:reset'; handler: (initialMessage: string) => void };
      const messenger = new Messenger<'Fixture', MessageAction, never>({
        namespace: 'Fixture',
      });

      messenger.registerActionHandler('Fixture:concat', () => undefined);
      messenger.registerActionHandler('Fixture:reset', () => undefined);

      expect(messenger.getRegisteredActionTypes()).toStrictEqual([
        'Fixture:concat',
        'Fixture:reset',
      ]);
    });

    it('no longer includes an action type after it is unregistered', () => {
      type MessageAction =
        | { type: 'Fixture:concat'; handler: (message: string) => void }
        | { type: 'Fixture:reset'; handler: (initialMessage: string) => void };
      const messenger = new Messenger<'Fixture', MessageAction, never>({
        namespace: 'Fixture',
      });

      messenger.registerActionHandler('Fixture:concat', () => undefined);
      messenger.registerActionHandler('Fixture:reset', () => undefined);
      messenger.unregisterActionHandler('Fixture:concat');

      expect(messenger.getRegisteredActionTypes()).toStrictEqual([
        'Fixture:reset',
      ]);
    });

    it('includes actions delegated in from another messenger', () => {
      type CountAction = {
        type: 'Source:count';
        handler: (increment: number) => void;
      };
      const sourceMessenger = new Messenger<'Source', CountAction, never>({
        namespace: 'Source',
      });
      const messenger = new Messenger<'Destination', CountAction, never>({
        namespace: 'Destination',
      });
      sourceMessenger.registerActionHandler('Source:count', () => undefined);
      sourceMessenger.delegate({ actions: ['Source:count'], messenger });

      expect(messenger.getRegisteredActionTypes()).toStrictEqual([
        'Source:count',
      ]);
    });
  });

  describe('buildChild', () => {
    it('delegates actions to children', () => {
      type PingAction = { type: 'Fixture:ping'; handler: () => string };
      const messenger = new Messenger<MockAnyNamespace, PingAction, never>({
        namespace: MOCK_ANY_NAMESPACE,
      });

      messenger.registerActionHandler('Fixture:ping', () => 'pong');

      const childMessenger = messenger.buildChild({
        namespace: 'ChildMessenger',
        actions: ['Fixture:ping'],
      });

      expect(childMessenger.call('Fixture:ping')).toBe('pong');
    });

    it('delegates events to children', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<MockAnyNamespace, never, MessageEvent>({
        namespace: MOCK_ANY_NAMESPACE,
      });

      const childMessenger = messenger.buildChild({
        namespace: 'ChildMessenger',
        events: ['Fixture:message'],
      });

      const handler = vi.fn();
      childMessenger.subscribe('Fixture:message', handler);
      messenger.publish('Fixture:message', 'hello');

      expect(handler).toHaveBeenCalledWith('hello');
    });
  });

  describe('publish and subscribe', () => {
    it('publishes event to subscriber', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const handler = vi.fn();
      messenger.subscribe('Fixture:message', handler);
      messenger.publish('Fixture:message', 'hello');

      expect(handler).toHaveBeenCalledWith('hello');
      expect(handler.mock.calls).toHaveLength(1);
    });

    it('publishes event from different namespace using MOCK_ANY_NAMESPACE', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<MockAnyNamespace, never, MessageEvent>({
        namespace: MOCK_ANY_NAMESPACE,
      });

      const handler = vi.fn();
      messenger.subscribe('Fixture:message', handler);
      messenger.publish('Fixture:message', 'hello');

      expect(handler).toHaveBeenCalledWith('hello');
      expect(handler.mock.calls).toHaveLength(1);
    });

    it('automatically delegates events to parent upon first publish', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const parentMessenger = new Messenger<'Parent', never, MessageEvent>({
        namespace: 'Parent',
      });
      const messenger = new Messenger<
        'Fixture',
        never,
        MessageEvent,
        typeof parentMessenger
      >({
        namespace: 'Fixture',
        parent: parentMessenger,
      });

      const handler = vi.fn();
      parentMessenger.subscribe('Fixture:message', handler);
      messenger.publish('Fixture:message', 'hello');

      expect(handler).toHaveBeenCalledWith('hello');
      expect(handler.mock.calls).toHaveLength(1);
    });

    it('allows publishing multiple different events to subscriber', () => {
      type MessageEvent =
        | { type: 'Fixture:message'; payload: [string] }
        | { type: 'Fixture:ping'; payload: [] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const messageHandler = vi.fn();
      const pingHandler = vi.fn();
      messenger.subscribe('Fixture:message', messageHandler);
      messenger.subscribe('Fixture:ping', pingHandler);

      messenger.publish('Fixture:message', 'hello');
      messenger.publish('Fixture:ping');

      expect(messageHandler).toHaveBeenCalledWith('hello');
      expect(messageHandler.mock.calls).toHaveLength(1);
      expect(pingHandler).toHaveBeenCalledWith();
      expect(pingHandler.mock.calls).toHaveLength(1);
    });

    it('publishes event with no payload to subscriber', () => {
      type PingEvent = { type: 'Fixture:ping'; payload: [] };
      const messenger = new Messenger<'Fixture', never, PingEvent>({
        namespace: 'Fixture',
      });

      const handler = vi.fn();
      messenger.subscribe('Fixture:ping', handler);
      messenger.publish('Fixture:ping');

      expect(handler).toHaveBeenCalledWith();
      expect(handler.mock.calls).toHaveLength(1);
    });

    it('publishes event with multiple payload parameters to subscriber', () => {
      type MessageEvent = {
        type: 'Fixture:message';
        payload: [string, string];
      };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const handler = vi.fn();
      messenger.subscribe('Fixture:message', handler);
      messenger.publish('Fixture:message', 'hello', 'there');

      expect(handler).toHaveBeenCalledWith('hello', 'there');
      expect(handler.mock.calls).toHaveLength(1);
    });

    it('publishes event once to subscriber even if subscribed multiple times', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const handler = vi.fn();
      messenger.subscribe('Fixture:message', handler);
      messenger.subscribe('Fixture:message', handler);
      messenger.publish('Fixture:message', 'hello');

      expect(handler).toHaveBeenCalledWith('hello');
      expect(handler.mock.calls).toHaveLength(1);
    });

    it('publishes event to many subscribers', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const handler1 = vi.fn();
      const handler2 = vi.fn();
      messenger.subscribe('Fixture:message', handler1);
      messenger.subscribe('Fixture:message', handler2);
      messenger.publish('Fixture:message', 'hello');

      expect(handler1).toHaveBeenCalledWith('hello');
      expect(handler1.mock.calls).toHaveLength(1);
      expect(handler2).toHaveBeenCalledWith('hello');
      expect(handler2.mock.calls).toHaveLength(1);
    });

    it('only delivers events published after a subscription starts', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });
      const lateSubscriber = vi.fn();
      messenger.subscribeOnce('Fixture:message', () => {
        messenger.publish('Fixture:message', 'before');
        messenger.subscribe('Fixture:message', lateSubscriber);
        messenger.publish('Fixture:message', 'after');
      });

      messenger.publish('Fixture:message', 'first');

      expect(lateSubscriber.mock.calls).toStrictEqual([['after']]);
    });

    it('does not deliver the current event to a handler that resubscribes itself', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });
      const handler = vi.fn();
      handler.mockImplementationOnce(() => {
        messenger.unsubscribe('Fixture:message', handler);
        messenger.subscribe('Fixture:message', handler);
      });
      messenger.subscribe('Fixture:message', handler);

      messenger.publish('Fixture:message', 'first');
      messenger.publish('Fixture:message', 'second');

      expect(handler.mock.calls).toStrictEqual([['first'], ['second']]);
    });

    it('keeps an existing handler in order when it is registered again during delivery', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });
      const handler = vi.fn();
      const last = vi.fn();
      messenger.subscribeOnce('Fixture:message', () => {
        messenger.subscribe('Fixture:message', handler);
      });
      messenger.subscribe('Fixture:message', handler);
      messenger.subscribe('Fixture:message', last);

      messenger.publish('Fixture:message', 'hello');

      expect(handler).toHaveBeenCalledExactlyOnceWith('hello');
      expect(last).toHaveBeenCalledExactlyOnceWith('hello');
    });

    it('skips a selector unsubscribed by an earlier handler during publication', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });
      const handler = vi.fn();
      const selector = vi.fn((message: string) => message.length);
      messenger.subscribe('Fixture:message', () => {
        messenger.unsubscribe('Fixture:message', handler);
      });
      messenger.subscribe('Fixture:message', handler, selector);

      messenger.publish('Fixture:message', 'hello');

      expect(selector).not.toHaveBeenCalled();
      expect(handler).not.toHaveBeenCalled();
    });

    it('defers a re-entrant publish of the same event until the current publish finishes', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const calls: string[] = [];
      let republished = false;
      messenger.subscribe('Fixture:message', (message) => {
        calls.push(`first:${message}`);
        if (!republished) {
          republished = true;
          messenger.publish('Fixture:message', 'second');
        }
      });
      messenger.subscribe('Fixture:message', (message) => {
        calls.push(`second:${message}`);
      });

      messenger.publish('Fixture:message', 'first');

      expect(calls).toStrictEqual([
        'first:first',
        'second:first',
        'first:second',
        'second:second',
      ]);
    });

    it('drains multiple re-entrant publishes of the same event in order', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const received: string[] = [];
      let done = false;
      messenger.subscribe('Fixture:message', (message) => {
        received.push(message);
        if (!done) {
          done = true;
          messenger.publish('Fixture:message', 'b');
          messenger.publish('Fixture:message', 'c');
        }
      });

      messenger.publish('Fixture:message', 'a');

      expect(received).toStrictEqual(['a', 'b', 'c']);
    });

    it('runs a re-entrant publish of a different event inline', () => {
      type MessageEvent =
        | { type: 'Fixture:a'; payload: [] }
        | { type: 'Fixture:b'; payload: [] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const calls: string[] = [];
      messenger.subscribe('Fixture:a', () => {
        calls.push('a:start');
        messenger.publish('Fixture:b');
        calls.push('a:end');
      });
      messenger.subscribe('Fixture:b', () => {
        calls.push('b');
      });

      messenger.publish('Fixture:a');

      expect(calls).toStrictEqual(['a:start', 'b', 'a:end']);
    });

    it('defers a re-entrant publish that crosses a delegated messenger', () => {
      type ExampleEvent = { type: 'Source:event'; payload: [string] };
      const source = new Messenger<'Source', never, ExampleEvent>({
        namespace: 'Source',
      });
      const delegatee = new Messenger<'Destination', never, ExampleEvent>({
        namespace: 'Destination',
      });
      source.delegate({ messenger: delegatee, events: ['Source:event'] });

      const calls: string[] = [];
      let republished = false;
      delegatee.subscribe('Source:event', (message) => {
        calls.push(`delegatee:${message}`);
        if (!republished) {
          republished = true;
          source.publish('Source:event', 'second');
        }
      });
      source.subscribe('Source:event', (message) => {
        calls.push(`source:${message}`);
      });

      source.publish('Source:event', 'first');

      expect(calls).toStrictEqual([
        'delegatee:first',
        'source:first',
        'delegatee:second',
        'source:second',
      ]);
    });

    describe('on first state change with an initial payload function registered', () => {
      it('publishes event if selected payload differs', () => {
        const state = {
          propA: 1,
          propB: 1,
        };
        type MessageEvent = {
          type: 'Fixture:complexMessage';
          payload: [typeof state];
        };
        const messenger = new Messenger<'Fixture', never, MessageEvent>({
          namespace: 'Fixture',
        });
        messenger.registerInitialEventPayload({
          eventType: 'Fixture:complexMessage',
          getPayload: () => [state],
        });
        const handler = vi.fn();
        messenger.subscribe(
          'Fixture:complexMessage',
          handler,
          (obj) => obj.propA,
        );

        state.propA += 1;
        messenger.publish('Fixture:complexMessage', state);

        expect(handler.mock.calls[0]).toStrictEqual([2, 1]);
        expect(handler.mock.calls).toHaveLength(1);
      });

      it('does not publish event if selected payload is the same', () => {
        const state = {
          propA: 1,
          propB: 1,
        };
        type MessageEvent = {
          type: 'Fixture:complexMessage';
          payload: [typeof state];
        };
        const messenger = new Messenger<'Fixture', never, MessageEvent>({
          namespace: 'Fixture',
        });
        messenger.registerInitialEventPayload({
          eventType: 'Fixture:complexMessage',
          getPayload: () => [state],
        });
        const handler = vi.fn();
        messenger.subscribe(
          'Fixture:complexMessage',
          handler,
          (obj) => obj.propA,
        );

        messenger.publish('Fixture:complexMessage', state);

        expect(handler.mock.calls).toHaveLength(0);
      });
    });

    describe('on first state change with an initial payload function from another namespace registered (using MOCK_ANY_NAMESPACE)', () => {
      it('publishes event if selected payload differs', () => {
        const state = {
          propA: 1,
          propB: 1,
        };
        type MessageEvent = {
          type: 'Fixture:complexMessage';
          payload: [typeof state];
        };
        const messenger = new Messenger<MockAnyNamespace, never, MessageEvent>({
          namespace: MOCK_ANY_NAMESPACE,
        });
        messenger.registerInitialEventPayload({
          eventType: 'Fixture:complexMessage',
          getPayload: () => [state],
        });
        const handler = vi.fn();
        messenger.subscribe(
          'Fixture:complexMessage',
          handler,
          (obj) => obj.propA,
        );

        state.propA += 1;
        messenger.publish('Fixture:complexMessage', state);

        expect(handler.mock.calls[0]).toStrictEqual([2, 1]);
        expect(handler.mock.calls).toHaveLength(1);
      });

      it('does not publish event if selected payload is the same', () => {
        const state = {
          propA: 1,
          propB: 1,
        };
        type MessageEvent = {
          type: 'Fixture:complexMessage';
          payload: [typeof state];
        };
        const messenger = new Messenger<MockAnyNamespace, never, MessageEvent>({
          namespace: MOCK_ANY_NAMESPACE,
        });
        messenger.registerInitialEventPayload({
          eventType: 'Fixture:complexMessage',
          getPayload: () => [state],
        });
        const handler = vi.fn();
        messenger.subscribe(
          'Fixture:complexMessage',
          handler,
          (obj) => obj.propA,
        );

        messenger.publish('Fixture:complexMessage', state);

        expect(handler.mock.calls).toHaveLength(0);
      });
    });

    describe('on first state change without an initial payload function registered', () => {
      it('publishes event if selected payload differs', () => {
        const state = {
          propA: 1,
          propB: 1,
        };
        type MessageEvent = {
          type: 'Fixture:complexMessage';
          payload: [typeof state];
        };
        const messenger = new Messenger<'Fixture', never, MessageEvent>({
          namespace: 'Fixture',
        });
        const handler = vi.fn();
        messenger.subscribe(
          'Fixture:complexMessage',
          handler,
          (obj) => obj.propA,
        );

        state.propA += 1;
        messenger.publish('Fixture:complexMessage', state);

        expect(handler.mock.calls[0]).toStrictEqual([2, undefined]);
        expect(handler.mock.calls).toHaveLength(1);
      });

      it('publishes event even when selected payload does not change', () => {
        const state = {
          propA: 1,
          propB: 1,
        };
        type MessageEvent = {
          type: 'Fixture:complexMessage';
          payload: [typeof state];
        };
        const messenger = new Messenger<'Fixture', never, MessageEvent>({
          namespace: 'Fixture',
        });
        const handler = vi.fn();
        messenger.subscribe(
          'Fixture:complexMessage',
          handler,
          (obj) => obj.propA,
        );

        messenger.publish('Fixture:complexMessage', state);

        expect(handler.mock.calls[0]).toStrictEqual([1, undefined]);
        expect(handler.mock.calls).toHaveLength(1);
      });

      it('does not publish if selector returns undefined', () => {
        const state = {
          propA: undefined,
          propB: 1,
        };
        type MessageEvent = {
          type: 'Fixture:complexMessage';
          payload: [typeof state];
        };
        const messenger = new Messenger<'Fixture', never, MessageEvent>({
          namespace: 'Fixture',
        });
        const handler = vi.fn();
        messenger.subscribe(
          'Fixture:complexMessage',
          handler,
          (obj) => obj.propA,
        );

        messenger.publish('Fixture:complexMessage', state);

        expect(handler.mock.calls).toHaveLength(0);
      });
    });

    describe('on later state change', () => {
      it('calls selector event handler with previous selector return value', () => {
        type MessageEvent = {
          type: 'Fixture:complexMessage';
          payload: [Record<string, unknown>];
        };
        const messenger = new Messenger<'Fixture', never, MessageEvent>({
          namespace: 'Fixture',
        });

        const handler = vi.fn();
        messenger.subscribe(
          'Fixture:complexMessage',
          handler,
          (obj) => obj.prop1,
        );
        messenger.publish('Fixture:complexMessage', { prop1: 'a', prop2: 'b' });
        messenger.publish('Fixture:complexMessage', { prop1: 'z', prop2: 'b' });

        expect(handler.mock.calls[0]).toStrictEqual(['a', undefined]);
        expect(handler.mock.calls[1]).toStrictEqual(['z', 'a']);
        expect(handler.mock.calls).toHaveLength(2);
      });

      it('publishes event with selector to subscriber', () => {
        type MessageEvent = {
          type: 'Fixture:complexMessage';
          payload: [Record<string, unknown>];
        };
        const messenger = new Messenger<'Fixture', never, MessageEvent>({
          namespace: 'Fixture',
        });

        const handler = vi.fn();
        messenger.subscribe(
          'Fixture:complexMessage',
          handler,
          (obj) => obj.prop1,
        );
        messenger.publish('Fixture:complexMessage', { prop1: 'a', prop2: 'b' });

        expect(handler).toHaveBeenCalledWith('a', undefined);
        expect(handler.mock.calls).toHaveLength(1);
      });

      it('does not publish event with selector if selector return value is unchanged', () => {
        type MessageEvent = {
          type: 'Fixture:complexMessage';
          payload: [Record<string, unknown>];
        };
        const messenger = new Messenger<'Fixture', never, MessageEvent>({
          namespace: 'Fixture',
        });

        const handler = vi.fn();
        messenger.subscribe(
          'Fixture:complexMessage',
          handler,
          (obj) => obj.prop1,
        );
        messenger.publish('Fixture:complexMessage', { prop1: 'a', prop2: 'b' });
        messenger.publish('Fixture:complexMessage', { prop1: 'a', prop3: 'c' });

        expect(handler).toHaveBeenCalledWith('a', undefined);
        expect(handler.mock.calls).toHaveLength(1);
      });
    });

    it('automatically delegates to parent when an initial payload is registered', () => {
      const state = {
        propA: 1,
        propB: 1,
      };
      type MessageEvent = {
        type: 'Fixture:complexMessage';
        payload: [typeof state];
      };
      const parentMessenger = new Messenger<'Parent', never, MessageEvent>({
        namespace: 'Parent',
      });
      const messenger = new Messenger<
        'Fixture',
        never,
        MessageEvent,
        typeof parentMessenger
      >({
        namespace: 'Fixture',
        parent: parentMessenger,
      });
      const handler = vi.fn();

      messenger.registerInitialEventPayload({
        eventType: 'Fixture:complexMessage',
        getPayload: () => [state],
      });

      parentMessenger.subscribe(
        'Fixture:complexMessage',
        handler,
        (obj) => obj.propA,
      );
      messenger.publish('Fixture:complexMessage', state);
      expect(handler.mock.calls).toHaveLength(0);
      state.propA += 1;
      messenger.publish('Fixture:complexMessage', state);
      expect(handler.mock.calls[0]).toStrictEqual([2, 1]);
      expect(handler.mock.calls).toHaveLength(1);
    });

    it('publishes event to many subscribers with the same selector', () => {
      type MessageEvent = {
        type: 'Fixture:complexMessage';
        payload: [Record<string, unknown>];
      };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const handler1 = vi.fn();
      const handler2 = vi.fn();
      const selector = vi.fn((obj: Record<string, unknown>) => obj.prop1);
      messenger.subscribe('Fixture:complexMessage', handler1, selector);
      messenger.subscribe('Fixture:complexMessage', handler2, selector);
      messenger.publish('Fixture:complexMessage', { prop1: 'a', prop2: 'b' });
      messenger.publish('Fixture:complexMessage', { prop1: 'a', prop3: 'c' });

      expect(handler1).toHaveBeenCalledWith('a', undefined);
      expect(handler1.mock.calls).toHaveLength(1);
      expect(handler2).toHaveBeenCalledWith('a', undefined);
      expect(handler2.mock.calls).toHaveLength(1);
      expect(selector.mock.calls[0]).toStrictEqual([
        { prop1: 'a', prop2: 'b' },
      ]);
      expect(selector.mock.calls[1]).toStrictEqual([
        { prop1: 'a', prop2: 'b' },
      ]);
      expect(selector.mock.calls[2]).toStrictEqual([
        { prop1: 'a', prop3: 'c' },
      ]);
      expect(selector.mock.calls[3]).toStrictEqual([
        { prop1: 'a', prop3: 'c' },
      ]);
      expect(selector.mock.calls).toHaveLength(4);
    });

    it('captures subscriber errors using captureException', () => {
      const captureException = vi.fn();
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        captureException,
        namespace: 'Fixture',
      });
      const exampleError = new Error('Example error');

      const handler = vi.fn(() => {
        throw exampleError;
      });
      messenger.subscribe('Fixture:message', handler);

      expect(() => messenger.publish('Fixture:message', 'hello')).not.toThrow();
      expect(captureException).toHaveBeenCalledTimes(1);
      expect(captureException).toHaveBeenCalledWith(exampleError);
    });

    it('captures subscriber thrown non-errors using captureException', () => {
      const captureException = vi.fn();
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        captureException,
        namespace: 'Fixture',
      });
      const exampleException = 'Non-error thrown value';

      const handler = vi.fn(() => {
        // Intentionally throw a non-Error to test that Messenger wraps it
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw exampleException;
      });
      messenger.subscribe('Fixture:message', handler);

      expect(() => messenger.publish('Fixture:message', 'hello')).not.toThrow();
      expect(captureException).toHaveBeenCalledTimes(1);
      expect(captureException).toHaveBeenCalledWith(
        new Error(exampleException),
      );
    });

    it('captures subscriber errors using inherited captureException', () => {
      const captureException = vi.fn();
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const parentMessenger = new Messenger<'Parent', never, MessageEvent>({
        captureException,
        namespace: 'Parent',
      });
      const messenger = new Messenger<
        'Fixture',
        never,
        MessageEvent,
        typeof parentMessenger
      >({
        namespace: 'Fixture',
        parent: parentMessenger,
      });
      const exampleError = new Error('Example error');

      const handler = vi.fn(() => {
        throw exampleError;
      });
      messenger.subscribe('Fixture:message', handler);

      expect(() => messenger.publish('Fixture:message', 'hello')).not.toThrow();
      expect(captureException).toHaveBeenCalledTimes(1);
      expect(captureException).toHaveBeenCalledWith(exampleError);
    });

    it('logs subscriber errors to console if no captureException provided', () => {
      const consoleError = vi.fn();
      vi.spyOn(console, 'error').mockImplementation(consoleError);
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });
      const exampleError = new Error('Example error');

      const handler = vi.fn(() => {
        throw exampleError;
      });
      messenger.subscribe('Fixture:message', handler);

      expect(() => messenger.publish('Fixture:message', 'hello')).not.toThrow();
      expect(consoleError).toHaveBeenCalledTimes(1);
      expect(consoleError).toHaveBeenCalledWith(exampleError);
    });

    it('continues calling subscribers when one throws', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        captureException: vi.fn(),
        namespace: 'Fixture',
      });

      const handler1 = vi.fn(() => {
        throw new Error('Example error');
      });
      const handler2 = vi.fn();
      messenger.subscribe('Fixture:message', handler1);
      messenger.subscribe('Fixture:message', handler2);

      expect(() => messenger.publish('Fixture:message', 'hello')).not.toThrow();

      expect(handler1).toHaveBeenCalledWith('hello');
      expect(handler1.mock.calls).toHaveLength(1);
      expect(handler2).toHaveBeenCalledWith('hello');
      expect(handler2.mock.calls).toHaveLength(1);
    });

    it('does not call subscriber after unsubscribing', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const handler = vi.fn();
      messenger.subscribe('Fixture:message', handler);
      messenger.unsubscribe('Fixture:message', handler);
      messenger.publish('Fixture:message', 'hello');

      expect(handler.mock.calls).toHaveLength(0);
    });

    it('does not call subscriber with selector after unsubscribing', () => {
      type MessageEvent = {
        type: 'Fixture:complexMessage';
        payload: [{ prop1: string; prop2: string }];
      };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });
      const stub = vi.fn();
      const handler = (current: string, previous: string | undefined): void => {
        stub(current, previous);
      };
      const selector = (state: { prop1: string; prop2: string }): string =>
        state.prop1;
      messenger.subscribe('Fixture:complexMessage', handler, selector);
      messenger.unsubscribe('Fixture:complexMessage', handler);

      messenger.publish('Fixture:complexMessage', { prop1: 'a', prop2: 'b' });

      expect(stub.mock.calls).toHaveLength(0);
    });

    it('throws when publishing an event from another namespace', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Other', never, MessageEvent>({
        namespace: 'Other',
      });
      const handler = vi.fn();
      messenger.subscribe('Fixture:message', handler);

      // @ts-expect-error Intentionally invalid parameter
      expect(() => messenger.publish('Fixture:message', 'hello')).toThrow(
        `Only allowed publishing events prefixed by 'Other:'`,
      );
      expect(handler).not.toHaveBeenCalled();
    });

    it('throws when registering an initial event payload from another namespace', () => {
      type MessageEvent = {
        type: 'Fixture:complexMessage';
        payload: [null];
      };
      const messenger = new Messenger<'Other', never, MessageEvent>({
        namespace: 'Other',
      });

      expect(() =>
        messenger.registerInitialEventPayload({
          // @ts-expect-error Intentionally invalid parameter
          eventType: 'Fixture:complexMessage',
          // @ts-expect-error Intentionally invalid parameter
          getPayload: () => [null],
        }),
      ).toThrow(
        `Only allowed registering initial payloads for events prefixed by 'Other:'`,
      );
    });

    it('throws when unsubscribing when there are no subscriptions', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const handler = vi.fn();
      expect(() => messenger.unsubscribe('Fixture:message', handler)).toThrow(
        'Subscription not found for event: Fixture:message',
      );
    });

    it('throws when unsubscribing a handler that is not subscribed', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const handler1 = vi.fn();
      const handler2 = vi.fn();
      messenger.subscribe('Fixture:message', handler1);

      expect(() => messenger.unsubscribe('Fixture:message', handler2)).toThrow(
        'Subscription not found for event: Fixture:message',
      );
    });
  });

  describe('subscribeOnce', () => {
    it('unsubscribes automatically after receiving the first event', () => {
      type MessageEvent = {
        type: 'Fixture:message';
        payload: [string];
      };

      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const handler = vi.fn();
      messenger.subscribeOnce('Fixture:message', handler);
      messenger.publish('Fixture:message', 'foo');
      messenger.publish('Fixture:message', 'bar');

      expect(handler).toHaveBeenCalledWith('foo');
      expect(handler).not.toHaveBeenCalledWith('bar');
      expect(handler.mock.calls).toHaveLength(1);
    });

    it('supports selectors', () => {
      type MessageEvent = {
        type: 'Fixture:message';
        payload: [{ value: string }];
      };

      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const handler = vi.fn();
      messenger.subscribeOnce('Fixture:message', handler, {
        selector: ({ value }) => value,
      });
      messenger.publish('Fixture:message', { value: 'foo' });
      messenger.publish('Fixture:message', { value: 'bar' });

      expect(handler).toHaveBeenCalledWith('foo', undefined);
      expect(handler).not.toHaveBeenCalledWith('bar', 'foo');
      expect(handler.mock.calls).toHaveLength(1);
    });

    it('supports conditions without a selector', () => {
      type MessageEvent = {
        type: 'Fixture:message';
        payload: [string];
      };

      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const handler = vi.fn();
      messenger.subscribeOnce('Fixture:message', handler, {
        condition: (value) => value === 'bar',
      });
      messenger.publish('Fixture:message', 'foo');
      messenger.publish('Fixture:message', 'bar');

      expect(handler).not.toHaveBeenCalledWith('foo');
      expect(handler).toHaveBeenCalledWith('bar');
      expect(handler.mock.calls).toHaveLength(1);
    });

    it('supports conditions with a selector', () => {
      type MessageEvent = {
        type: 'Fixture:message';
        payload: [{ value: string }];
      };

      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const handler = vi.fn();
      messenger.subscribeOnce('Fixture:message', handler, {
        selector: ({ value }) => value,
        condition: (value) => value === 'bar',
      });
      messenger.publish('Fixture:message', { value: 'foo' });
      messenger.publish('Fixture:message', { value: 'bar' });

      expect(handler).not.toHaveBeenCalledWith('foo');
      expect(handler).toHaveBeenCalledWith('bar', 'foo');
      expect(handler.mock.calls).toHaveLength(1);
    });
  });

  describe('waitUntil', () => {
    it('resolves the promise when the event fires', async () => {
      type MessageEvent = {
        type: 'Fixture:message';
        payload: [string];
      };

      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const promise = messenger.waitUntil('Fixture:message');
      messenger.publish('Fixture:message', 'foo');

      expect(await promise).toStrictEqual(['foo']);
    });

    it('resolves the promise with multiple parameters', async () => {
      type MessageEvent = {
        type: 'Fixture:message';
        payload: [string, string, string];
      };

      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const promise = messenger.waitUntil('Fixture:message');
      messenger.publish('Fixture:message', 'foo', 'bar', 'baz');

      expect(await promise).toStrictEqual(['foo', 'bar', 'baz']);
    });

    it('supports selectors', async () => {
      type MessageEvent = {
        type: 'Fixture:message';
        payload: [{ value: string }];
      };

      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const promise = messenger.waitUntil('Fixture:message', {
        selector: ({ value }) => value,
      });
      messenger.publish('Fixture:message', { value: 'foo' });

      expect(await promise).toStrictEqual(['foo', undefined]);
    });

    it('supports conditions without a selector', async () => {
      type MessageEvent = {
        type: 'Fixture:message';
        payload: [string];
      };

      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const promise = messenger.waitUntil('Fixture:message', {
        condition: (value) => value === 'bar',
      });
      messenger.publish('Fixture:message', 'foo');
      messenger.publish('Fixture:message', 'bar');

      expect(await promise).toStrictEqual(['bar']);
    });

    it('supports conditions with a selector', async () => {
      type MessageEvent = {
        type: 'Fixture:message';
        payload: [{ value: string }];
      };

      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const promise = messenger.waitUntil('Fixture:message', {
        selector: ({ value }) => value,
        condition: (value) => value === 'bar',
      });
      messenger.publish('Fixture:message', { value: 'foo' });
      messenger.publish('Fixture:message', { value: 'bar' });

      expect(await promise).toStrictEqual(['bar', 'foo']);
    });
  });

  describe('clearEventSubscriptions', () => {
    it('does not call subscriber after clearing event subscriptions', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const handler = vi.fn();
      messenger.subscribe('Fixture:message', handler);
      messenger.clearEventSubscriptions('Fixture:message');
      messenger.publish('Fixture:message', 'hello');

      expect(handler.mock.calls).toHaveLength(0);
    });

    it('does not throw when clearing event that has no subscriptions', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      expect(() =>
        messenger.clearEventSubscriptions('Fixture:message'),
      ).not.toThrow();
    });

    it('leaves delegated events intact after clearing event subscriptions', () => {
      type ExampleEvent = {
        type: 'Source:event';
        payload: ['test'];
      };
      const sourceMessenger = new Messenger<'Source', never, ExampleEvent>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        never,
        ExampleEvent
      >({ namespace: 'Destination' });
      const subscriber = vi.fn();
      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        events: ['Source:event'],
      });

      sourceMessenger.clearEventSubscriptions('Source:event');

      delegatedMessenger.subscribe('Source:event', subscriber);
      sourceMessenger.publish('Source:event', 'test');
      expect(subscriber).toHaveBeenCalledWith('test');
    });
  });

  describe('clearSubscriptions', () => {
    it('does not call subscriber after resetting subscriptions', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      const handler = vi.fn();
      messenger.subscribe('Fixture:message', handler);
      messenger.clearSubscriptions();
      messenger.publish('Fixture:message', 'hello');

      expect(handler.mock.calls).toHaveLength(0);
    });

    it('does not throw when clearing subscriptions on messenger that has no subscriptions', () => {
      type MessageEvent = { type: 'Fixture:message'; payload: [string] };
      const messenger = new Messenger<'Fixture', never, MessageEvent>({
        namespace: 'Fixture',
      });

      expect(() => messenger.clearSubscriptions()).not.toThrow();
    });

    it('leaves delegated events intact after clearing subscriptions', () => {
      type ExampleEvent = {
        type: 'Source:event';
        payload: ['test'];
      };
      const sourceMessenger = new Messenger<'Source', never, ExampleEvent>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        never,
        ExampleEvent
      >({ namespace: 'Destination' });
      const subscriber = vi.fn();
      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        events: ['Source:event'],
      });

      sourceMessenger.clearSubscriptions();

      delegatedMessenger.subscribe('Source:event', subscriber);
      sourceMessenger.publish('Source:event', 'test');
      expect(subscriber).toHaveBeenCalledWith('test');
    });
  });

  describe('registerMethodActionHandlers', () => {
    it('registers action handlers for specified methods on the given messenger client', () => {
      type TestActions =
        | { type: 'TestService:getType'; handler: () => string }
        | {
            type: 'TestService:getCount';
            handler: () => number;
          };

      const messenger = new Messenger<'TestService', TestActions, never>({
        namespace: 'TestService',
      });

      class TestService {
        name = 'TestService' as const;

        getType(): 'api' {
          return 'api';
        }

        getCount(): number {
          return 42;
        }
      }

      const service = new TestService();
      const methodNames = ['getType', 'getCount'] as const;

      messenger.registerMethodActionHandlers(service, methodNames);

      const state = messenger.call('TestService:getType');
      expect(state).toBe('api');

      const count = messenger.call('TestService:getCount');
      expect(count).toBe(42);
    });

    it('binds action handlers to the given messenger client', () => {
      type TestAction = {
        type: 'TestService:getPrivateValue';
        handler: () => string;
      };
      const messenger = new Messenger<'TestService', TestAction, never>({
        namespace: 'TestService',
      });

      class TestService {
        name = 'TestService' as const;

        privateValue = 'secret';

        getPrivateValue(): string {
          return this.privateValue;
        }
      }

      const service = new TestService();
      messenger.registerMethodActionHandlers(service, ['getPrivateValue']);

      const result = messenger.call('TestService:getPrivateValue');
      expect(result).toBe('secret');
    });

    it('handles async methods', async () => {
      type TestAction = {
        type: 'TestService:fetchData';
        handler: (id: string) => Promise<string>;
      };
      const messenger = new Messenger<'TestService', TestAction, never>({
        namespace: 'TestService',
      });

      class TestService {
        name = 'TestService' as const;

        async fetchData(id: string): Promise<string> {
          return `data-${id}`;
        }
      }

      const service = new TestService();
      messenger.registerMethodActionHandlers(service, ['fetchData']);

      const result = await messenger.call('TestService:fetchData', '123');
      expect(result).toBe('data-123');
    });

    it('does not throw when given an empty methodNames array', () => {
      type TestAction = { type: 'TestController:test'; handler: () => void };
      const messenger = new Messenger<'TestController', TestAction, never>({
        namespace: 'TestController',
      });

      class TestController {
        name = 'TestController' as const;
      }

      const controller = new TestController();
      const methodNames: readonly string[] = [];

      expect(() => {
        messenger.registerMethodActionHandlers(
          controller,
          methodNames as never[],
        );
      }).not.toThrow();
    });

    it('skips non-function properties', () => {
      type TestAction = {
        type: 'TestController:getValue';
        handler: () => string;
      };
      const messenger = new Messenger<'TestController', TestAction, never>({
        namespace: 'TestController',
      });

      class TestController {
        name = 'TestController' as const;

        readonly nonFunction = 'not a function';

        getValue(): string {
          return 'test';
        }
      }

      const controller = new TestController();
      messenger.registerMethodActionHandlers(controller, ['getValue']);

      // getValue should be registered
      expect(messenger.call('TestController:getValue')).toBe('test');

      // nonFunction should not be registered
      expect(() => {
        // @ts-expect-error - This is a test
        messenger.call('TestController:nonFunction');
      }).toThrow(
        'A handler for TestController:nonFunction has not been registered',
      );
    });

    it('works with class inheritance', () => {
      type TestActions =
        | { type: 'ChildController:baseMethod'; handler: () => string }
        | { type: 'ChildController:childMethod'; handler: () => string };

      const messenger = new Messenger<'ChildController', TestActions, never>({
        namespace: 'ChildController',
      });

      class BaseController<Namespace extends string> {
        name: Namespace;

        constructor({ namespace }: { namespace: Namespace }) {
          this.name = namespace;
        }

        baseMethod(): string {
          return 'base method';
        }
      }

      class ChildController extends BaseController<'ChildController'> {
        name = 'ChildController' as const;

        constructor() {
          super({ namespace: 'ChildController' });
        }

        childMethod(): string {
          return 'child method';
        }
      }

      const controller = new ChildController();
      messenger.registerMethodActionHandlers(controller, [
        'baseMethod',
        'childMethod',
      ]);

      expect(messenger.call('ChildController:baseMethod')).toBe('base method');
      expect(messenger.call('ChildController:childMethod')).toBe(
        'child method',
      );
    });
  });

  describe('delegate', () => {
    it('allows subscribing to delegated event', () => {
      type ExampleEvent = {
        type: 'Source:event';
        payload: ['test'];
      };
      const sourceMessenger = new Messenger<'Source', never, ExampleEvent>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        never,
        ExampleEvent
      >({ namespace: 'Destination' });
      const subscriber = vi.fn();

      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        events: ['Source:event'],
      });

      delegatedMessenger.subscribe('Source:event', subscriber);
      sourceMessenger.publish('Source:event', 'test');
      expect(subscriber).toHaveBeenCalledWith('test');
    });

    it('throws an error when delegating the same event a second time', () => {
      type ExampleEvent = {
        type: 'Source:event';
        payload: ['test'];
      };
      const sourceMessenger = new Messenger<'Source', never, ExampleEvent>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        never,
        ExampleEvent
      >({ namespace: 'Destination' });
      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        events: ['Source:event'],
      });

      expect(() =>
        sourceMessenger.delegate({
          messenger: delegatedMessenger,
          events: ['Source:event'],
        }),
      ).toThrow(
        `The event 'Source:event' has already been delegated to this messenger`,
      );
    });

    it('correctly registers initial event payload when delegated after payload is set', () => {
      type ExampleEvent = {
        type: 'Source:event';
        payload: [string];
      };
      const sourceMessenger = new Messenger<'Source', never, ExampleEvent>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        never,
        ExampleEvent
      >({ namespace: 'Destination' });
      const subscriber = vi.fn();

      sourceMessenger.registerInitialEventPayload({
        eventType: 'Source:event',
        getPayload: () => ['test'],
      });
      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        events: ['Source:event'],
      });

      delegatedMessenger.subscribe(
        'Source:event',
        subscriber,
        (payloadEntry) => payloadEntry.length,
      );
      sourceMessenger.publish('Source:event', 'four'); // same length as initial payload
      expect(subscriber).not.toHaveBeenCalled();
      sourceMessenger.publish('Source:event', '12345'); // different length
      expect(subscriber).toHaveBeenCalledTimes(1);
      expect(subscriber).toHaveBeenCalledWith(5, 4);
    });

    it('correctly registers initial event payload when delegated before payload is set', () => {
      type ExampleEvent = {
        type: 'Source:event';
        payload: [string];
      };
      const sourceMessenger = new Messenger<'Source', never, ExampleEvent>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        never,
        ExampleEvent
      >({ namespace: 'Destination' });
      const subscriber = vi.fn();

      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        events: ['Source:event'],
      });
      sourceMessenger.registerInitialEventPayload({
        eventType: 'Source:event',
        getPayload: () => ['test'],
      });

      delegatedMessenger.subscribe(
        'Source:event',
        subscriber,
        (payloadEntry) => payloadEntry.length,
      );
      sourceMessenger.publish('Source:event', 'four'); // same length as initial payload
      expect(subscriber).not.toHaveBeenCalled();
      sourceMessenger.publish('Source:event', '12345'); // different length
      expect(subscriber).toHaveBeenCalledTimes(1);
      expect(subscriber).toHaveBeenCalledWith(5, 4);
    });

    it('allows calling delegated action', () => {
      type ExampleAction = {
        type: 'Source:getLength';
        handler: (input: string) => number;
      };
      const sourceMessenger = new Messenger<'Source', ExampleAction, never>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        ExampleAction,
        never
      >({ namespace: 'Destination' });
      const handler = vi.fn((input) => input.length);
      sourceMessenger.registerActionHandler('Source:getLength', handler);

      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        actions: ['Source:getLength'],
      });

      const result = delegatedMessenger.call('Source:getLength', 'test');
      expect(result).toBe(4);
      expect(handler).toHaveBeenCalledWith('test');
    });

    it('allows calling delegated action that is not registered yet at time of delegation', () => {
      type ExampleAction = {
        type: 'Source:getLength';
        handler: (input: string) => number;
      };
      const sourceMessenger = new Messenger<'Source', ExampleAction, never>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        ExampleAction,
        never
      >({ namespace: 'Destination' });
      const handler = vi.fn((input) => input.length);

      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        actions: ['Source:getLength'],
      });
      // registration happens after delegation
      sourceMessenger.registerActionHandler('Source:getLength', handler);

      const result = delegatedMessenger.call('Source:getLength', 'test');
      expect(result).toBe(4);
      expect(handler).toHaveBeenCalledWith('test');
    });

    it('allows calling delegated action that was registered before delegation, unregistered, then registered again', () => {
      type ExampleAction = {
        type: 'Source:getLength';
        handler: (input: string) => number;
      };
      const sourceMessenger = new Messenger<'Source', ExampleAction, never>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        ExampleAction,
        never
      >({ namespace: 'Destination' });
      const handler1 = vi.fn((input) => input.length);
      const handler2 = vi.fn((input) => input.length);
      // registration happens before delegation
      sourceMessenger.registerActionHandler('Source:getLength', handler1);

      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        actions: ['Source:getLength'],
      });
      sourceMessenger.unregisterActionHandler('Source:getLength');
      sourceMessenger.registerActionHandler('Source:getLength', handler2);

      const result = delegatedMessenger.call('Source:getLength', 'test');
      expect(result).toBe(4);
      expect(handler1).not.toHaveBeenCalled();
      expect(handler2).toHaveBeenCalledWith('test');
    });

    it('allows calling delegated action that was registered after delegation, unregistered, then registered again', () => {
      type ExampleAction = {
        type: 'Source:getLength';
        handler: (input: string) => number;
      };
      const sourceMessenger = new Messenger<'Source', ExampleAction, never>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        ExampleAction,
        never
      >({ namespace: 'Destination' });
      const handler1 = vi.fn((input) => input.length);
      const handler2 = vi.fn((input) => input.length);

      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        actions: ['Source:getLength'],
      });
      // registration happens after delegation
      sourceMessenger.registerActionHandler('Source:getLength', handler1);
      sourceMessenger.unregisterActionHandler('Source:getLength');
      sourceMessenger.registerActionHandler('Source:getLength', handler2);

      const result = delegatedMessenger.call('Source:getLength', 'test');
      expect(result).toBe(4);
      expect(handler1).not.toHaveBeenCalled();
      expect(handler2).toHaveBeenCalledWith('test');
    });

    it('throws an error when an action is delegated a second time', () => {
      type ExampleAction = {
        type: 'Source:getLength';
        handler: (input: string) => number;
      };
      const sourceMessenger = new Messenger<'Source', ExampleAction, never>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        ExampleAction,
        never
      >({ namespace: 'Destination' });
      const handler = vi.fn((input) => input.length);
      sourceMessenger.registerActionHandler('Source:getLength', handler);
      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        actions: ['Source:getLength'],
      });

      expect(() =>
        sourceMessenger.delegate({
          messenger: delegatedMessenger,
          actions: ['Source:getLength'],
        }),
      ).toThrow(
        `The action 'Source:getLength' has already been delegated to this messenger`,
      );
    });

    it('throws an error when delegated action is called before it is registered', () => {
      type ExampleAction = {
        type: 'Source:getLength';
        handler: (input: string) => number;
      };
      const sourceMessenger = new Messenger<'Source', ExampleAction, never>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        ExampleAction,
        never
      >({ namespace: 'Destination' });

      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        actions: ['Source:getLength'],
      });

      expect(() => delegatedMessenger.call('Source:getLength', 'test')).toThrow(
        `A handler for Source:getLength has not been registered`,
      );
    });

    it('throws an error when delegated action is called after an action is unregistered', () => {
      type ExampleAction = {
        type: 'Source:getLength';
        handler: (input: string) => number;
      };
      const sourceMessenger = new Messenger<'Source', ExampleAction, never>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        ExampleAction,
        never
      >({ namespace: 'Destination' });
      const handler = vi.fn((input) => input.length);
      sourceMessenger.registerActionHandler('Source:getLength', handler);

      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        actions: ['Source:getLength'],
      });
      sourceMessenger.unregisterActionHandler('Source:getLength');

      expect(() => delegatedMessenger.call('Source:getLength', 'test')).toThrow(
        `A handler for Source:getLength has not been registered`,
      );
    });
  });

  describe('delegateAll', () => {
    it('delegates all listed actions and events', () => {
      type SourceAction = {
        type: 'Source:getValue';
        handler: () => number;
      };
      type ChildOwnAction = {
        type: 'Child:doStuff';
        handler: () => void;
      };
      type SourceEvent = {
        type: 'Source:stateChange';
        payload: [{ value: number }];
      };

      const sourceMessenger = new Messenger<
        'Source',
        SourceAction | ChildOwnAction,
        SourceEvent
      >({ namespace: 'Source' });

      const childMessenger = new Messenger<
        'Child',
        SourceAction | ChildOwnAction,
        SourceEvent
      >({ namespace: 'Child' });

      sourceMessenger.registerActionHandler('Source:getValue', () => 42);

      sourceMessenger.delegateAll({
        messenger: childMessenger,
        actions: ['Source:getValue'],
        events: ['Source:stateChange'],
      });

      // Child can now call the delegated action
      expect(childMessenger.call('Source:getValue')).toBe(42);

      // Child can now subscribe to the delegated event
      const subscriber = vi.fn();

      childMessenger.subscribe('Source:stateChange', subscriber);
      sourceMessenger.publish('Source:stateChange', { value: 1 });
      expect(subscriber).toHaveBeenCalledWith({ value: 1 });
    });

    it('delegates actions with an empty events array', () => {
      type SourceAction = {
        type: 'Source:getValue';
        handler: () => number;
      };

      const sourceMessenger = new Messenger<'Source', SourceAction, never>({
        namespace: 'Source',
      });
      const childMessenger = new Messenger<'Child', SourceAction, never>({
        namespace: 'Child',
      });

      sourceMessenger.registerActionHandler('Source:getValue', () => 99);

      sourceMessenger.delegateAll({
        messenger: childMessenger,
        actions: ['Source:getValue'],
        events: [],
      });

      expect(childMessenger.call('Source:getValue')).toBe(99);
    });
  });

  describe('revoke', () => {
    it('throws when attempting to revoke from parent', () => {
      type ExampleEvent = {
        type: 'Source:event';
        payload: ['test'];
      };
      const parentMessenger = new Messenger<'Parent', never, ExampleEvent>({
        namespace: 'Parent',
      });
      const sourceMessenger = new Messenger<
        'Source',
        never,
        ExampleEvent,
        typeof parentMessenger
      >({
        namespace: 'Source',
        parent: parentMessenger,
      });

      expect(() =>
        sourceMessenger.revoke({
          messenger: parentMessenger,
          events: ['Source:event'],
        }),
      ).toThrow('Cannot revoke from parent');
    });

    it('allows revoking a delegated event', () => {
      type ExampleEvent = {
        type: 'Source:event';
        payload: ['test'];
      };
      const sourceMessenger = new Messenger<'Source', never, ExampleEvent>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        never,
        ExampleEvent
      >({ namespace: 'Destination' });
      const subscriber = vi.fn();
      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        events: ['Source:event'],
      });
      delegatedMessenger.subscribe('Source:event', subscriber);
      sourceMessenger.publish('Source:event', 'test');
      expect(subscriber).toHaveBeenCalledWith('test');
      expect(subscriber).toHaveBeenCalledTimes(1);

      sourceMessenger.revoke({
        messenger: delegatedMessenger,
        events: ['Source:event'],
      });
      sourceMessenger.publish('Source:event', 'test');

      expect(subscriber).toHaveBeenCalledTimes(1);
    });

    it('allows revoking both a delegated and undelegated event', () => {
      type ExampleFirstEvent = {
        type: 'Source:firstEvent';
        payload: ['first'];
      };
      type ExampleSecondEvent = {
        type: 'Source:secondEvent';
        payload: ['second'];
      };
      const sourceMessenger = new Messenger<
        'Source',
        never,
        ExampleFirstEvent | ExampleSecondEvent
      >({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        never,
        ExampleFirstEvent | ExampleSecondEvent
      >({ namespace: 'Destination' });
      const subscriber = vi.fn();
      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        events: ['Source:firstEvent'],
      });
      delegatedMessenger.subscribe('Source:firstEvent', subscriber);
      sourceMessenger.publish('Source:firstEvent', 'first');
      expect(subscriber).toHaveBeenCalledWith('first');
      expect(subscriber).toHaveBeenCalledTimes(1);

      expect(() =>
        sourceMessenger.revoke({
          messenger: delegatedMessenger,
          // Second event here is not delegated, but first is
          events: ['Source:firstEvent', 'Source:secondEvent'],
        }),
      ).not.toThrow();
      sourceMessenger.publish('Source:firstEvent', 'first');
      expect(subscriber).toHaveBeenCalledTimes(1);
    });

    it('allows revoking an event that is delegated elsewhere', () => {
      type ExampleEvent = {
        type: 'Source:event';
        payload: ['first test' | 'second test'];
      };
      const sourceMessenger = new Messenger<'Source', never, ExampleEvent>({
        namespace: 'Source',
      });
      const firstDelegatedMessenger = new Messenger<
        'FirstDestination',
        never,
        ExampleEvent
      >({ namespace: 'FirstDestination' });
      const secondDelegatedMessenger = new Messenger<
        'SecondDestination',
        never,
        ExampleEvent
      >({ namespace: 'SecondDestination' });
      const firstSubscriber = vi.fn();
      const secondSubscriber = vi.fn();
      sourceMessenger.delegate({
        messenger: firstDelegatedMessenger,
        events: ['Source:event'],
      });
      sourceMessenger.delegate({
        messenger: secondDelegatedMessenger,
        events: ['Source:event'],
      });
      firstDelegatedMessenger.subscribe('Source:event', firstSubscriber);
      secondDelegatedMessenger.subscribe('Source:event', secondSubscriber);
      sourceMessenger.publish('Source:event', 'first test');
      expect(firstSubscriber).toHaveBeenCalledWith('first test');
      expect(firstSubscriber).toHaveBeenCalledTimes(1);
      expect(secondSubscriber).toHaveBeenCalledWith('first test');
      expect(secondSubscriber).toHaveBeenCalledTimes(1);

      sourceMessenger.revoke({
        messenger: firstDelegatedMessenger,
        events: ['Source:event'],
      });
      sourceMessenger.publish('Source:event', 'second test');

      expect(firstSubscriber).toHaveBeenCalledTimes(1);
      expect(secondSubscriber).toHaveBeenCalledWith('second test');
      expect(secondSubscriber).toHaveBeenCalledTimes(2);
    });

    it('ignores revokation of event that is not delegated to the given messenger, but is delegated elsewhere', () => {
      type ExampleEvent = {
        type: 'Source:event';
        payload: ['first test' | 'second test'];
      };
      const sourceMessenger = new Messenger<'Source', never, ExampleEvent>({
        namespace: 'Source',
      });
      const firstDelegatedMessenger = new Messenger<
        'FirstDestination',
        never,
        ExampleEvent
      >({ namespace: 'FirstDestination' });
      const secondDelegatedMessenger = new Messenger<
        'SecondDestination',
        never,
        ExampleEvent
      >({ namespace: 'SecondDestination' });
      const firstSubscriber = vi.fn();
      sourceMessenger.delegate({
        messenger: firstDelegatedMessenger,
        events: ['Source:event'],
      });
      firstDelegatedMessenger.subscribe('Source:event', firstSubscriber);
      sourceMessenger.publish('Source:event', 'first test');
      expect(firstSubscriber).toHaveBeenCalledWith('first test');
      expect(firstSubscriber).toHaveBeenCalledTimes(1);

      expect(() =>
        sourceMessenger.revoke({
          messenger: secondDelegatedMessenger,
          events: ['Source:event'],
        }),
      ).not.toThrow();
      sourceMessenger.publish('Source:event', 'second test');
      expect(firstSubscriber).toHaveBeenCalledWith('second test');
      expect(firstSubscriber).toHaveBeenCalledTimes(2);
    });

    it('ignores revokation of event that is not delegated', () => {
      type ExampleEvent = {
        type: 'Source:event';
        payload: ['test'];
      };
      const sourceMessenger = new Messenger<'Source', never, ExampleEvent>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        never,
        ExampleEvent
      >({ namespace: 'Destination' });

      expect(() =>
        sourceMessenger.revoke({
          messenger: delegatedMessenger,
          events: ['Source:event'],
        }),
      ).not.toThrow();
    });

    it('allows revoking a delegated action', () => {
      type ExampleAction = {
        type: 'Source:getLength';
        handler: (input: string) => number;
      };
      const sourceMessenger = new Messenger<'Source', ExampleAction, never>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        ExampleAction,
        never
      >({ namespace: 'Destination' });
      const handler = vi.fn((input) => input.length);

      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        actions: ['Source:getLength'],
      });
      sourceMessenger.registerActionHandler('Source:getLength', handler);
      const result = delegatedMessenger.call('Source:getLength', 'test');
      expect(result).toBe(4);
      expect(handler).toHaveBeenCalledWith('test');
      expect(handler).toHaveBeenCalledTimes(1);

      sourceMessenger.revoke({
        messenger: delegatedMessenger,
        actions: ['Source:getLength'],
      });

      expect(() => delegatedMessenger.call('Source:getLength', 'test')).toThrow(
        'A handler for Source:getLength has not been delegated to Destination',
      );
    });

    it('allows revoking both a delegated and undelegated action', () => {
      type ExampleFirstAction = {
        type: 'Source:getLength';
        handler: (input: string) => number;
      };
      type ExampleSecondAction = {
        type: 'Source:getRandomString';
        handler: (seed: string) => string;
      };
      const sourceMessenger = new Messenger<
        'Source',
        ExampleFirstAction | ExampleSecondAction,
        never
      >({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        ExampleFirstAction | ExampleSecondAction,
        never
      >({ namespace: 'Destination' });
      const handler = vi.fn((input) => input.length);

      sourceMessenger.delegate({
        messenger: delegatedMessenger,
        actions: ['Source:getLength'],
      });
      sourceMessenger.registerActionHandler('Source:getLength', handler);
      const result = delegatedMessenger.call('Source:getLength', 'test');
      expect(result).toBe(4);
      expect(handler).toHaveBeenCalledWith('test');
      expect(handler).toHaveBeenCalledTimes(1);

      expect(() =>
        sourceMessenger.revoke({
          messenger: delegatedMessenger,
          // Second action is not delegated, but first is
          actions: ['Source:getLength', 'Source:getRandomString'],
        }),
      ).not.toThrow();
      expect(() => delegatedMessenger.call('Source:getLength', 'test')).toThrow(
        'A handler for Source:getLength has not been delegated to Destination',
      );
      expect(() =>
        delegatedMessenger.call('Source:getRandomString', 'test'),
      ).toThrow(
        'A handler for Source:getRandomString has not been delegated to Destination',
      );
    });

    it('allows revoking a delegated action that is delegated elsewhere', () => {
      type ExampleAction = {
        type: 'Source:getLength';
        handler: (input: string) => number;
      };
      const sourceMessenger = new Messenger<'Source', ExampleAction, never>({
        namespace: 'Source',
      });
      const firstDelegatedMessenger = new Messenger<
        'FirstDestination',
        ExampleAction,
        never
      >({ namespace: 'FirstDestination' });
      const secondDelegatedMessenger = new Messenger<
        'SecondDestination',
        ExampleAction,
        never
      >({ namespace: 'SecondDestination' });
      const handler = vi.fn((input) => input.length);

      sourceMessenger.delegate({
        messenger: firstDelegatedMessenger,
        actions: ['Source:getLength'],
      });
      sourceMessenger.delegate({
        messenger: secondDelegatedMessenger,
        actions: ['Source:getLength'],
      });
      sourceMessenger.registerActionHandler('Source:getLength', handler);
      const firstResult = firstDelegatedMessenger.call(
        'Source:getLength',
        'first test', // length 10
      );
      const secondResult = secondDelegatedMessenger.call(
        'Source:getLength',
        'second test', // length 11
      );
      expect(firstResult).toBe(10);
      expect(secondResult).toBe(11);
      expect(handler).toHaveBeenCalledWith('first test');
      expect(handler).toHaveBeenCalledWith('second test');
      expect(handler).toHaveBeenCalledTimes(2);

      sourceMessenger.revoke({
        messenger: firstDelegatedMessenger,
        actions: ['Source:getLength'],
      });

      expect(() =>
        firstDelegatedMessenger.call('Source:getLength', 'test'),
      ).toThrow(
        'A handler for Source:getLength has not been delegated to FirstDestination',
      );
      const thirdResult = secondDelegatedMessenger.call(
        'Source:getLength',
        'third test', // length 10
      );
      expect(thirdResult).toBe(10);
      expect(handler).toHaveBeenCalledWith('third test');
      expect(handler).toHaveBeenCalledTimes(3);
    });

    it('ignores revokation of action that is not delegated to the given messenger, but is delegated elsewhere', () => {
      type ExampleAction = {
        type: 'Source:getLength';
        handler: (input: string) => number;
      };
      const sourceMessenger = new Messenger<'Source', ExampleAction, never>({
        namespace: 'Source',
      });
      const firstDelegatedMessenger = new Messenger<
        'FirstDestination',
        ExampleAction,
        never
      >({ namespace: 'FirstDestination' });
      const secondDelegatedMessenger = new Messenger<
        'SecondDestination',
        ExampleAction,
        never
      >({ namespace: 'SecondDestination' });
      const handler = vi.fn((input) => input.length);
      sourceMessenger.delegate({
        messenger: firstDelegatedMessenger,
        actions: ['Source:getLength'],
      });
      sourceMessenger.registerActionHandler('Source:getLength', handler);

      expect(() =>
        sourceMessenger.revoke({
          // This messenger was never delegated this action
          messenger: secondDelegatedMessenger,
          actions: ['Source:getLength'],
        }),
      ).not.toThrow();
      const result = firstDelegatedMessenger.call(
        'Source:getLength',
        'test', // length 4
      );
      expect(result).toBe(4);
      expect(handler).toHaveBeenCalledWith('test');
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('ignores revokation of action that is not delegated', () => {
      type ExampleAction = {
        type: 'Source:getLength';
        handler: (input: string) => number;
      };
      const sourceMessenger = new Messenger<'Source', ExampleAction, never>({
        namespace: 'Source',
      });
      const delegatedMessenger = new Messenger<
        'Destination',
        ExampleAction,
        never
      >({ namespace: 'Destination' });

      expect(() =>
        sourceMessenger.revoke({
          messenger: delegatedMessenger,
          actions: ['Source:getLength'],
        }),
      ).not.toThrow();
    });
  });
});
