# Review notes

- Account discovery and trading-key readiness are distinct. Recover public frames without asking for credentials, and authenticate a private orders stream only with existing authority.
- Test both orderings of first discovery and an in-flight empty stream lookup. Generation checks alone do not close the same-wallet lost-wakeup race.
- A getter that bootstraps an indexed stream before the index exists is a narrower case than polling a balance. Resolve the checklist exception before building that client pattern.
