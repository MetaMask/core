# Lighter signer provenance for Core E2E

The Core E2E runner builds the official lighter-go v1.0.16 web signer from
source. The release calls this artifact `lighter-signer-web.wasm`. The Core
build stages it as `main.wasm` beside Go's `wasm_exec.js` for the Node E2E bridge.

| Input                    | Pinned value                                                       |
| ------------------------ | ------------------------------------------------------------------ |
| Release                  | `v1.0.16`                                                          |
| Release commit           | `b1223ce99731ece71137cfaa21c210a8f38e31f0`                         |
| Manifest’s source commit | `eb6db2175f28767a900229ef40a05ee406d83542`                         |
| Source-tree SHA-256      | `a915f1f5b8b87ffb51e55c65d9911f5d34a5ef87ac8a6ec12bd3aa63861ebc00` |
| Go toolchain             | `go1.26.8`                                                         |
| WASM SHA-256             | `a079dffac5af1752e301f62a369c62a2bb76c5afe10205277fb8b3fdb6977c64` |
| WASM size                | 8,015,413 bytes                                                    |
| `wasm_exec.js` SHA-256   | `0c949f4996f9a89698e4b5c586de32249c3b69b7baadb64d220073cc04acba14` |

The upstream [release manifest](https://github.com/elliottech/lighter-go/blob/b1223ce99731ece71137cfaa21c210a8f38e31f0/web-wasm/main.manifest.json)
records the source-tree hash and maps it to the published artifacts. The
upstream [build script](https://github.com/elliottech/lighter-go/blob/b1223ce99731ece71137cfaa21c210a8f38e31f0/web-wasm/build.py)
defines the digest inputs and compiler settings. Core uses `GOOS=js`,
`GOARCH=wasm`, `CGO_ENABLED=0`, clears `GOFLAGS`, `GOWASM` and
`GOEXPERIMENT`, and passes `-mod=readonly -buildvcs=false -trimpath '-ldflags=-s -w'`.

## Signer exports

v1.0.16 keeps the Schnorr API key exports and their argument order. Core's
`LighterSignerBridge` uses only this path: `_createClient`, `_createAuthToken`,
`_getTransferTransaction` and the `_sign*` transaction calls. `_signModifyOrder` now also accepts
optional integrator arguments after `nonce`. Core does not send them.

v1.0.16 also exports an ECDSA API key path: `_createECDSAClient`,
`_createECDSAClientByPrv`, `_signChangeECDSAPubKey`, `_signRevokeECDSAPubKey`,
`_getChangeECDSAPubKeyTransaction` and `_getRevokeECDSAPubKeyTransaction`.
Core does not call them. Like `_createClient`, both ECDSA constructors return the
private key as `prv`. A client that exposes them must remove `prv` before the
result leaves the signer boundary, as the Core E2E bridge does for `_createClient`.

From the Core repo root, with Go available on your PATH, rebuild and verify:

```sh
out="$(mktemp -d)"
packages/perps-controller/tests/e2e/lighter/build-wasm.sh --out "$out"
cat "$out/manifest.json"
shasum -a 256 "$out/main.wasm" "$out/wasm_exec.js"
```

The build uses a fresh source checkout and stages output outside that checkout.
It compares both hashes before putting the files in the requested directory.
The builder always uses the pinned release. The `LIGHTER_GO_REF` override has
been removed.

Pass the verified output directory to the E2E driver:

```sh
yarn workspace @metamask/perps-controller exec tsx tests/e2e/lighter.e2e.ts \
  --phase=sign-only --use-dummy-eth-key --wasm-dir="$out"
```

The driver checks both pinned hashes before evaluating `wasm_exec.js` or
instantiating `main.wasm`. This applies to the default `temp/lighter-wasm` cache
and custom directories. Rebuild to `temp/lighter-wasm` with `build-wasm.sh` to
run the driver without `--wasm-dir`.

The E2E validation target is Lighter testnet. Mainnet remains unvalidated
pending a separate mainnet check.
