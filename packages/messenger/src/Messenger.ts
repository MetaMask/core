export type ActionHandler<
  Action extends ActionConstraint,
  ActionType = Action['type'],
> = (
  ...args: ExtractActionParameters<Action, ActionType>
) => ExtractActionResponse<Action, ActionType>;

export type ExtractActionParameters<
  Action extends ActionConstraint,
  ActionType = Action['type'],
> = Action extends {
  type: ActionType;
  handler: (...args: infer HandlerArgs) => unknown;
}
  ? HandlerArgs
  : never;

export type ExtractActionResponse<
  Action extends ActionConstraint,
  ActionType = Action['type'],
> = Action extends {
  type: ActionType;
  handler: (...args: infer _) => infer HandlerReturnValue;
}
  ? HandlerReturnValue
  : never;

export type ExtractEventHandler<
  Event extends EventConstraint,
  EventType = Event['type'],
> = Event extends {
  type: EventType;
  payload: infer Payload;
}
  ? Payload extends unknown[]
    ? (...payload: Payload) => void
    : never
  : never;

export type ExtractEventPayload<
  Event extends EventConstraint,
  EventType = Event['type'],
> = Event extends {
  type: EventType;
  payload: infer Payload;
}
  ? Payload extends unknown[]
    ? Payload
    : never
  : never;

export type GenericEventHandler = (...args: unknown[]) => void;

export type SelectorFunction<
  Event extends EventConstraint,
  EventType extends Event['type'],
  ReturnValue = unknown,
> = (...args: ExtractEventPayload<Event, EventType>) => ReturnValue;
export type SelectorEventHandler<SelectorReturnValue = unknown> = (
  newValue: SelectorReturnValue,
  previousValue: SelectorReturnValue | undefined,
) => void;

export type ActionConstraint = {
  type: NamespacedName;
  handler: ((...args: never) => unknown) | ((...args: never[]) => unknown);
};
export type EventConstraint = {
  type: NamespacedName;
  payload: unknown[];
};

/**
 * Extract action types from a Messenger type.
 *
 * @template Subject - The messenger type to extract from.
 */
export type MessengerActions<
  Subject extends Messenger<string, ActionConstraint, EventConstraint>,
> =
  Subject extends Messenger<string, infer Action, EventConstraint>
    ? Action
    : never;

/**
 * Extract event types from a Messenger type.
 *
 * @template Subject - The messenger type to extract from.
 */
export type MessengerEvents<
  Subject extends Messenger<string, ActionConstraint, EventConstraint>,
> =
  Subject extends Messenger<string, ActionConstraint, infer Event>
    ? Event
    : never;

/**
 * Extract the namespace from a Messenger type.
 *
 * @template Subject - The messenger type to extract from.
 */
export type MessengerNamespace<
  Subject extends Messenger<string, ActionConstraint, EventConstraint>,
> =
  Subject extends Messenger<infer N, ActionConstraint, EventConstraint>
    ? N
    : never;

/**
 * Validate that all members of a union are present in a tuple.
 *
 * When all required members are present, evaluates to the input tuple unchanged.
 * When members are missing, evaluates to a branded intersection type that
 * produces a clear compile error showing exactly which items are missing via
 * the `__MISSING_DELEGATIONS__` property.
 *
 * @template Required - The union of all required string types.
 * @template Provided - The readonly tuple of provided string types.
 * @example
 * ```typescript
 * // OK — all required items present
 * type T1 = RequireExhaustive<'A' | 'B', readonly ['A', 'B']>;
 * // => readonly ['A', 'B']
 *
 * // Error — 'C' is missing
 * type T2 = RequireExhaustive<'A' | 'B' | 'C', readonly ['A', 'B']>;
 * // => readonly ['A', 'B'] & { __MISSING_DELEGATIONS__: 'C' }
 * ```
 */
type RequireExhaustive<
  Required extends string,
  Provided extends readonly string[],
> = [Exclude<Required, Provided[number]>] extends [never]
  ? Provided
  : // eslint-disable-next-line @typescript-eslint/naming-convention
    Provided & { __MISSING_DELEGATIONS__: Exclude<Required, Provided[number]> };

/**
 * Messenger namespace checks can be disabled by using this as the `namespace` constructor
 * parameter, and using `MockAnyNamespace` as the Namespace type parameter.
 *
 * This is useful for mocking a variety of different actions/events in unit tests. Please do not
 * use this in production code.
 */
export const MOCK_ANY_NAMESPACE = 'MOCK_ANY_NAMESPACE';

/**
 * A type representing any namespace.
 *
 * This is useful for mocking a variety of different actions/events in unit tests. Please do not
 * use this in production code.
 */
export type MockAnyNamespace = string;

/**
 * Metadata for a single event subscription.
 *
 * @template Event - The event this subscription is for.
 */
type SubscriptionMetadata<Event extends EventConstraint> = {
  /**
   * Whether this subscription is for a delegated messenger. Delegation subscriptions are ignored
   * when clearing subscriptions.
   */
  delegation: boolean;
  /**
   * The optional selector function for this subscription.
   */
  selector?: SelectorFunction<Event, Event['type']>;
};

/**
 * A map of event handlers for a specific event.
 *
 * The key is the handler function, and the value contains additional subscription metadata.
 *
 * @template Event - The event these handlers are for.
 */
type EventSubscriptionMap<Event extends EventConstraint> = Map<
  GenericEventHandler | SelectorEventHandler,
  SubscriptionMetadata<Event> & { id: number }
>;

/**
 * A namespaced string
 *
 * This type verifies that the string Name is prefixed by the string Name followed by a colon.
 *
 * @template Namespace - The namespace we're checking for.
 * @template Name - The full string, including the namespace.
 */
export type NamespacedBy<
  Namespace extends string,
  Name extends string,
> = Name extends `${Namespace}:${string}` ? Name : never;

export type NotNamespacedBy<
  Namespace extends string,
  Name extends string,
> = Name extends `${Namespace}:${string}` ? never : Name;

export type NamespacedName<Namespace extends string = string> =
  `${Namespace}:${string}`;

/**
 * A messenger that actions and/or events can be delegated to.
 *
 * This is a minimal type interface to avoid complex incompatibilities resulting from generics over
 * invariant types.
 */
type DelegatedMessenger = Pick<
  // The type is broadened to all actions/events because some messenger methods are contravariant
  // over this type (`registerDelegatedActionHandler` and `publishDelegated` for example). If this
  // type is narrowed to just the delegated actions/events, the types for event payload and action
  // parameters would not be wide enough.
  Messenger<string, ActionConstraint, EventConstraint>,
  | '_internalPublishDelegated'
  | '_internalRegisterDelegatedActionHandler'
  | '_internalRegisterDelegatedInitialEventPayload'
  | '_internalUnregisterDelegatedActionHandler'
  | 'captureException'
>;

type StripNamespace<Namespaced extends NamespacedName> =
  Namespaced extends `${string}:${infer Name}` ? Name : never;

/**
 * A message broker for "actions" and "events".
 *
 * The messenger allows registering functions as 'actions' that can be called elsewhere,
 * and it allows publishing and subscribing to events. Both actions and events are identified by
 * unique strings prefixed by a namespace (which is delimited by a colon, e.g.
 * `Namespace:actionName`).
 *
 * @template Action - A type union of all Action types.
 * @template Event - A type union of all Event types.
 * @template Namespace - The namespace for the messenger.
 */
export class Messenger<
  Namespace extends string,
  Action extends ActionConstraint = never,
  Event extends EventConstraint = never,
  Parent extends Messenger<
    string,
    ActionConstraint,
    EventConstraint,
    // Use `any` to avoid preventing a parent from having a parent. `any` is harmless in a type
    // constraint anyway, it's the one totally safe place to use it.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    any
  > = never,
> {
  readonly #namespace: Namespace;

  /**
   * The parent messenger. All actions/events under this namespace are automatically delegated to
   * the parent messenger.
   */
  readonly #parent?: DelegatedMessenger;

  readonly #actions = new Map<Action['type'], Action['handler']>();

  readonly #events = new Map<Event['type'], EventSubscriptionMap<Event>>();

  #lastSubscriptionId = 0;

  /**
   * In-progress publishes, keyed by event type. A key is present for the
   * duration of a publish (so presence means "publishing"); its array collects
   * re-entrant publishes of that event, drained when the publish finishes.
   */
  readonly #deferredPublishes = new Map<Event['type'], (() => void)[]>();

  /**
   * The set of messengers we've delegated events to and their event handlers, by event type.
   */
  readonly #subscriptionDelegationTargets = new Map<
    Event['type'],
    Map<DelegatedMessenger, ExtractEventHandler<Event, Event['type']>>
  >();

  /**
   * The set of messengers we've delegated actions to, by action type.
   */
  readonly #actionDelegationTargets = new Map<
    Action['type'],
    Set<DelegatedMessenger>
  >();

  /**
   * A map of functions for getting the initial event payload.
   *
   * Used only for events that represent state changes.
   */
  readonly #initialEventPayloadGetters = new Map<
    Event['type'],
    () => ExtractEventPayload<Event, Event['type']>
  >();

  /**
   * A cache of selector return values for their respective handlers.
   */
  readonly #eventPayloadCache = new Map<
    GenericEventHandler,
    unknown | undefined
  >();

  /**
   * Reports an error to an error monitoring service.
   *
   * @param error - The error to report.
   */
  readonly captureException?: (error: Error) => void;

  /**
   * Construct a messenger.
   *
   * If a parent messenger is given, all actions and events under this messenger's namespace will
   * be delegated to the parent automatically.
   *
   * @param args - Constructor arguments
   * @param args.captureException - Reports an error to an error monitoring service.
   * @param args.namespace - The messenger namespace.
   * @param args.parent - The parent messenger.
   */
  constructor({
    captureException,
    namespace,
    parent,
  }: {
    captureException?: (error: Error) => void;
    namespace: Namespace;
    parent?: Action['type'] extends MessengerActions<Parent>['type']
      ? Event['type'] extends MessengerEvents<Parent>['type']
        ? Parent
        : never
      : never;
  }) {
    this.#namespace = namespace;
    this.#parent = parent;
    this.captureException = captureException ?? this.#parent?.captureException;
  }

  /**
   * Register an action handler.
   *
   * This will make the registered function available to call via the `call` method.
   *
   * The action being registered must be under the same namespace as the messenger.
   *
   * @param actionType - The action type. This is a unique identifier for this action.
   * @param handler - The action handler. This function gets called when the `call` method is
   * invoked with the given action type.
   * @throws Will throw when a handler has been registered for this action type already.
   * @template ActionType - A type union of Action type strings under this messenger's namespace.
   */
  registerActionHandler<
    ActionType extends Action['type'] & NamespacedName<Namespace>,
  >(actionType: ActionType, handler: ActionHandler<Action, ActionType>): void {
    if (!this.#isInCurrentNamespace(actionType)) {
      throw new Error(
        `Only allowed registering action handlers prefixed by '${
          this.#namespace
        }:'`,
      );
    }
    this.#registerActionHandler(actionType, handler);
    if (this.#parent) {
      // @ts-expect-error The parent type isn't constructed in a way that proves it supports this
      // action, but this is OK because it's validated in the constructor.
      this.delegate({ actions: [actionType], messenger: this.#parent });
    }
  }

  #registerActionHandler<ActionType extends Action['type']>(
    actionType: ActionType,
    handler: ActionHandler<ActionConstraint, ActionType>,
  ): void {
    if (this.#actions.has(actionType)) {
      throw new Error(
        `A handler for ${actionType} has already been registered`,
      );
    }
    this.#actions.set(actionType, handler);
  }

  /**
   * Registers action handlers for a list of methods on a messenger client
   *
   * @param messengerClient - The object that is expected to make use of the messenger.
   * @param methodNames - The names of the methods on the messenger client to register as action
   * handlers.
   * @template MessengerClient - The type expected to make use of the messenger.
   * @template MethodNames - The type union of method names to register as action handlers.
   */
  registerMethodActionHandlers<
    MessengerClient extends { name: Namespace },
    MethodNames extends keyof MessengerClient & StripNamespace<Action['type']>,
  >(
    messengerClient: MessengerClient,
    methodNames: readonly MethodNames[],
  ): void {
    for (const methodName of methodNames) {
      const method = messengerClient[methodName];
      if (typeof method === 'function') {
        const actionType = `${messengerClient.name}:${methodName}` as const;
        this.registerActionHandler(actionType, method.bind(messengerClient));
      }
    }
  }

  /**
   * Unregister an action handler.
   *
   * This will prevent this action from being called.
   *
   * The action being unregistered must be under the same namespace as the messenger.
   *
   * @param actionType - The action type. This is a unique identifier for this action.
   * @template ActionType - A type union of Action type strings under this messenger's namespace.
   */
  unregisterActionHandler<
    ActionType extends Action['type'] & NamespacedName<Namespace>,
  >(actionType: ActionType): void {
    if (!this.#isInCurrentNamespace(actionType)) {
      throw new Error(
        `Only allowed unregistering action handlers prefixed by '${
          this.#namespace
        }:'`,
      );
    }
    this.#unregisterActionHandler(actionType);
  }

  #unregisterActionHandler<ActionType extends Action['type']>(
    actionType: ActionType,
  ): void {
    this.#actions.delete(actionType);
  }

  /**
   * Unregister all action handlers.
   *
   * This prevents all actions from being called.
   */
  clearActions(): void {
    for (const actionType of this.#actions.keys()) {
      this.#unregisterActionHandler(actionType);
    }
  }

  /**
   * Get the types of all actions that this messenger can call directly.
   *
   * This includes actions registered on this messenger as well as actions that
   * have been delegated to it from another messenger.
   *
   * Note that this reflects the registrations on this specific messenger
   * instance.
   *
   * @returns An array of every action type this messenger can call directly.
   */
  getRegisteredActionTypes(): string[] {
    return [...this.#actions.keys()];
  }

  /**
   * Get the action handler for a given action type.
   *
   * This is a protected method to allow subclasses to override the way action
   * handlers are retrieved, for example to implement custom delegation logic.
   *
   * @param actionType - The action type. This is a unique identifier for this
   * action.
   * @returns The action handler for the given action type, or undefined if no
   * handler has been registered.
   */
  protected getAction(
    actionType: Action['type'],
  ): ActionConstraint['handler'] | undefined {
    return this.#actions.get(actionType);
  }

  /**
   * Create a new messenger as a child of this messenger (the "parent").
   * All actions/events are delegated from the child to the parent, and the specified actions/events are delegated from the parent to the child.
   *
   * @param args - Arguments.
   * @param args.namespace - The child messenger namespace.
   * @param args.actions - A list of action types to delegate to the child messenger.
   * @param args.events - A list of event types to delegate to the child messenger.
   * @returns The child messenger.
   */
  buildChild<
    ChildNamespace extends string,
    ChildAction extends Action,
    ChildEvent extends Event,
  >({
    namespace,
    actions,
    events,
  }: {
    namespace: ChildNamespace;
    actions?: ChildAction['type'][];
    events?: ChildEvent['type'][];
  }): Messenger<ChildNamespace, ChildAction, ChildEvent> {
    const childMessenger = new Messenger<
      ChildNamespace,
      ChildAction,
      ChildEvent,
      typeof this
    >({
      namespace,
      // @ts-expect-error TypeScript cannot correctly infer this, but should be safe
      // given `ChildAction extends Action` and `ChildEvent extends Event`.
      parent: this,
    });

    this.delegate({
      messenger: childMessenger,
      actions,
      events,
    });

    return childMessenger;
  }

  /**
   * Call an action.
   *
   * This function will call the action handler corresponding to the given action type, passing
   * along any parameters given.
   *
   * @param actionType - The action type. This is a unique identifier for this action.
   * @param params - The action parameters. These must match the type of the parameters of the
   * registered action handler.
   * @throws Will throw when no handler has been registered for the given type.
   * @template ActionType - A type union of Action type strings.
   * @returns The action return value.
   */
  call<ActionType extends Action['type']>(
    actionType: ActionType,
    ...params: ExtractActionParameters<Action, ActionType>
  ): ExtractActionResponse<Action, ActionType> {
    const handler = this.getAction(actionType) as
      | ActionHandler<Action, ActionType>
      | undefined;

    if (!handler) {
      throw new Error(
        this.#isInCurrentNamespace(actionType)
          ? `A handler for ${actionType} has not been registered`
          : `A handler for ${actionType} has not been delegated to ${this.#namespace}`,
      );
    }

    return handler(...params);
  }

  /**
   * Register a function for getting the initial payload for an event.
   *
   * This is used for events that represent a state change, where the payload is the state.
   * Registering a function for getting the payload allows event selectors to have a point of
   * comparison the first time state changes.
   *
   * The event type must be under the same namespace as the messenger.
   *
   * @param args - The arguments to this function
   * @param args.eventType - The event type to register a payload for.
   * @param args.getPayload - A function for retrieving the event payload.
   * @template EventType - A type union of Event type strings under this messenger's namespace.
   */
  registerInitialEventPayload<
    EventType extends Event['type'] & NamespacedName<Namespace>,
  >({
    eventType,
    getPayload,
  }: {
    eventType: EventType;
    getPayload: () => ExtractEventPayload<Event, EventType>;
  }): void {
    if (!this.#isInCurrentNamespace(eventType)) {
      throw new Error(
        `Only allowed registering initial payloads for events prefixed by '${
          this.#namespace
        }:'`,
      );
    }
    if (
      this.#parent &&
      !this.#subscriptionDelegationTargets.get(eventType)?.has(this.#parent)
    ) {
      // @ts-expect-error The parent type isn't constructed in a way that proves it supports this
      // event, but this is OK because it's validated in the constructor.
      this.delegate({ events: [eventType], messenger: this.#parent });
    }
    this.#registerInitialEventPayload({ eventType, getPayload });
  }

  #registerInitialEventPayload<EventType extends Event['type']>({
    eventType,
    getPayload,
  }: {
    eventType: EventType;
    getPayload: () => ExtractEventPayload<Event, EventType>;
  }): void {
    this.#initialEventPayloadGetters.set(eventType, getPayload);
    const delegationTargets =
      this.#subscriptionDelegationTargets.get(eventType);
    if (!delegationTargets) {
      return;
    }
    for (const messenger of delegationTargets.keys()) {
      messenger._internalRegisterDelegatedInitialEventPayload({
        eventType,
        getPayload,
      });
    }
  }

  /**
   * Publish an event.
   *
   * Publishes the given payload to handlers already subscribed to this event.
   * Handlers added during delivery only receive subsequent events.
   *
   * Note that this method should never throw directly. Any errors from
   * subscribers are captured and re-thrown in a timeout handler.
   *
   * The event being published must be under the same namespace as the messenger.
   *
   * @param eventType - The event type. This is a unique identifier for this event.
   * @param payload - The event payload. The type of the parameters for each event handler must
   * match the type of this payload.
   * @template EventType - A type union of Event type strings under this messenger's namespace.
   */
  publish<EventType extends Event['type'] & NamespacedName<Namespace>>(
    eventType: EventType & NamespacedName<Namespace>,
    ...payload: ExtractEventPayload<Event, EventType>
  ): void {
    if (!this.#isInCurrentNamespace(eventType)) {
      throw new Error(
        `Only allowed publishing events prefixed by '${this.#namespace}:'`,
      );
    }
    if (
      this.#parent &&
      !this.#subscriptionDelegationTargets.get(eventType)?.has(this.#parent)
    ) {
      // @ts-expect-error The parent type isn't constructed in a way that proves it supports this
      // event, but this is OK because it's validated in the constructor.
      this.delegate({ events: [eventType], messenger: this.#parent });
    }
    this.#publish(eventType, ...payload);
  }

  #publish<EventType extends Event['type']>(
    eventType: EventType,
    ...payload: ExtractEventPayload<Event, EventType>
  ): void {
    // Capture the boundary at publish time, even if delivery is deferred.
    const lastSubscriptionId = this.#lastSubscriptionId;

    // Defer a re-entrant publish of the same event (e.g. a subscriber that
    // publishes the event it is handling). Delivering it inline would let the
    // in-progress publish resume and re-deliver its now-stale payload to the
    // subscribers it had not reached yet.
    const inProgress = this.#deferredPublishes.get(eventType);
    if (inProgress) {
      inProgress.push((): void =>
        this.#deliverToSubscribers(eventType, lastSubscriptionId, ...payload),
      );
      return;
    }

    const deferred: (() => void)[] = [];
    this.#deferredPublishes.set(eventType, deferred);
    try {
      this.#deliverToSubscribers(eventType, lastSubscriptionId, ...payload);

      // Drain deferred publishes in order. The array grows as further
      // re-entrant publishes push onto it; the iterator reads those too.
      for (const run of deferred) {
        run();
      }
    } finally {
      this.#deferredPublishes.delete(eventType);
    }
  }

  #deliverToSubscribers<EventType extends Event['type']>(
    eventType: EventType,
    lastSubscriptionId: number,
    ...payload: ExtractEventPayload<Event, EventType>
  ): void {
    const subscribers = this.#events.get(eventType);

    if (subscribers) {
      for (const [handler, { id, selector }] of subscribers.entries()) {
        // Map iterators include new entries. Stop at the first one so we can
        // still honor removals without copying the map on every publish.
        if (id > lastSubscriptionId) {
          break;
        }
        try {
          if (selector) {
            const previousValue = this.#eventPayloadCache.get(handler);
            const newValue = selector(...payload);

            if (newValue !== previousValue) {
              this.#eventPayloadCache.set(handler, newValue);
              handler(newValue, previousValue);
            }
          } else {
            // oxlint-disable-next-line typescript/no-unnecessary-type-assertion
            (handler as GenericEventHandler)(...payload);
          }
        } catch (error) {
          // Capture error without interrupting the event publishing.
          if (this.captureException) {
            this.captureException(
              error instanceof Error ? error : new Error(String(error)),
            );
          } else {
            console.error(error);
          }
        }
      }
    }
  }

  /**
   * Subscribe to an event.
   *
   * Registers the given function as an event handler for the given event type.
   *
   * @param eventType - The event type. This is a unique identifier for this event.
   * @param handler - The event handler. The type of the parameters for this event handler must
   * match the type of the payload for this event type.
   * @template EventType - A type union of Event type strings.
   */
  subscribe<EventType extends Event['type']>(
    eventType: EventType,
    handler: ExtractEventHandler<Event, EventType>,
  ): void;

  /**
   * Subscribe to an event, with a selector.
   *
   * Registers the given handler function as an event handler for the given
   * event type. When an event is published, its payload is first passed to the
   * selector. The event handler is only called if the selector's return value
   * differs from its last known return value.
   *
   * @param eventType - The event type. This is a unique identifier for this event.
   * @param handler - The event handler. The type of the parameters for this event
   * handler must match the return type of the selector.
   * @param selector - The selector function used to select relevant data from
   * the event payload. The type of the parameters for this selector must match
   * the type of the payload for this event type.
   * @template EventType - A type union of Event type strings.
   * @template SelectorReturnValue - The selector return value.
   */
  subscribe<EventType extends Event['type'], SelectorReturnValue>(
    eventType: EventType,
    handler: SelectorEventHandler<SelectorReturnValue>,
    selector: SelectorFunction<Event, EventType, SelectorReturnValue>,
  ): void;

  subscribe<EventType extends Event['type'], SelectorReturnValue>(
    eventType: EventType,
    handler:
      | ExtractEventHandler<Event, EventType>
      | SelectorEventHandler<SelectorReturnValue>,
    selector?: SelectorFunction<Event, EventType, SelectorReturnValue>,
  ): void {
    // Widen type of event handler by dropping ReturnType parameter.
    //
    // We need to drop it here because it's used as the parameter to the event handler, and
    // functions in general are contravariant over the parameter type. This means the type is no
    // longer valid once it's added to a broader type union with other handlers (because as far
    // as TypeScript knows, we might call the handler with output from a different selector).
    //
    // This cast means the type system is not guaranteeing the handler is called with the matching
    // input selector return value. The parameter types do ensure they match when `subscribe` is
    // called, but past that point we need to make sure of that with manual review and tests
    // instead.
    const widenedHandler = handler as
      | ExtractEventHandler<Event, EventType>
      | SelectorEventHandler;
    this.#subscribe(eventType, widenedHandler, { delegation: false, selector });

    if (selector) {
      const getPayload = this.#initialEventPayloadGetters.get(eventType);
      if (getPayload) {
        const initialValue = selector(...getPayload());
        this.#eventPayloadCache.set(widenedHandler, initialValue);
      }
    }
  }

  /**
   * Subscribe to an event.
   *
   * @param eventType - The event type. This is a unique identifier for this event.
   * @param handler - The event handler. The type of the parameters for this event handler must
   * match the type of the payload for this event type.
   * @param metadata - Event metadata.
   * @template SubscribedEvent - The event being subscribed to.
   * @template SelectorReturnValue - The selector return value.
   */
  #subscribe<SubscribedEvent extends EventConstraint>(
    eventType: SubscribedEvent['type'],
    handler:
      | ExtractEventHandler<SubscribedEvent, SubscribedEvent['type']>
      | SelectorEventHandler,
    metadata: SubscriptionMetadata<SubscribedEvent>,
  ): void {
    let subscribers = this.#events.get(eventType);
    if (!subscribers) {
      subscribers = new Map();
      this.#events.set(eventType, subscribers);
    }
    // Updating an existing key preserves its position in the map.
    const existing = subscribers.get(handler);
    if (!existing) {
      this.#lastSubscriptionId += 1;
    }
    subscribers.set(handler, {
      ...metadata,
      id: existing?.id ?? this.#lastSubscriptionId,
    });
  }

  /**
   * Subscribe to an event, with a selector, invoking the handler exactly once.
   *
   * Registers the given handler function as an event handler for the given
   * event type. When an event is published, its payload is first passed to the
   * selector. The event handler is only called if the selector's return value
   * differs from its last known return value. Additionally if the optional condition
   * function is provided, it is checked whether it returns `true`.
   * The handler is invoked at most once, after which the subscription is removed.
   *
   * @param eventType - The event type. This is a unique identifier for this event.
   * @param handler - The event handler. The type of the parameters for this event
   * handler must match the return type of the selector.
   * @param options - Options bag.
   * @param options.selector - The selector function used to select relevant data
   * from the event payload. The type of the parameters for this selector must
   * match the type of the payload for this event type.
   * @param options.condition - An optional predicate evaluated against the
   * selector's return value. The handler is only invoked when this returns `true`.
   * @template EventType - A type union of Event type strings.
   * @template SelectorReturnValue - The selector return value.
   * @example
   * ```typescript
   * messenger.subscribeOnce(
   *   'TransactionController:transactionConfirmed',
   *   (hash) => { ... },
   *   { selector: (tx) => tx.hash, condition: (hash) => hash === 'foo' },
   * );
   * ```
   */
  subscribeOnce<EventType extends Event['type'], SelectorReturnValue>(
    eventType: EventType,
    handler: SelectorEventHandler<SelectorReturnValue>,
    options: {
      selector: SelectorFunction<Event, EventType, SelectorReturnValue>;
      condition?: (value: SelectorReturnValue) => boolean;
    },
  ): void;

  /**
   * Subscribe to an event, invoking the handler exactly once.
   *
   * Registers the given function as an event handler for the given event type
   * and automatically unsubscribes after the first invocation.
   *
   * If `options.condition` is provided, the handler is only invoked (and the
   * subscription only removed) when the condition returns `true`.
   *
   * @param eventType - The event type. This is a unique identifier for this event.
   * @param handler - The event handler. The type of the parameters for this event
   * handler must match the type of the payload for this event type.
   * @param options - Options bag.
   * @param options.condition - A predicate evaluated against the event payload.
   * The handler is only invoked when this returns `true`.
   * @template EventType - A type union of Event type strings.
   * @example
   * ```typescript
   * messenger.subscribeOnce(
   *   'TransactionController:transactionConfirmed',
   *   (tx) => { ... },
   *   { condition: (tx) => tx.hash === 'foo' },
   * );
   * ```
   */
  subscribeOnce<EventType extends Event['type']>(
    eventType: EventType,
    handler: ExtractEventHandler<Event, EventType>,
    options?: {
      condition?: (
        ...payload: ExtractEventPayload<Event, EventType>
      ) => boolean;
    },
  ): void;

  subscribeOnce<EventType extends Event['type'], SelectorReturnValue>(
    eventType: EventType,
    handler:
      | ExtractEventHandler<Event, EventType>
      | SelectorEventHandler<SelectorReturnValue>,
    options?: {
      selector?: SelectorFunction<Event, EventType, SelectorReturnValue>;
      condition?:
        | ((...payload: ExtractEventPayload<Event, EventType>) => boolean)
        | ((value: SelectorReturnValue) => boolean);
    },
  ): void {
    const { selector, condition } = options ?? {};
    // Casting to unknown to handle both the code path where a selector is defined and where it is omitted.
    const internalHandler = (...args: unknown[]): void => {
      if (
        condition &&
        !(condition as (...args: unknown[]) => boolean)(...args)
      ) {
        return;
      }
      this.unsubscribe(eventType, internalHandler);
      (handler as (...args: unknown[]) => void)(...args);
    };

    this.subscribe(
      eventType,
      internalHandler,
      selector as SelectorFunction<Event, EventType, SelectorReturnValue>,
    );
  }

  /**
   * Return a promise that resolves the next time the selector's return value
   * changes and, if provided, the `options.condition` predicate returns `true`.
   *
   * @param eventType - The event type. This is a unique identifier for this event.
   * @param options - Options bag.
   * @param options.selector - The selector function used to select relevant data
   * from the event payload.
   * @param options.condition - An optional predicate evaluated against the
   * selector's return value. The promise only resolves when this returns `true`.
   * @template EventType - A type union of Event type strings.
   * @template SelectorReturnValue - The selector return value.
   * @returns A promise that resolves with the selector's return value.
   * @example
   * ```typescript
   * const [hash] = await messenger.waitUntil(
   *   'TransactionController:transactionConfirmed',
   *   { selector: (tx) => tx.hash, condition: (hash) => hash === 'foo' },
   * );
   * ```
   */
  waitUntil<EventType extends Event['type'], SelectorReturnValue>(
    eventType: EventType,
    options: {
      selector: SelectorFunction<Event, EventType, SelectorReturnValue>;
      condition?: (value: SelectorReturnValue) => boolean;
    },
  ): Promise<[SelectorReturnValue, SelectorReturnValue | undefined]>;

  /**
   * Return a promise that resolves the next time the given event is published.
   *
   * If `options.condition` is provided, the promise only resolves when the
   * condition returns `true`.
   *
   * @param eventType - The event type. This is a unique identifier for this event.
   * @param options - Options bag.
   * @param options.condition - A predicate evaluated against the event payload.
   * The promise only resolves when this returns `true`.
   * @template EventType - A type union of Event type strings.
   * @returns A promise that resolves with the event payload.
   * @example
   * ```typescript
   * const [transactionMeta] = await messenger.waitUntil(
   *   'TransactionController:transactionConfirmed',
   *   { condition: (tx) => tx.hash === 'foo' },
   * );
   * ```
   * @example
   * ```typescript
   * await messenger.waitUntil('KeyringController:unlock');
   * ```
   */
  waitUntil<EventType extends Event['type']>(
    eventType: EventType,
    options?: {
      condition?: (
        ...payload: ExtractEventPayload<Event, EventType>
      ) => boolean;
    },
  ): Promise<ExtractEventPayload<Event, EventType>>;

  waitUntil<EventType extends Event['type'], SelectorReturnValue>(
    eventType: EventType,
    options?: {
      selector?: SelectorFunction<Event, EventType, SelectorReturnValue>;
      condition?:
        | ((...payload: ExtractEventPayload<Event, EventType>) => boolean)
        | ((value: SelectorReturnValue) => boolean);
    },
  ): Promise<SelectorReturnValue | ExtractEventPayload<Event, EventType>[0]> {
    return new Promise((resolve) => {
      this.subscribeOnce(
        eventType,
        (...args) => resolve(args),
        options as {
          selector: SelectorFunction<Event, EventType, SelectorReturnValue>;
          condition?: (value: SelectorReturnValue) => boolean;
        },
      );
    });
  }

  /**
   * Unsubscribe from an event.
   *
   * Unregisters the given function as an event handler for the given event.
   *
   * @param eventType - The event type. This is a unique identifier for this event.
   * @param handler - The event handler to unregister.
   * @throws Will throw when the given event handler is not registered for this event.
   * @template EventType - A type union of Event type strings.
   * @template SelectorReturnValue - The selector return value.
   */
  unsubscribe<EventType extends Event['type'], SelectorReturnValue = unknown>(
    eventType: EventType,
    handler:
      | ExtractEventHandler<Event, EventType>
      | SelectorEventHandler<SelectorReturnValue>,
  ): void {
    const subscribers = this.#events.get(eventType);

    // Widen type of event handler by dropping ReturnType parameter.
    //
    // We need to drop it here because it's used as the parameter to the event handler, and
    // functions in general are contravariant over the parameter type. This means the type is no
    // longer valid once it's added to a broader type union with other handlers (because as far
    // as TypeScript knows, we might call the handler with output from a different selector).
    //
    // This poses no risk in this case, since we never call the handler past this point.
    const widenedHandler = handler as
      | ExtractEventHandler<Event, EventType>
      | SelectorEventHandler;
    if (!subscribers) {
      throw new Error(`Subscription not found for event: ${eventType}`);
    }
    const metadata = subscribers.get(widenedHandler);
    if (!metadata) {
      throw new Error(`Subscription not found for event: ${eventType}`);
    }
    if (metadata.selector) {
      this.#eventPayloadCache.delete(widenedHandler);
    }

    subscribers.delete(widenedHandler);
  }

  /**
   * Clear subscriptions for a specific event.
   *
   * This will remove all subscribed handlers for this event registered from this messenger. The
   * event may still have subscribers if it has been delegated to another messenger.
   *
   * @param eventType - The event type. This is a unique identifier for this event.
   * @template EventType - A type union of Event type strings.
   */
  clearEventSubscriptions<EventType extends Event['type']>(
    eventType: EventType,
  ): void {
    const subscriptions = this.#events.get(eventType);
    if (!subscriptions) {
      return;
    }

    for (const [handler, metadata] of subscriptions.entries()) {
      if (metadata.delegation) {
        continue;
      }
      subscriptions.delete(handler);
    }

    if (subscriptions.size === 0) {
      this.#events.delete(eventType);
    }
  }

  /**
   * Clear all subscriptions.
   *
   * This will remove all subscribed handlers for all events registered from this messenger. Events
   * may still have subscribers if they are delegated to another messenger.
   */
  clearSubscriptions(): void {
    for (const eventType of this.#events.keys()) {
      this.clearEventSubscriptions(eventType);
    }
  }

  /**
   * Delegate actions and/or events to another messenger.
   *
   * The messenger these actions/events are delegated to will be able to call these actions and
   * subscribe to these events.
   *
   * Note that the messenger these actions/events are delegated to must still have these
   * actions/events included in its type definition (as part of the Action and Event type
   * parameters). Actions and events are statically type checked, they cannot be delegated
   * dynamically at runtime.
   *
   * @param args - Arguments.
   * @param args.actions - The action types to delegate.
   * @param args.events - The event types to delegate.
   * @param args.messenger - The messenger to delegate to.
   * @template Delegatee - The messenger the actions/events are delegated to.
   * @template DelegatedActions - An array of delegated action types.
   * @template DelegatedEvents - An array of delegated event types.
   */
  delegate<
    Delegatee extends Messenger<string, ActionConstraint, EventConstraint>,
    DelegatedActions extends (MessengerActions<Delegatee>['type'] &
      Action['type'])[],
    DelegatedEvents extends (MessengerEvents<Delegatee>['type'] &
      Event['type'])[],
  >({
    actions,
    events,
    messenger,
  }: {
    actions?: DelegatedActions;
    events?: DelegatedEvents;
    messenger: Delegatee;
  }): void {
    for (const actionType of actions ?? []) {
      const delegatedActionHandler = (
        ...args: ExtractActionParameters<
          MessengerActions<Delegatee> & Action,
          typeof actionType
        >
      ): ExtractActionResponse<
        MessengerActions<Delegatee> & Action,
        typeof actionType
      > => {
        // Cast to get more specific type, for this specific action
        // The types get collapsed by `this.#actions`
        const actionHandler = this.getAction(actionType) as
          | ActionHandler<
              MessengerActions<Delegatee> & Action,
              typeof actionType
            >
          | undefined;

        if (!actionHandler) {
          throw new Error(
            `A handler for ${actionType} has not been registered`,
          );
        }

        return actionHandler(...args);
      };
      let delegationTargets = this.#actionDelegationTargets.get(actionType);
      if (!delegationTargets) {
        delegationTargets = new Set<DelegatedMessenger>();
        this.#actionDelegationTargets.set(actionType, delegationTargets);
      }
      if (delegationTargets.has(messenger)) {
        throw new Error(
          `The action '${actionType}' has already been delegated to this messenger`,
        );
      }
      delegationTargets.add(messenger);

      messenger._internalRegisterDelegatedActionHandler(
        actionType,
        delegatedActionHandler,
      );
    }
    for (const eventType of events ?? []) {
      const untypedSubscriber = (
        ...payload: ExtractEventPayload<
          MessengerEvents<Delegatee> & Event,
          typeof eventType
        >
      ): void => {
        messenger._internalPublishDelegated(eventType, ...payload);
      };
      // Cast to get more specific subscriber type for this specific event.
      // The types get collapsed here to the type union of all delegated
      // events, rather than the single subscriber type corresponding to this
      // event.
      const subscriber = untypedSubscriber as ExtractEventHandler<
        MessengerEvents<Delegatee> & Event,
        typeof eventType
      >;
      let delegatedEventSubscriptions =
        this.#subscriptionDelegationTargets.get(eventType);
      if (!delegatedEventSubscriptions) {
        delegatedEventSubscriptions = new Map();
        this.#subscriptionDelegationTargets.set(
          eventType,
          delegatedEventSubscriptions,
        );
      }
      if (delegatedEventSubscriptions.has(messenger)) {
        throw new Error(
          `The event '${eventType}' has already been delegated to this messenger`,
        );
      }
      delegatedEventSubscriptions.set(messenger, subscriber);
      const getPayload = this.#initialEventPayloadGetters.get(eventType);
      if (getPayload) {
        messenger._internalRegisterDelegatedInitialEventPayload({
          eventType,
          getPayload,
        });
      }

      this.#subscribe(eventType, subscriber, { delegation: true });
    }
  }

  /**
   * Delegate all external actions and events to another messenger, with
   * compile-time exhaustiveness checking.
   *
   * Unlike {@link delegate}, which accepts a partial list of actions/events,
   * this method requires that **every** action and event the delegatee needs
   * from outside its own namespace is included. If any are missing, TypeScript
   * produces a type error showing the missing items.
   *
   * The source messenger's action/event types must include every required
   * external item. Items the source cannot provide still appear in the
   * missing set, so incomplete source typing fails loudly instead of being
   * silently skipped.
   *
   * Use this when a single source messenger provides all external
   * actions/events for a child messenger (the common pattern in controller
   * initialisation).
   *
   * @param args - Arguments.
   * @param args.actions - The action types to delegate. Must include every
   *   action type defined on the delegatee that is **not** under its own
   *   namespace.
   * @param args.events - The event types to delegate. Must include every event
   *   type defined on the delegatee that is **not** under its own namespace.
   * @param args.messenger - The messenger to delegate to.
   * @template Delegatee - The messenger the actions/events are delegated to.
   * @template DelegatedActions - An array of delegated action type strings.
   * @template DelegatedEvents - An array of delegated event type strings.
   */
  delegateAll<
    Delegatee extends Messenger<string, ActionConstraint, EventConstraint>,
    DelegatedActions extends (MessengerActions<Delegatee>['type'] &
      Action['type'])[],
    DelegatedEvents extends (MessengerEvents<Delegatee>['type'] &
      Event['type'])[],
  >({
    actions,
    events,
    messenger,
  }: {
    messenger: Delegatee;
    actions: RequireExhaustive<
      NotNamespacedBy<
        MessengerNamespace<Delegatee>,
        MessengerActions<Delegatee>['type']
      >,
      DelegatedActions
    >;
    events: RequireExhaustive<
      NotNamespacedBy<
        MessengerNamespace<Delegatee>,
        MessengerEvents<Delegatee>['type']
      >,
      DelegatedEvents
    >;
  }): void {
    this.delegate({ actions, events, messenger });
  }

  /**
   * Revoke delegated actions and/or events from another messenger.
   *
   * The messenger these actions/events are delegated to will no longer be able to call these
   * actions or subscribe to these events.
   *
   * @param args - Arguments.
   * @param args.actions - The action types to revoke.
   * @param args.events - The event types to revoke.
   * @param args.messenger - The messenger these actions/events were delegated to.
   * @template Delegatee - The messenger the actions/events are being revoked from.
   * @template DelegatedActions - An array of delegated action types.
   * @template DelegatedEvents - An array of delegated event types.
   */
  revoke<
    Delegatee extends Messenger<string, ActionConstraint, EventConstraint>,
    DelegatedActions extends (MessengerActions<Delegatee>['type'] &
      Action['type'])[],
    DelegatedEvents extends (MessengerEvents<Delegatee>['type'] &
      Event['type'])[],
  >({
    actions,
    events,
    messenger,
  }: {
    actions?: DelegatedActions;
    events?: DelegatedEvents;
    messenger: Delegatee;
  }): void {
    if (messenger === this.#parent) {
      throw new Error('Cannot revoke from parent');
    }
    for (const actionType of actions ?? []) {
      const delegationTargets = this.#actionDelegationTargets.get(actionType);
      if (!delegationTargets?.has(messenger)) {
        // Nothing to revoke
        continue;
      }
      messenger._internalUnregisterDelegatedActionHandler(actionType);
      delegationTargets.delete(messenger);
      if (delegationTargets.size === 0) {
        this.#actionDelegationTargets.delete(actionType);
      }
    }
    for (const eventType of events ?? []) {
      const delegationTargets =
        this.#subscriptionDelegationTargets.get(eventType);
      if (!delegationTargets) {
        // Nothing to revoke
        continue;
      }
      const delegatedSubscriber = delegationTargets.get(messenger);
      if (!delegatedSubscriber) {
        // Nothing to revoke
        continue;
      }
      this.unsubscribe(eventType, delegatedSubscriber);
      delegationTargets.delete(messenger);
      if (delegationTargets.size === 0) {
        this.#subscriptionDelegationTargets.delete(eventType);
      }
    }
  }

  /**
   * Register an action handler for an action delegated from another messenger.
   *
   * This will make the registered function available to call via the `call` method.
   *
   * Note: This is an internal method. Never access this property from another module. This must be
   * exposed as a public property so that these methods can be called internally on other messenger
   * instances.
   *
   * @deprecated Internal use only. Use the `delegate` method for delegation.
   * @param actionType - The action type. This is a unique identifier for this action.
   * @param handler - The action handler. This function gets called when the `call` method is
   * invoked with the given action type.
   * @throws Will throw when a handler has been registered for this action type already.
   * @template ActionType - A type union of Action type strings.
   */
  _internalRegisterDelegatedActionHandler<ActionType extends Action['type']>(
    actionType: ActionType,
    // Using wider `ActionConstraint` type here rather than `Action` because the `Action` type is
    // contravariant over the handler parameter type. Using `Action` would lead to a type error
    // here because the messenger we've delegated to supports _additional_ actions.
    handler: ActionHandler<ActionConstraint, ActionType>,
  ): void {
    this.#registerActionHandler(actionType, handler);
  }

  /**
   * Unregister an action handler for an action delegated from another messenger.
   *
   * This will prevent this action from being called.
   *
   * Note: This is an internal method. Never access this property from another module. This must be
   * exposed as a public property so that these methods can be called internally on other messenger
   * instances.
   *
   * @deprecated Internal use only. Use the `delegate` method for delegation.
   * @param actionType - The action type. This is a unqiue identifier for this action.
   * @template ActionType - A type union of Action type strings.
   */
  _internalUnregisterDelegatedActionHandler<ActionType extends Action['type']>(
    actionType: ActionType,
  ): void {
    this.#unregisterActionHandler(actionType);
  }

  /**
   * Register a function for getting the initial payload for an event that has been delegated from
   * another messenger.
   *
   * This is used for events that represent a state change, where the payload is the state.
   * Registering a function for getting the payload allows event selectors to have a point of
   * comparison the first time state changes.
   *
   * Note: This is an internal method. Never access this property from another module. This must be
   * exposed as a public property so that these methods can be called internally on other messenger
   * instances.
   *
   * @deprecated Internal use only. Use the `delegate` method for delegation.
   * @param args - The arguments to this function
   * @param args.eventType - The event type to register a payload for.
   * @param args.getPayload - A function for retrieving the event payload.
   */
  _internalRegisterDelegatedInitialEventPayload<
    EventType extends Event['type'],
  >({
    eventType,
    getPayload,
  }: {
    eventType: EventType;
    getPayload: () => ExtractEventPayload<Event, EventType>;
  }): void {
    this.#registerInitialEventPayload({ eventType, getPayload });
  }

  /**
   * Publish an event that was delegated from another messenger.
   *
   * Publishes the given payload to all subscribers of the given event type.
   *
   * Note that this method should never throw directly. Any errors from
   * subscribers are captured and re-thrown in a timeout handler.
   *
   * Note: This is an internal method. Never access this property from another module. This must be
   * exposed as a public property so that these methods can be called internally on other messenger
   * instances.
   *
   * @deprecated Internal use only. Use the `delegate` method for delegation.
   * @param eventType - The event type. This is a unique identifier for this event.
   * @param payload - The event payload. The type of the parameters for each event handler must
   * match the type of this payload.
   * @template EventType - A type union of Event type strings.
   */
  _internalPublishDelegated<EventType extends Event['type']>(
    eventType: EventType,
    ...payload: ExtractEventPayload<Event, EventType>
  ): void {
    this.#publish(eventType, ...payload);
  }

  /**
   * Determine whether the given name is within the current namespace.
   *
   * If the current namespace is MOCK_ANY_NAMESPACE, this check always returns true.
   *
   * @param name - The name to check
   * @returns Whether the name is within the current namespace
   */
  #isInCurrentNamespace(name: string): name is NamespacedName<Namespace> {
    return (
      this.#namespace === MOCK_ANY_NAMESPACE ||
      name.startsWith(`${this.#namespace}:`)
    );
  }
}
