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

The demo page uses `recipient="0xc62d6e624beef04A2382DD9d07bEf15f2e190E92"` only as an example attribute. Replace it with your own address. The widget script itself does not contain a recipient.

## Attributes

| Attribute | Default | Description |
| --- | --- | --- |
| `recipient` | none | Receiving address, `0x` plus 40 hex characters. Required before a payment can be sent. |
| `token` | `USDC` | `USDC` or `ETH`. |
| `amount` | empty | Default amount. The user can edit it unless `lock-amount="true"`. |
| `lock-amount` | `false` | `true` makes the amount read-only. |
| `chain-id` | `0x1` | Hex chain id. The widget asks MetaMask to switch if the wallet is on another chain. |
| `usdc-contract` | `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48` | ERC-20 contract used for USDC transfers. |
| `token-decimals` | `6` | Decimals for the ERC-20 token. ETH always uses 18. |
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

## Companion Snap

The Snap in `snap/` implements `confirm_payment`. It opens a `snap_dialog` of type `confirmation` showing the recipient, token, amount, and chain id, and returns `{ approved: boolean }`.

```bash
cd snap
npm install
npm run build    # mm-snap build; writes dist/bundle.js and updates the manifest shasum
npm run serve    # mm-snap serve; serves the Snap at http://localhost:8080
```

Then set `snap-id="local:http://localhost:8080"` on the widget. Local Snaps must be loaded from a page served over http://localhost (not a `file://` page), using a MetaMask version that supports Snaps. For production, publish the Snap to npm and use its `npm:` id.

`snap/snap.manifest.json` grants `endowment:rpc` with `dapps: true` and the `snap_dialog` permission. The `shasum` is a placeholder until `mm-snap build` fills it in.

## Demo

Serve the `web/` folder over HTTP and open `demo.html`:

```bash
cd web
python3 -m http.server 8000
```

Then visit http://localhost:8000/demo.html.

## Open without a server

`web/open-me.html` is a single self-contained copy of the demo, with the widget script inlined. Open it directly in a browser (including from the iPhone Files app) with no unzip and no web server. A copy is also at `/workspace/metamask-pay-widget-open-me.html` next to the archives.

MetaMask is available in the desktop browser extension, or when the page is opened inside the MetaMask mobile app browser. A normal mobile browser without MetaMask shows the install link and does not send a payment.
