# Rules for `@metamask/perps-controller`

`PerpsController` is the entry point. It passes each call to the right venue, such as HyperLiquid or Lighter, and stays light. Venue code lives with its venue.

The tests in `tests/architecture/` check the rules marked **(test)**. Code that broke a rule before it existed is listed in `tests/architecture/exceptions/`. These lists only get shorter. Adding an entry needs a reason in the pull request and approval from the Perps team.

## Where code goes

- Put venue code under its venue, then its job, such as `src/providers/lighter/orders.ts`. Use the same file name in both venues when the job is the same.
- Put new shared types in `src/types/<topic>.ts`, not in `src/types/index.ts`. **(test)**
- Do not add top-level helpers or types to `PerpsController.ts`, `HyperLiquidProvider.ts` or `LighterProvider.ts`. **(test)**
- Do not add internal helpers to `src/utils/` or `src/constants/`. Every file there can be imported by clients.
- `src/providers/lighter/` and `src/providers/hyperliquid/` never import each other, and never import the provider class they belong to. **(test)**
- A module owns its state or its rules. Pass it only what it needs, never the whole provider or controller.

## Controller actions

- An action passes the call on. Its body has at most 25 lines of code. **(test)**
- A new action, or a new method on `PerpsProvider`, takes one object, even for a single value, or nothing. **(test)**
- Give that object one named type and use it in every layer. A layer that only forwards the call passes the object whole.

## Avoiding breaking changes

A major version ships only when no compatible change can do the job.

- `tests/architecture/public-api.txt` lists every name that clients can import. A removed or renamed line is a breaking change. Update the file with `yarn workspace @metamask/perps-controller test --run -u`. **(test)**
- Add the new form next to the old one, and mark the old one `@deprecated`. To let a method accept both, use a union, not overloads: messenger action types only see the last overload.
- Start a behavior change as an option. A fix for a wrong price or order does not wait.
- Make a value optional from its first version when a venue may not report it. Do not send `'0'`, `'--'` or an empty list for "unknown" or "failed".
- Return an object, not a bare list or number.
- A new error code, order type or status is an addition. Clients must handle values they do not know.
- New members on `PerpsProvider` and `PerpsPlatformDependencies` are optional, because clients implement or mock them.
- Say in the pull request why a breaking change has no compatible alternative.

## Pull requests

- Keep moving code and changing behavior in separate pull requests.
