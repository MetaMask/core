# Learnings — PR #11746 review-fix round

- The onopen handler already retries `#ensureAccountChannels` when the resume marker is `'tradingKey'` and order/fill subscribers exist, so a regression test for the marker must inject the auth failure while the socket is already open — otherwise the reconnect path masks the missing resume-on-signer-ready behavior.
- A transient failure injected via `bridge.execute` often lands after signer setup has already set `#readyApiKeyIndex`; to reproduce the "no signer ready" state, fail `bridge.createClient` (setup) rather than the token mint.
- `rg -r` is `--replace` and only changes displayed output; `-rn` looks like a recursive line-number search but silently rewrites matches in the output. Use `-n` with `-r` omitted.
- `bridge.createClient` is typed as the venue interface, not a Vitest mock — wrap with `vi.mocked(...)` before `.mockRejectedValueOnce` to satisfy oxlint's `no-unsafe-call`.
- The pi environment blocks `git commit` (GPG guard) and `rm -rf`; stage changes and leave committing to the user, use `rmdir`/`trash` for cleanup.
