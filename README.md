# MetaMask payment widget

A standalone, zero-dependency embeddable payment widget, `<metamask-pay-widget>`, that sends ETH or ERC-20 (USDC by default) payments through the visitor's MetaMask wallet. An optional companion MetaMask Snap can ask the user to confirm the payment details before the transaction is sent.

No private keys, API keys, or secrets are used or stored by the widget. The receiving address is set by the embedding page.

## Files

- `web/metamask-pay-widget.js` — the custom element (open Shadow DOM, self-registering).
- `web/demo.html` — inline USDC, modal ETH, and Snap-enabled examples, plus a live event log.
- `snap/` — optional companion Snap with a `confirm_payment` RPC method.

## Embed

```html
<script src="metamask-pay-widget.js"></script>

<!-- Inline USDC payment -->
<metamask-pay-widget
  recipient="0xYourReceivingAddress"
  token="USDC"
  amount="100">
</metamask-pay-widget>

<!-- Modal ETH payment -->
<metamask-pay-widget
  recipient="0xYourReceivingAddress"
  token="ETH"
  amount="0.05"
  modal="true"
  label="Pay with ETH">
</metamask-pay-widget>

<!-- Ask a Snap to confirm before sending -->
<metamask-pay-widget
  recipient="0xYourReceivingAddress"
  token="USDC"
  amount="25"
  snap-id="local:http://localhost:8080">
</metamask-pay-widget>
```

The demo pages use `recipient="0x796eD02C4476046371A31E89A07B6366FdC1F4CE"` as the Coinbase receiving address on **Base Mainnet** (8453 / `0x2105`). The USDC examples and the Snap-confirmed USDC payment set `chain-id="0x2105"` and `usdc-contract="0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"` (Circle's native USDC on Base, 6 decimals, [BaseScan](https://basescan.org/address/0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913)). The modal ETH payment to that address also sets `chain-id="0x2105"`. The mUSD payment stays on Ethereum Mainnet. The widget script itself does not contain a recipient.

## Attributes

| Attribute | Default | Description |
| --- | --- | --- |
| `recipient` | none | Receiving address, `0x` plus 40 hex characters. Required before a payment can be sent. |
| `token` | `USDC` | `USDC`, `ETH`, `MUSD` (MetaMask USD), or `CUSTOM` (any ERC-20). |
| `amount` | empty | Default amount. The user can edit it unless `lock-amount="true"`. |
| `lock-amount` | `false` | `true` makes the amount read-only. |
| `chain-id` | `0x1` | Hex chain id. The widget asks MetaMask to switch if the wallet is on another chain. |
| `usdc-contract` | `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48` | ERC-20 contract used for USDC transfers. |
| `token-decimals` | `6` | Decimals for the ERC-20 token. ETH always uses 18. |
| `custom-token-address` | none | ERC-20 contract (`0x` plus 40 hex characters) used when `token="CUSTOM"`. |
| `custom-token-symbol` | `TOKEN` | Display symbol for the custom ERC-20. |
| `custom-token-decimals` | `18` | Decimals for the custom ERC-20, whole number 0-18. |
| `custom-token-fields` | shown | `false` hides the widget's own custom token inputs, for pages that provide their own. |
| `snap-id` | none | Optional Snap id (`local:http://localhost:8080`, `npm:...`). |
| `modal` | `false` | `true` renders a trigger button that opens an accessible dialog (Escape, close button, and backdrop click dismiss it). |
| `label` | `Pay with MetaMask` | Trigger button and header label. |
| `theme` | `light` | `light` or `dark`. |

## Payment flow

1. The widget looks for MetaMask through EIP-6963 (`eip6963:announceProvider` / `eip6963:requestProvider`) and falls back to `window.ethereum`. If no wallet is found, it shows a link to https://metamask.io/download/.
2. It connects with `eth_requestAccounts` and shows the truncated account and network.
3. It checks `eth_chainId` and calls `wallet_switchEthereumChain` when the wallet is on a different chain.
4. If `snap-id` is set, it installs or connects the Snap with `wallet_requestSnaps`, then calls `wallet_invokeSnap` with `method: "confirm_payment"`. The transaction is sent only if the Snap returns `{ approved: true }`. If the wallet does not support Snaps, the widget reports that instead of sending.
5. Amounts are converted to base units with `BigInt`, so there is no floating-point rounding. ETH sets `value` to the hex amount. USDC calls `transfer(address,uint256)`: selector `0xa9059cbb`, the recipient padded to 32 bytes, and the amount padded to 32 bytes, with `value: "0x0"`.
6. The transaction is submitted with `eth_sendTransaction`. The widget shows the transaction hash and, on Ethereum Mainnet (`0x1`), an Etherscan link. A rejection in MetaMask (error code `4001`) is reported as a cancellation.

## Events

Events bubble and cross the Shadow DOM (`bubbles: true, composed: true`).

| Event | `detail` |
| --- | --- |
| `mm-connected` | `{ account, chainId }` |
| `mm-snap-invoked` | `{ snapId, result }` |
| `mm-tx-submitted` | `{ txHash, token, amount, recipient, chainId }` |
| `mm-error` | `{ code, message }` |

```html
<script>
  document.addEventListener("mm-tx-submitted", function (event) {
    console.log(event.detail.txHash);
  });
  document.addEventListener("mm-error", function (event) {
    console.warn(event.detail.code, event.detail.message);
  });
</script>
```

## Custom ERC-20

Set `token="CUSTOM"` to send any ERC-20. The widget shows inputs for the contract address, an optional symbol, and decimals, plus a **Load token metadata** button that reads `symbol()` and `decimals()` from the token contract through MetaMask. The same values can be preset with attributes:

```html
<metamask-pay-widget
  recipient="0x796eD02C4476046371A31E89A07B6366FdC1F4CE"
  token="CUSTOM"
  chain-id="0x2105"
  custom-token-address="0xYourTokenContract"
  custom-token-symbol="TOKEN"
  custom-token-decimals="18">
</metamask-pay-widget>
```

The payment calls `transfer(address,uint256)` (selector `0xa9059cbb`) on the custom contract, with the amount scaled by the custom decimals.

## Send / Swap / Transfer / Receive

`web/demo.html`, `web/open-me.html`, and the root `index.html` organize the page into four tabs:

- **Send** — the existing payment widgets: inline USDC (10,000 USDC default), MetaMask USD (mUSD, `0xacA92E438df0B2401fF60dA7E4337B687a2435DA`), modal ETH, and the Snap-confirmed payment.
- **Swap** — the thirdweb swap & bridge widget.
- **Transfer** — a quick wallet-to-wallet transfer. Choose ETH, USDC, or mUSD and enter a destination address (validated as `0x` plus 40 hex characters); the transfer is signed in MetaMask. When the destination is the Coinbase receive address `0x796eD02C4476046371A31E89A07B6366FdC1F4CE`, USDC and ETH transfers use Base Mainnet (`0x2105`), and USDC uses the native Base contract `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`. mUSD transfers, and USDC transfers to other destinations, stay on Ethereum Mainnet. **Custom ERC-20** is also available: it shows fields for the contract address (`0x` plus 40 hex characters), an optional token symbol, decimals (whole number 0-18, default 18), and a network choice (Base Mainnet by default, or Ethereum Mainnet). **Load token metadata** reads `symbol()` (`0x95d89b41`) and `decimals()` (`0x313ce567`) with `eth_call` through the connected wallet, and falls back to manual entry if no wallet is available. The transfer calls `transfer(address,uint256)` on the custom contract with the entered decimals.
- **Receive** — public receiving addresses with one-click Copy buttons (EVM `0xc62d6e624beef04A2382DD9d07bEf15f2e190E92`, and the Coinbase receive address `0x796eD02C4476046371A31E89A07B6366FdC1F4CE` on Base Mainnet with a BaseScan link and the native Base USDC contract `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, Bitcoin `1KcVhRAdJc7DJSTDB6b6S8KSZ2BYjSoifa` and `1A6Tb3rjPtgDExuf7bYyR2RNSjw3GmgwYM`), followed by the live Bitcoin tracker.

## Bitcoin / Mempool.space & Luxor Pool tracker

The Receive tab shows live data from the public Mempool REST API:

- Confirmed balance (`chain_stats.funded_txo_sum - chain_stats.spent_txo_sum`) and confirmed transaction count (`chain_stats.tx_count`) from `<apiBase>/address/<addr>` for the two watched addresses and the three Luxor Mining Pool addresses (`1MkCDCzHpBsYQivp8MxjY5AkTGG1f2baoe`, `39bitUyBcUu3y3hRTtYprKbTp712t4ZWqK`, `32BfKjhByDSxx3BM5vUkQ3NQq9csZR6nt6`).
- Luxor pool stats from `<apiBase>/v1/mining/pool/luxor`: estimated hashrate (EH/s), 24h and 1-week block counts and share, average block health, total reward (BTC), and all-time blocks.
- Each address links to `https://mempool.space/address/<addr>`. A Refresh button reloads the data, and loading, partial-failure, and error states are shown inline.
- **Mempool Enterprise / Custom API Base URL**: defaults to `https://mempool.space/api`. Save & refresh stores a custom base in `localStorage` (`mempoolApiBase`); Reset returns to the default. Only `http(s)` URLs are accepted. No API keys are used or stored.
- **Live WebSocket feed**: the tracker connects to the free public `wss://mempool.space/api/v1/ws` (derived from the configured API base) and streams the latest block height, mempool transaction count and backlog vsize, projected mempool blocks, recommended fees, and the difficulty adjustment. A status pill shows `WebSocket Live`, `Reconnecting…`, or `REST Fallback`. If the socket drops, it reconnects with exponential backoff (1s up to 30s) and the same network stats are loaded over REST (`/blocks/tip/height`, `/mempool`, `/v1/fees/recommended`, `/v1/fees/mempool-blocks`, `/v1/difficulty-adjustment`) on page load, Refresh, and after a disconnect.
- **Live address watch (WebSocket)**: pick one tracked Bitcoin address to follow live (`track-address`). When it gets a new mempool or confirmed transaction, its row refreshes immediately. The choice is saved in `localStorage` (`mempoolWsWatchAddress`). Luxor pool stats and the other address balances stay on REST.

### Luxor Transactions (Luxor Platform API v2)

A **Luxor Transactions** panel calls the read-only Luxor reporting endpoint `GET {base}/v2/pool/transactions/{currency_type}` for your own Luxor Workspace subaccounts or site.

- **Base URL**: defaults to `https://app.luxor.tech/api`. It can be changed to a local proxy if the browser blocks the direct call (CORS). A custom base URL is saved in `localStorage`; the API key never is.
- **API key**: entered at runtime in a password-masked field and sent as `Authorization: Bearer <token>`. It is kept in memory only, or in `sessionStorage` for the current tab if **Keep key for this tab only** is ticked. It is never hardcoded, never committed, never put in the request URL, and never written to `localStorage`. **Clear key** removes it.
- **Filters**: `currency_type` (`BTC` default, `SC`, `ZEC`, `LTC`, `DOGE`, `LTC_DOGE`), required `start_date` (default 30 days ago) and `end_date` (default today), optional `subaccount_names`, `site_id`, and `transaction_type` (All, `credit`, `debit`), plus `page_number` (default 1) and `page_size` (default 100, max 5000).
- **Results**: a table of `date_time`, `subaccount_name`, `address_name`, `transaction_category`, `transaction_type`, `currency_amount` (8 decimals), `usd_equivalent`, and `transaction_id`, with **Prev** / **Next** pagination driven by `pagination.page_number`, `item_count`, `previous_page_url`, and `next_page_url`.
- **Copy curl**: copies the equivalent `curl` command with the placeholder `<YOUR_LUXOR_API_KEY>` instead of the real key.
- **Errors**: Luxor `400`/`401`/`403` JSON errors are shown with `statusCode`, `code`, `error`, and `message`. If the browser blocks the request (CORS), the status explains that and points to **Copy curl** or a custom proxy base URL.


### Bitcoin Mining & Luxor Pool dashboard

A **Bitcoin Mining & Luxor Pool** panel sits below the Bitcoin / Mempool.space & Luxor Pool tracker and above Luxor Transactions. It is read-only and uses the public Mempool.space API (no keys).

- **Luxor Pool Live Stats** (`/v1/mining/pool/luxor`): estimated hashrate (EH/s), blocks found in the last 24h, last week, and all time, pool health %, and all-time BTC rewards.
- **Pool rank and leaderboard** (`/v1/mining/pools/1w`): Luxor's 1-week rank (for example `#6 of 14`), its 1-week share %, and the top 10 pools with Luxor highlighted.
- **Bitcoin Difficulty Adjustment** (`/v1/difficulty-adjustment`): epoch progress % with a progress bar, estimated retarget change % (for example `+2.40%` or `-1.10%`), remaining blocks to retarget, estimated retarget date/time, average block time (`Xm Ys`), and the previous retarget.
- **Luxor Stratum Connection Helper**: read-only Copy buttons for Stratum V1 TLS (`stratum+ssl://btc-tls.global.luxor.tech:443`), Stratum V1 TCP (`stratum+tcp://btc.global.luxor.tech:700`), and Stratum V2 (`stratum2+tcp://btc.global.luxor.tech:3336/...`).
- **Refresh and live updates**: its own **Refresh mining data** button, the page **Refresh** button, a new-block event on the Mempool.space WebSocket, and a 2-minute background refresh. It follows the saved Mempool Enterprise / Custom API Base URL and falls back to `https://mempool.space/api` if that base fails.
- **Status indicator**: **Live**, **Partial** (one endpoint failed; last good values stay on screen), or **Offline**, with an inline note for any unavailable section.

## Companion Snap

The Snap in `snap/` implements `confirm_payment`. It opens a `snap_dialog` of type `confirmation` showing the recipient, token, amount, and chain id, and returns `{ approved: boolean }`.

```bash
cd snap
npm install
npm run build    # mm-snap build; writes dist/bundle.js and updates the manifest shasum
npm run serve    # mm-snap serve; serves the Snap at http://localhost:8080
```

Then set `snap-id="local:http://localhost:8080"` on the widget. Local Snaps must be loaded from a page served over http://localhost (not a `file://` page), using a MetaMask version that supports Snaps. For production, publish the Snap to npm and use its `npm:` id.

`snap/snap.manifest.json` grants `endowment:rpc` with `dapps: true` and the `snap_dialog` permission. `mm-snap build` writes `snap/dist/bundle.js` and replaces the manifest `shasum` with the real Snap checksum. The Snap source is `snap/src/index.tsx`, configured by `snap/snap.config.js`.

## Demo

Serve the `web/` folder over HTTP and open `demo.html`:

```bash
cd web
python3 -m http.server 8000
```

Then visit http://localhost:8000/demo.html.

## GitHub Pages

Enable GitHub Pages in the repository settings with **GitHub Actions** as the source.
The root `index.html` is the hosted demo, and `.github/workflows/pages.yml` deploys
the repository contents on pushes to `main`.

## MetaMask Agent Wallet

For agent-assisted requests that need user approval, follow MetaMask's
[Approve requests guide](https://docs.metamask.io/agent-wallet/approve-requests/).
The guide covers approval flows for Agent Wallet integrations. It is not used
automatically by the standalone payment widget or the companion Snap.

## Open without a server

`web/open-me.html` is a single self-contained copy of the demo, with the widget script inlined. Open it directly in a browser (including from the iPhone Files app) with no unzip and no web server. A copy is also at `/workspace/metamask-pay-widget-open-me.html` next to the archives.

MetaMask is available in the desktop browser extension, or when the page is opened inside the MetaMask mobile app browser. A normal mobile browser without MetaMask shows the install link and does not send a payment.

### Mempool Enterprise API & WebSocket, private editor, and Swapped.com + Web3Auth

- **Custom Mempool / Enterprise Host** defaults to `mempool.space` and derives `https://<host>/api` and `wss://<host>/api/v1/ws`. The Enterprise page tabs covered here are REST API, Electrum RPC, Websockets, Accelerator Pro, Mining Data, and Pricing. Public REST and WebSocket work without a paid plan. Higher limits, Electrum RPC, Accelerator Pro API access, SLA, co-branded hosts, and dedicated servers are paid Enterprise features.
- The live WebSocket subscribes to `blocks`, `stats`, `mempool-blocks`, `live-2h-chart`, `track-rbf-summary`, `track-addresses`, and `track-tx`. Public `track-addresses` is limited to one address per connection, so each watched address also gets its own `track-address` socket.
- Public REST loaded here: recommended fees, projected mempool blocks, BTC prices, Lightning statistics, mining pools, difficulty adjustment, 2h statistics, and accelerator stats.
- **Private Read & Write Editor** stores an optional SHA-256 passcode hash, watchlist labels/notes, and an optional Etherscan API key in browser `localStorage` only. It can inspect a txid with `GET /api/tx/:txid` and broadcast a user-signed raw transaction with `POST /api/tx`. It does not edit confirmed transactions.
- **Swapped.com + Web3Auth** on the Swap tab stores Web3Auth client ID, network, and chain, plus Swapped.com widget settings, in this browser only. No keys are committed.
