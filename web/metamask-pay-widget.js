/**
 * <metamask-pay-widget>
 * Zero-dependency, embeddable MetaMask payment widget (open Shadow DOM).
 * Sends ETH or ERC-20 (default USDC, or MetaMask USD / mUSD) payments through the user's MetaMask wallet,
 * with optional MetaMask Snaps confirmation before the transaction.
 *
 * No private keys, API keys, or secrets belong in this file or in page markup.
 * The receiving address is always supplied by the page via the "recipient" attribute.
 *
 * Attributes:
 *   recipient        Ethereum receiving address (0x + 40 hex chars). Required to pay.
 *   token            "USDC" (default), "ETH", "MUSD" (MetaMask USD, mUSD), or "CUSTOM" (any ERC-20).
 *   amount           Default payment amount, editable unless lock-amount="true".
 *   lock-amount      "true" makes the amount read-only.
 *   chain-id         Hex chain id, default "0x1" (Ethereum Mainnet).
 *   usdc-contract    ERC-20 contract, default mainnet USDC.
 *   token-decimals   ERC-20 decimals, default 6 (ETH always uses 18).
 *   custom-token-address   ERC-20 contract (0x + 40 hex chars) used when token="CUSTOM".
 *   custom-token-symbol    Display symbol for the custom ERC-20, default "TOKEN".
 *   custom-token-decimals  Decimals for the custom ERC-20, integer 0-18, default 18.
 *   custom-token-fields    "false" hides the widget's own custom token inputs (when the page supplies them).
 *   snap-id          Optional Snap id, e.g. "local:http://localhost:8080" or "npm:...".
 *   modal            "true" renders a trigger button that opens a modal dialog.
 *   label            Button/header label, default "Pay with MetaMask".
 *   theme            "light" (default) or "dark".
 *
 * Events (bubbles, composed):
 *   mm-connected     { account, chainId }
 *   mm-snap-invoked  { snapId, result }
 *   mm-tx-submitted  { txHash, token, amount, recipient, chainId }
 *   mm-error         { code, message }
 */
(function () {
  "use strict";

  if (typeof window === "undefined" || !window.customElements) return;
  if (customElements.get("metamask-pay-widget")) return;

  var DEFAULT_CHAIN_ID = "0x1";
  var DEFAULT_USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
  var DEFAULT_MUSD = "0xacA92E438df0B2401fF60dA7E4337B687a2435DA";
  var TRANSFER_SELECTOR = "0xa9059cbb";
  var ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
  var DOWNLOAD_URL = "https://metamask.io/download/";

  var CHAINS = {
    "0x1": { name: "Ethereum Mainnet", explorer: "https://etherscan.io" },
    "0xaa36a7": { name: "Sepolia", explorer: "https://sepolia.etherscan.io" },
    "0x4268": { name: "Holesky", explorer: "https://holesky.etherscan.io" },
    "0x5": { name: "Goerli", explorer: "https://goerli.etherscan.io" },
    "0x2105": { name: "Base", explorer: "https://basescan.org" },
    "0xa": { name: "OP Mainnet", explorer: "https://optimistic.etherscan.io" },
    "0xa4b1": { name: "Arbitrum One", explorer: "https://arbiscan.io" },
    "0x89": { name: "Polygon", explorer: "https://polygonscan.com" },
    "0xe708": { name: "Linea", explorer: "https://lineascan.build" }
  };

  /* ---------- pure helpers (exact integer math, no floats) ---------- */

  function isAddress(value) {
    return typeof value === "string" && ADDRESS_RE.test(value.trim());
  }

  function normalizeChainId(value) {
    if (value === undefined || value === null || value === "") return DEFAULT_CHAIN_ID;
    var s = String(value).trim().toLowerCase();
    if (/^0x[0-9a-f]+$/.test(s)) {
      var hex = s.slice(2).replace(/^0+(?=.)/, "");
      return "0x" + hex;
    }
    if (/^[0-9]+$/.test(s)) return "0x" + BigInt(s).toString(16);
    return s;
  }

  function chainName(chainId) {
    var c = CHAINS[chainId];
    if (c) return c.name;
    try { return "Chain " + BigInt(chainId).toString(10); } catch (e) { return String(chainId); }
  }

  /**
   * Convert a decimal amount string to integer base units using BigInt.
   * Throws on invalid input or more fractional digits than the token supports.
   */
  function toBaseUnits(amount, decimals) {
    var s = String(amount === undefined || amount === null ? "" : amount).trim();
    if (!/^\d+(\.\d+)?$|^\.\d+$/.test(s)) {
      throw widgetError("invalid_amount", "Enter a valid amount, for example 100 or 0.5.");
    }
    var parts = s.split(".");
    var whole = parts[0] || "0";
    var frac = parts[1] || "";
    if (frac.length > decimals) {
      throw widgetError("invalid_amount", "Amount has more than " + decimals + " decimal places.");
    }
    while (frac.length < decimals) frac += "0";
    var units = BigInt(whole) * (10n ** BigInt(decimals)) + BigInt(frac || "0");
    if (units <= 0n) throw widgetError("invalid_amount", "Amount must be greater than zero.");
    return units;
  }

  function toHexQuantity(value) {
    return "0x" + BigInt(value).toString(16);
  }

  function pad32(hexNoPrefix) {
    var h = hexNoPrefix.toLowerCase();
    if (h.length > 64) throw widgetError("encoding_error", "Value does not fit in 32 bytes.");
    while (h.length < 64) h = "0" + h;
    return h;
  }

  /** ERC-20 transfer(address,uint256) calldata. */
  function encodeErc20Transfer(recipient, units) {
    if (!isAddress(recipient)) throw widgetError("invalid_recipient", "Recipient must be a 0x address with 40 hex characters.");
    return TRANSFER_SELECTOR + pad32(recipient.trim().slice(2)) + pad32(BigInt(units).toString(16));
  }

  function truncateAddress(addr) {
    if (!addr) return "";
    return addr.slice(0, 6) + "\u2026" + addr.slice(-4);
  }

  function widgetError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  function errorCode(err) {
    if (!err) return "unknown";
    if (err.code !== undefined && err.code !== null) return err.code;
    if (err.data && err.data.originalError && err.data.originalError.code !== undefined) {
      return err.data.originalError.code;
    }
    return "unknown";
  }

  function isUserRejection(err) {
    var code = errorCode(err);
    return code === 4001 || code === "4001";
  }

  function isMethodMissing(err) {
    var code = errorCode(err);
    if (code === 4200 || code === -32601 || code === "4200" || code === "-32601") return true;
    var msg = String((err && err.message) || "").toLowerCase();
    return msg.indexOf("not supported") !== -1 || msg.indexOf("does not exist") !== -1 ||
      msg.indexOf("method not found") !== -1 || msg.indexOf("not available") !== -1;
  }

  /* ---------- EIP-6963 provider discovery ---------- */

  var announced = [];
  var discoveryStarted = false;

  function startDiscovery() {
    if (discoveryStarted) return;
    discoveryStarted = true;
    window.addEventListener("eip6963:announceProvider", function (event) {
      var detail = event && event.detail;
      if (!detail || !detail.provider) return;
      var uuid = detail.info && detail.info.uuid;
      for (var i = 0; i < announced.length; i++) {
        if (uuid && announced[i].info && announced[i].info.uuid === uuid) return;
        if (announced[i].provider === detail.provider) return;
      }
      announced.push(detail);
    });
    try {
      window.dispatchEvent(new Event("eip6963:requestProvider"));
    } catch (e) { /* ignore */ }
  }

  function isMetaMaskInfo(info) {
    if (!info) return false;
    var rdns = String(info.rdns || "").toLowerCase();
    var name = String(info.name || "").toLowerCase();
    return rdns === "io.metamask" || rdns === "io.metamask.flask" || name.indexOf("metamask") !== -1;
  }

  function injectedMetaMask() {
    var eth = window.ethereum;
    if (!eth) return null;
    if (Array.isArray(eth.providers)) {
      for (var i = 0; i < eth.providers.length; i++) {
        if (eth.providers[i] && eth.providers[i].isMetaMask) return eth.providers[i];
      }
    }
    return eth;
  }

  /** Prefer an EIP-6963 MetaMask announcement, then injected window.ethereum. */
  function findProvider() {
    startDiscovery();
    for (var i = 0; i < announced.length; i++) {
      if (isMetaMaskInfo(announced[i].info)) return announced[i].provider;
    }
    var injected = injectedMetaMask();
    if (injected) return injected;
    if (announced.length) return announced[0].provider;
    return null;
  }

  function request(provider, method, params) {
    return Promise.resolve().then(function () {
      return provider.request(params === undefined ? { method: method } : { method: method, params: params });
    });
  }

  /* ---------- styles ---------- */

  var STYLE = [
    ":host { display: inline-block; font-family: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-size: 15px; line-height: 1.45; color: var(--mm-fg);",
    "  --mm-bg: #ffffff; --mm-fg: #1b1b1f; --mm-muted: #5f6368; --mm-border: #e3e3e8; --mm-input: #ffffff;",
    "  --mm-accent: #f6851b; --mm-accent-fg: #ffffff; --mm-soft: #f6f6f8; --mm-danger: #b42318; --mm-ok: #067647; --mm-link: #0b5fff; }",
    ":host([theme='dark']) { --mm-bg: #1c1c21; --mm-fg: #f2f2f4; --mm-muted: #a6a6b0; --mm-border: #34343c; --mm-input: #141418;",
    "  --mm-soft: #25252c; --mm-danger: #ff8a80; --mm-ok: #5dd39e; --mm-link: #8ab4ff; }",
    ":host([hidden]) { display: none; }",
    "* { box-sizing: border-box; }",
    ".panel { width: 340px; max-width: 100%; background: var(--mm-bg); color: var(--mm-fg); border: 1px solid var(--mm-border); border-radius: 16px; padding: 18px; box-shadow: 0 6px 24px rgba(0,0,0,0.08); }",
    ".head { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; }",
    ".logo { width: 30px; height: 30px; flex: none; }",
    "h2 { font-size: 1.05rem; margin: 0; font-weight: 650; }",
    "label { display: block; font-size: 0.82rem; color: var(--mm-muted); margin: 10px 0 4px; }",
    ".amount-row { display: flex; align-items: center; gap: 8px; }",
    "input { width: 100%; font: inherit; padding: 9px 11px; border-radius: 10px; border: 1px solid var(--mm-border); background: var(--mm-input); color: var(--mm-fg); }",
    "input:focus-visible, button:focus-visible, a:focus-visible { outline: 2px solid var(--mm-accent); outline-offset: 2px; }",
    "input[readonly] { background: var(--mm-soft); color: var(--mm-muted); }",
    ".token { font-weight: 650; padding: 8px 10px; border-radius: 10px; background: var(--mm-soft); }",
    ".meta { margin-top: 12px; padding: 10px 12px; border-radius: 10px; background: var(--mm-soft); font-size: 0.85rem; }",
    ".meta div { display: flex; justify-content: space-between; gap: 10px; }",
    ".meta span:first-child { color: var(--mm-muted); }",
    ".meta code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }",
    ".actions { display: flex; flex-direction: column; gap: 8px; margin-top: 14px; }",
    "button { font: inherit; font-weight: 600; cursor: pointer; border-radius: 999px; padding: 10px 16px; border: 1px solid transparent; }",
    "button:disabled { opacity: 0.6; cursor: progress; }",
    ".primary { background: var(--mm-accent); color: var(--mm-accent-fg); }",
    ".secondary { background: transparent; color: var(--mm-fg); border-color: var(--mm-border); }",
    ".custom-token { margin-top: 12px; padding: 10px 12px 12px; border-radius: 10px; border: 1px solid var(--mm-border); }",
    ".custom-token[hidden] { display: none; }",
    ".custom-token label { margin-top: 8px; }",
    ".custom-token label:first-child { margin-top: 0; }",
    ".custom-token input { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88rem; }",
    ".custom-token .custom-row { display: grid; grid-template-columns: 1fr 90px; gap: 8px; }",
    ".custom-token button { margin-top: 10px; padding: 7px 12px; font-size: 0.85rem; }",
    ".custom-status { margin: 8px 0 0; font-size: 0.82rem; color: var(--mm-muted); overflow-wrap: anywhere; }",
    ".custom-status.error { color: var(--mm-danger); }",
    ".custom-status.ok { color: var(--mm-ok); }",
    ".status { margin-top: 12px; font-size: 0.88rem; overflow-wrap: anywhere; }",
    ".status.error { color: var(--mm-danger); }",
    ".status.ok { color: var(--mm-ok); }",
    ".status a { color: var(--mm-link); }",
    ".missing { margin-top: 10px; padding: 10px 12px; border-radius: 10px; border: 1px dashed var(--mm-border); font-size: 0.88rem; }",
    ".missing a { color: var(--mm-link); }",
    "[hidden] { display: none !important; }",
    ".trigger { background: var(--mm-accent); color: var(--mm-accent-fg); display: inline-flex; align-items: center; gap: 8px; }",
    ".overlay { position: fixed; inset: 0; background: rgba(10,10,14,0.55); display: flex; align-items: center; justify-content: center; padding: 16px; z-index: 2147483000; }",
    ".dialog { position: relative; max-width: calc(100vw - 32px); }",
    ".dialog .panel { width: 360px; }",
    ".close { position: absolute; top: 10px; right: 10px; width: 32px; height: 32px; padding: 0; border-radius: 50%; background: var(--mm-soft); color: var(--mm-fg); font-size: 18px; line-height: 1; z-index: 1; }"
  ].join("\n");

  var LOGO = '<svg class="logo" viewBox="0 0 40 40" aria-hidden="true" focusable="false">' +
    '<path fill="#E17726" stroke="#E17726" stroke-width=".3" d="M36.3 3.4 22.4 13.7l2.6-6.1z"/>' +
    '<path fill="#E27625" stroke="#E27625" stroke-width=".3" d="m3.7 3.4 13.8 10.4-2.5-6.2zm26.1 23.3-3.7 5.6 7.9 2.2 2.3-7.7zm-29.6.1 2.2 7.7 7.9-2.2-3.7-5.6z"/>' +
    '<path fill="#E27625" stroke="#E27625" stroke-width=".3" d="m11.9 17.6-2.2 3.3 7.8.4-.3-8.4zm16.2 0-5.4-4.8-.2 8.5 7.8-.4zm-17.8 16.9 4.7-2.3-4-3.1zm10-2.3 4.7 2.3-.6-5.4z"/>' +
    '<path fill="#D5BFB2" stroke="#D5BFB2" stroke-width=".3" d="m25 34.5-4.7-2.3.4 3.1v1.2zm-10 0 4.3 2v-1.2l.3-3.1z"/>' +
    '<path fill="#233447" stroke="#233447" stroke-width=".3" d="m19.4 26.3-3.9-1.1 2.7-1.3zm1.2 0 1.2-2.4 2.8 1.3z"/>' +
    '<path fill="#CC6228" stroke="#CC6228" stroke-width=".3" d="m10.3 32.2.7-5.6-4.3.1zm18.7-5.6.7 5.6 3.6-5.5zm2.3-5.7-7.8.4.7 4 1.2-2.4 2.8 1.3zm-20.9 3.3 2.8-1.3 1.2 2.4.7-4-7.8-.4z"/>' +
    '<path fill="#E27525" stroke="#E27525" stroke-width=".3" d="m8.6 20.9 3.3 6.4-.1-3.1zm19.7 3.3-.1 3.1 3.3-6.4zm-12.6-3.3-.7 4 .9 4.6.2-6zm4.6 0-.4 2.5.2 6.1.9-4.6z"/>' +
    '<path fill="#F5841F" stroke="#F5841F" stroke-width=".3" d="m21.3 24.9-.9 4.6.6.4 4-3.1.1-3.1zm-9.7-1.2.1 3.1 4 3.1.6-.4-.9-4.6z"/>' +
    '<path fill="#C0AC9D" stroke="#C0AC9D" stroke-width=".3" d="m21.4 36.5.1-.5-.3-.3h-4.4l-.3.3.1.5 1.6-.8h1.6z"/>' +
    '<path fill="#161616" stroke="#161616" stroke-width=".3" d="m25.1 34.6-4.2 2v1.6l-.1.4h4.5l.6-2.2zm-10.2 0-.7 1.8.6 2.2h4.5l-.1-.4v-1.6z"/>' +
    '<path fill="#763E1A" stroke="#763E1A" stroke-width=".3" d="M25.3 27.6h-3.2l.2 1.4-1.4 3.5 1.8-.1h2.7zm-10.6 0-1.2 4.8h2.7l1.8.1-1.4-3.5.2-1.4z"/>' +
    '</svg>';

  var uid = 0;

  /* ---------- custom ERC-20 metadata (symbol / decimals via eth_call) ---------- */

  var SYMBOL_SELECTOR = "0x95d89b41";
  var DECIMALS_SELECTOR = "0x313ce567";

  function hexToBytes(hex) {
    var h = String(hex || "").replace(/^0x/i, "");
    if (h.length % 2) h = "0" + h;
    var out = [];
    for (var i = 0; i < h.length; i += 2) out.push(parseInt(h.slice(i, i + 2), 16));
    return out;
  }

  function bytesToText(bytes) {
    var clean = bytes.filter(function (b) { return b !== 0; });
    try {
      return new TextDecoder("utf-8", { fatal: false }).decode(new Uint8Array(clean)).trim();
    } catch (e) {
      return String.fromCharCode.apply(null, clean).trim();
    }
  }

  function wordAt(bytes, offset) {
    if (offset + 32 > bytes.length) return null;
    var n = 0;
    for (var i = 0; i < 32; i++) n = n * 256 + bytes[offset + i];
    return n;
  }

  /** Decode an ABI-encoded string return value, or a bytes32 symbol. */
  function decodeSymbolResult(hex) {
    var bytes = hexToBytes(hex);
    if (!bytes.length) return "";
    if (bytes.length === 32) return bytesToText(bytes);
    if (bytes.length < 64) return "";
    var offset = wordAt(bytes, 0);
    if (offset === null || offset + 32 > bytes.length) return "";
    var len = wordAt(bytes, offset);
    if (len === null || len <= 0 || len > 64 || offset + 32 + len > bytes.length) return "";
    return bytesToText(bytes.slice(offset + 32, offset + 32 + len));
  }

  function decodeDecimalsResult(hex) {
    var bytes = hexToBytes(hex);
    if (bytes.length < 32) return null;
    var n = wordAt(bytes, 0);
    return n !== null && n >= 0 && n <= 18 ? n : null;
  }

  async function readErc20Metadata(provider, address) {
    var call = function (data) {
      return Promise.resolve(provider.request({ method: "eth_call", params: [{ to: address, data: data }, "latest"] }))
        .then(function (r) { return r; }, function () { return null; });
    };
    var results = await Promise.all([call(SYMBOL_SELECTOR), call(DECIMALS_SELECTOR)]);
    if (results[0] === null && results[1] === null) throw new Error("metadata unavailable");
    return {
      symbol: results[0] ? decodeSymbolResult(results[0]).slice(0, 20) : "",
      decimals: results[1] ? decodeDecimalsResult(results[1]) : null
    };
  }

  /* ---------- element ---------- */

  class MetamaskPayWidget extends HTMLElement {
    static get observedAttributes() {
      return ["recipient", "token", "amount", "lock-amount", "chain-id", "usdc-contract",
        "token-decimals", "snap-id", "modal", "label", "theme",
        "custom-token-address", "custom-token-symbol", "custom-token-decimals", "custom-token-fields"];
    }

    constructor() {
      super();
      this._root = this.attachShadow({ mode: "open" });
      this._id = "mmpw-" + (++uid);
      this._provider = null;
      this._account = null;
      this._chainId = null;
      this._busy = false;
      this._modalOpen = false;
      this._amountEdited = false;
      this._built = false;
      this._lastFocus = null;
      this._onKeydown = this._onKeydown.bind(this);
      this._onProviderEvent = this._onProviderEvent.bind(this);
    }

    connectedCallback() {
      startDiscovery();
      if (!this._built) this._build();
      this._syncFromAttributes();
      this._refreshProviderState();
    }

    disconnectedCallback() {
      document.removeEventListener("keydown", this._onKeydown, true);
      this._detachProviderListeners();
    }

    attributeChangedCallback(name, oldValue, newValue) {
      if (!this._built || oldValue === newValue) return;
      if (name === "amount") this._amountEdited = false;
      if (name === "modal") {
        this._built = false;
        this._root.innerHTML = "";
        this._build();
      }
      this._syncFromAttributes();
    }

    /* ----- config ----- */

    get token() {
      var t = String(this.getAttribute("token") || "USDC").trim().toUpperCase();
      if (t === "ETH") return "ETH";
      if (t === "MUSD") return "MUSD";
      if (t === "CUSTOM" || t === "CUSTOM_ERC20" || t === "CUSTOM-ERC20" || t === "CUSTOMERC20") return "CUSTOM";
      return "USDC";
    }

    get tokenSymbol() {
      if (this.token === "CUSTOM") {
        var cs = String(this.getAttribute("custom-token-symbol") || "").trim();
        return cs || "TOKEN";
      }
      return this.token === "MUSD" ? "mUSD" : this.token;
    }

    get decimals() {
      if (this.token === "ETH") return 18;
      if (this.token === "CUSTOM") {
        var craw = this.getAttribute("custom-token-decimals");
        if (craw === null || String(craw).trim() === "") return 18;
        var cn = Number(String(craw).trim());
        return Number.isInteger(cn) && cn >= 0 && cn <= 18 ? cn : 18;
      }
      var raw = this.getAttribute("token-decimals");
      if (raw === null || raw === "") return 6;
      var n = parseInt(raw, 10);
      return Number.isInteger(n) && n >= 0 && n <= 36 ? n : 6;
    }

    get targetChainId() {
      return normalizeChainId(this.getAttribute("chain-id") || DEFAULT_CHAIN_ID);
    }

    get recipient() {
      return String(this.getAttribute("recipient") || "").trim();
    }

    get tokenContract() {
      if (this.token === "CUSTOM") return String(this.getAttribute("custom-token-address") || "").trim();
      var override = this.getAttribute("usdc-contract");
      if (override !== null && String(override).trim() !== "") return String(override).trim();
      if (this.token === "MUSD") return DEFAULT_MUSD;
      return DEFAULT_USDC;
    }

    get snapId() {
      return String(this.getAttribute("snap-id") || "").trim();
    }

    get labelText() {
      return this.getAttribute("label") || "Pay with MetaMask";
    }

    get isModal() {
      return String(this.getAttribute("modal") || "false").toLowerCase() === "true";
    }

    get amountLocked() {
      return String(this.getAttribute("lock-amount") || "false").toLowerCase() === "true";
    }

    /* ----- rendering ----- */

    _build() {
      var id = this._id;
      var panel =
        '<div class="panel" part="panel">' +
          '<div class="head">' + LOGO + '<h2 id="' + id + '-title"></h2></div>' +
          '<label for="' + id + '-amount">Amount</label>' +
          '<div class="amount-row">' +
            '<input id="' + id + '-amount" class="amount" type="text" inputmode="decimal" autocomplete="off" spellcheck="false">' +
            '<span class="token" aria-label="Token"></span>' +
          '</div>' +
          '<div class="custom-token" hidden>' +
            '<label for="' + id + '-custom-address">Contract address</label>' +
            '<input id="' + id + '-custom-address" class="custom-address" type="text" spellcheck="false" autocomplete="off" placeholder="0x\u2026">' +
            '<div class="custom-row">' +
              '<div><label for="' + id + '-custom-symbol">Token symbol (optional)</label>' +
              '<input id="' + id + '-custom-symbol" class="custom-symbol" type="text" spellcheck="false" autocomplete="off" placeholder="TOKEN" maxlength="20"></div>' +
              '<div><label for="' + id + '-custom-decimals">Decimals</label>' +
              '<input id="' + id + '-custom-decimals" class="custom-decimals" type="number" min="0" max="18" step="1" inputmode="numeric" value="18"></div>' +
            '</div>' +
            '<button type="button" class="secondary custom-load">Load token metadata</button>' +
            '<p class="custom-status" role="status" aria-live="polite"></p>' +
          '</div>' +
          '<div class="meta">' +
            '<div><span>To</span><code class="recipient"></code></div>' +
            '<div><span>Network</span><span class="network"></span></div>' +
            '<div class="account-row" hidden><span>Account</span><code class="account"></code></div>' +
            '<div class="snap-row" hidden><span>Snap</span><code class="snap"></code></div>' +
          '</div>' +
          '<div class="missing" hidden>MetaMask is not installed. <a href="' + DOWNLOAD_URL + '" target="_blank" rel="noopener noreferrer">Install MetaMask</a> to pay.</div>' +
          '<div class="actions">' +
            '<button type="button" class="secondary connect">Connect MetaMask</button>' +
            '<button type="button" class="secondary snap-btn" hidden>Connect Snap</button>' +
            '<button type="button" class="primary pay"></button>' +
          '</div>' +
          '<div class="status" role="status" aria-live="polite"></div>' +
        '</div>';

      var html = "<style>" + STYLE + "</style>";
      if (this.isModal) {
        html += '<button type="button" class="trigger" aria-haspopup="dialog"></button>' +
          '<div class="overlay" hidden>' +
            '<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="' + id + '-title">' +
              '<button type="button" class="close" aria-label="Close">&times;</button>' +
              panel +
            '</div>' +
          '</div>';
      } else {
        html += panel;
      }
      this._root.innerHTML = html;
      this._built = true;

      var $ = function (sel) { return this._root.querySelector(sel); }.bind(this);
      this._els = {
        panel: $(".panel"),
        title: $("h2"),
        amount: $(".amount"),
        token: $(".token"),
        recipient: $(".recipient"),
        network: $(".network"),
        accountRow: $(".account-row"),
        account: $(".account"),
        snapRow: $(".snap-row"),
        snap: $(".snap"),
        missing: $(".missing"),
        customBox: $(".custom-token"),
        customAddress: $(".custom-address"),
        customSymbol: $(".custom-symbol"),
        customDecimals: $(".custom-decimals"),
        customLoad: $(".custom-load"),
        customStatus: $(".custom-status"),
        connect: $(".connect"),
        snapBtn: $(".snap-btn"),
        pay: $(".pay"),
        status: $(".status"),
        trigger: $(".trigger"),
        overlay: $(".overlay"),
        close: $(".close"),
        dialog: $(".dialog")
      };

      var self = this;
      this._els.amount.addEventListener("input", function () { self._amountEdited = true; });
      this._els.connect.addEventListener("click", function () { self.connect(); });
      this._els.snapBtn.addEventListener("click", function () { self.connectSnap(); });
      this._els.pay.addEventListener("click", function () { self.pay(); });
      this._els.customAddress.addEventListener("input", function () {
        self._setCustomStatus("", "");
        self.setAttribute("custom-token-address", self._els.customAddress.value.trim());
      });
      this._els.customSymbol.addEventListener("input", function () {
        self.setAttribute("custom-token-symbol", self._els.customSymbol.value.trim());
      });
      this._els.customDecimals.addEventListener("input", function () {
        self.setAttribute("custom-token-decimals", self._els.customDecimals.value.trim());
      });
      this._els.customLoad.addEventListener("click", function () { self.loadCustomTokenMetadata(); });
      if (this._els.trigger) {
        this._els.trigger.addEventListener("click", function () { self.openModal(); });
        this._els.close.addEventListener("click", function () { self.closeModal(); });
        this._els.overlay.addEventListener("mousedown", function (e) {
          if (e.target === self._els.overlay) self.closeModal();
        });
      }
    }

    _syncFromAttributes() {
      var e = this._els;
      e.title.textContent = this.labelText;
      if (e.trigger) e.trigger.textContent = this.labelText;
      e.pay.textContent = this.labelText;
      e.token.textContent = this.tokenSymbol;
      if (!this._amountEdited) e.amount.value = this.getAttribute("amount") || "";
      e.amount.readOnly = this.amountLocked;
      if (this.amountLocked) e.amount.setAttribute("aria-readonly", "true");
      else e.amount.removeAttribute("aria-readonly");
      var r = this.recipient;
      e.recipient.textContent = r ? truncateAddress(r) : "Not set";
      e.recipient.title = r;
      e.network.textContent = this._chainId ? chainName(this._chainId) : chainName(this.targetChainId);
      var snapId = this.snapId;
      e.snapRow.hidden = !snapId;
      e.snapBtn.hidden = !snapId;
      e.snap.textContent = snapId;
      e.snap.title = snapId;
      this._syncCustomFields();
      this._renderAccount();
    }

    _syncCustomFields() {
      var e = this._els;
      if (!e || !e.customBox) return;
      var show = this.token === "CUSTOM" && String(this.getAttribute("custom-token-fields") || "").toLowerCase() !== "false";
      e.customBox.hidden = !show;
      var addr = String(this.getAttribute("custom-token-address") || "").trim();
      if (e.customAddress.value.trim() !== addr && this._root.activeElement !== e.customAddress) e.customAddress.value = addr;
      var sym = String(this.getAttribute("custom-token-symbol") || "").trim();
      if (e.customSymbol.value.trim() !== sym && this._root.activeElement !== e.customSymbol) e.customSymbol.value = sym;
      var dec = this.getAttribute("custom-token-decimals");
      dec = dec === null || String(dec).trim() === "" ? "18" : String(dec).trim();
      if (e.customDecimals.value !== dec && this._root.activeElement !== e.customDecimals) e.customDecimals.value = dec;
    }

    _setCustomStatus(text, state) {
      var el = this._els && this._els.customStatus;
      if (!el) return;
      el.textContent = text;
      el.className = "custom-status" + (state ? " " + state : "");
    }

    /** Read symbol() and decimals() of the custom ERC-20 through the connected wallet provider. */
    async loadCustomTokenMetadata() {
      var address = String(this.getAttribute("custom-token-address") || "").trim();
      if (!isAddress(address)) {
        this._setCustomStatus("Enter a contract address: 0x followed by 40 hex characters.", "error");
        return null;
      }
      var provider = this._refreshProviderState();
      if (!provider) {
        this._setCustomStatus("No wallet provider is connected. Enter the symbol and decimals manually.", "error");
        return null;
      }
      this._setCustomStatus("Loading token metadata\u2026", "");
      try {
        var meta = await readErc20Metadata(provider, address);
        if (meta.symbol) this.setAttribute("custom-token-symbol", meta.symbol);
        if (meta.decimals !== null) this.setAttribute("custom-token-decimals", String(meta.decimals));
        this._syncCustomFields();
        this._syncFromAttributes();
        if (!meta.symbol && meta.decimals === null) {
          this._setCustomStatus("The contract did not return token metadata. Enter the symbol and decimals manually.", "error");
        } else {
          this._setCustomStatus("Loaded " + (meta.symbol || this.tokenSymbol) + (meta.decimals !== null ? " \u00b7 " + meta.decimals + " decimals" : "") + ".", "ok");
        }
        return meta;
      } catch (err) {
        this._setCustomStatus("Could not read token metadata from the wallet. Enter the symbol and decimals manually.", "error");
        return null;
      }
    }

    _renderAccount() {
      var e = this._els;
      if (this._account) {
        e.accountRow.hidden = false;
        e.account.textContent = truncateAddress(this._account);
        e.account.title = this._account;
        e.connect.textContent = "Connected";
        e.connect.disabled = true;
      } else {
        e.accountRow.hidden = true;
        e.connect.textContent = "Connect MetaMask";
        e.connect.disabled = this._busy;
      }
      if (this._chainId) e.network.textContent = chainName(this._chainId);
    }

    _setStatus(message, kind) {
      var s = this._els.status;
      s.textContent = "";
      s.className = "status" + (kind ? " " + kind : "");
      if (message) s.appendChild(document.createTextNode(message));
    }

    _setBusy(busy) {
      this._busy = busy;
      this._els.pay.disabled = busy;
      this._els.snapBtn.disabled = busy;
      if (!this._account) this._els.connect.disabled = busy;
    }

    _emit(name, detail) {
      this.dispatchEvent(new CustomEvent(name, { detail: detail, bubbles: true, composed: true }));
    }

    _fail(err, fallbackMessage) {
      var code = errorCode(err);
      var message;
      if (isUserRejection(err)) {
        code = 4001;
        message = "Request rejected in MetaMask.";
      } else {
        message = (err && err.message) || fallbackMessage || "Something went wrong.";
      }
      this._setStatus(message, "error");
      this._emit("mm-error", { code: code, message: message });
      return null;
    }

    /* ----- provider ----- */

    _refreshProviderState() {
      var provider = findProvider();
      this._els.missing.hidden = !!provider;
      return provider;
    }

    _getProvider() {
      var provider = this._refreshProviderState();
      if (!provider) {
        var err = widgetError("no_provider", "MetaMask is not installed. Install it from " + DOWNLOAD_URL);
        this._els.missing.hidden = false;
        throw err;
      }
      if (provider !== this._provider) {
        this._detachProviderListeners();
        this._provider = provider;
        if (typeof provider.on === "function") {
          provider.on("accountsChanged", this._onProviderEvent);
          provider.on("chainChanged", this._onProviderEvent);
        }
      }
      return provider;
    }

    _detachProviderListeners() {
      var p = this._provider;
      if (p && typeof p.removeListener === "function") {
        p.removeListener("accountsChanged", this._onProviderEvent);
        p.removeListener("chainChanged", this._onProviderEvent);
      }
    }

    _onProviderEvent() {
      var self = this;
      var p = this._provider;
      if (!p) return;
      Promise.all([
        request(p, "eth_accounts").catch(function () { return []; }),
        request(p, "eth_chainId").catch(function () { return null; })
      ]).then(function (res) {
        self._account = res[0] && res[0][0] ? res[0][0] : null;
        if (res[1]) self._chainId = normalizeChainId(res[1]);
        self._renderAccount();
      });
    }

    async connect() {
      try {
        var provider = this._getProvider();
        this._setBusy(true);
        this._setStatus("Waiting for MetaMask\u2026");
        var accounts = await request(provider, "eth_requestAccounts");
        if (!accounts || !accounts.length) throw widgetError("no_account", "No MetaMask account was shared.");
        this._account = accounts[0];
        this._chainId = normalizeChainId(await request(provider, "eth_chainId"));
        this._renderAccount();
        this._setStatus("Connected to " + truncateAddress(this._account) + " on " + chainName(this._chainId) + ".", "ok");
        this._emit("mm-connected", { account: this._account, chainId: this._chainId });
        return this._account;
      } catch (err) {
        return this._fail(err, "Could not connect to MetaMask.");
      } finally {
        this._setBusy(false);
      }
    }

    async _ensureChain(provider) {
      var current = normalizeChainId(await request(provider, "eth_chainId"));
      this._chainId = current;
      var target = this.targetChainId;
      if (current === target) { this._renderAccount(); return; }
      this._setStatus("Switching network to " + chainName(target) + "\u2026");
      try {
        await request(provider, "wallet_switchEthereumChain", [{ chainId: target }]);
      } catch (err) {
        if (isUserRejection(err)) throw err;
        var code = errorCode(err);
        if (code === 4902 || code === "4902") {
          throw widgetError(4902, "The network " + chainName(target) + " is not added to MetaMask.");
        }
        throw err;
      }
      this._chainId = normalizeChainId(await request(provider, "eth_chainId"));
      this._renderAccount();
      if (this._chainId !== target) {
        throw widgetError("wrong_chain", "MetaMask is still on " + chainName(this._chainId) + ". Switch to " + chainName(target) + " to pay.");
      }
    }

    /* ----- snaps ----- */

    _snapUnavailable(err) {
      var e = widgetError("snaps_unavailable",
        "MetaMask Snaps is not available in this wallet. Snaps support requires a Snaps-enabled MetaMask (or MetaMask Flask).");
      e.cause = err;
      return e;
    }

    async _requestSnap(provider) {
      var snapId = this.snapId;
      var result;
      try {
        result = await request(provider, "wallet_requestSnaps", (function () { var o = {}; o[snapId] = {}; return o; })());
      } catch (err) {
        if (isUserRejection(err)) throw err;
        if (isMethodMissing(err)) throw this._snapUnavailable(err);
        throw err;
      }
      var entry = result && result[snapId];
      if (entry && entry.error) {
        throw widgetError("snap_install_failed", "Could not connect Snap " + snapId + ": " + (entry.error.message || "unknown error"));
      }
      return result;
    }

    async connectSnap() {
      if (!this.snapId) return null;
      try {
        var provider = this._getProvider();
        this._setBusy(true);
        if (!this._account) {
          var accounts = await request(provider, "eth_requestAccounts");
          if (accounts && accounts.length) {
            this._account = accounts[0];
            this._chainId = normalizeChainId(await request(provider, "eth_chainId"));
            this._renderAccount();
            this._emit("mm-connected", { account: this._account, chainId: this._chainId });
          }
        }
        this._setStatus("Connecting Snap\u2026");
        await this._requestSnap(provider);
        this._setStatus("Snap connected.", "ok");
        return true;
      } catch (err) {
        return this._fail(err, "Could not connect the Snap.");
      } finally {
        this._setBusy(false);
      }
    }

    async _confirmWithSnap(provider, details) {
      await this._requestSnap(provider);
      var snapId = this.snapId;
      this._setStatus("Confirm the payment in the Snap\u2026");
      var result;
      try {
        result = await request(provider, "wallet_invokeSnap", {
          snapId: snapId,
          request: { method: "confirm_payment", params: details }
        });
      } catch (err) {
        if (isUserRejection(err)) throw err;
        if (isMethodMissing(err)) throw this._snapUnavailable(err);
        throw err;
      }
      this._emit("mm-snap-invoked", { snapId: snapId, result: result });
      var approved = result === true || (result && typeof result === "object" && result.approved === true);
      if (!approved) throw widgetError("snap_declined", "Payment was declined in the Snap confirmation.");
      return result;
    }

    /* ----- payment ----- */

    /** Build the eth_sendTransaction params for the current configuration. */
    buildTransaction(from) {
      var recipient = this.recipient;
      if (!recipient) throw widgetError("missing_recipient", "No recipient address is configured.");
      if (!isAddress(recipient)) throw widgetError("invalid_recipient", "Recipient must be a 0x address with 40 hex characters.");
      var amount = this._els.amount.value;
      var units = toBaseUnits(amount, this.decimals);
      var tx = { from: from };
      if (this.token === "ETH") {
        tx.to = recipient;
        tx.value = toHexQuantity(units);
      } else {
        var contract = this.tokenContract;
        if (!isAddress(contract)) {
          throw this.token === "CUSTOM"
            ? widgetError("invalid_custom_token", "Custom ERC-20 contract address must be 0x followed by 40 hex characters.")
            : widgetError("invalid_token_contract", "Token contract must be a 0x address with 40 hex characters.");
        }
        tx.to = contract;
        tx.value = "0x0";
        tx.data = encodeErc20Transfer(recipient, units);
      }
      return { tx: tx, amount: String(amount).trim(), units: units };
    }

    async pay() {
      if (this._busy) return null;
      try {
        var provider = this._getProvider();
        this._setBusy(true);

        // Validate inputs before asking the wallet for anything.
        var recipient = this.recipient;
        if (!recipient) throw widgetError("missing_recipient", "No recipient address is configured.");
        if (!isAddress(recipient)) throw widgetError("invalid_recipient", "Recipient must be a 0x address with 40 hex characters.");
        if (this.token === "CUSTOM") {
          if (!isAddress(this.tokenContract)) throw widgetError("invalid_custom_token", "Custom ERC-20 contract address must be 0x followed by 40 hex characters.");
          var craw = this.getAttribute("custom-token-decimals");
          if (craw !== null && String(craw).trim() !== "" && !/^(?:[0-9]|1[0-8])$/.test(String(craw).trim())) {
            throw widgetError("invalid_custom_decimals", "Custom ERC-20 decimals must be a whole number from 0 to 18.");
          }
        }
        toBaseUnits(this._els.amount.value, this.decimals);

        if (!this._account) {
          this._setStatus("Waiting for MetaMask\u2026");
          var accounts = await request(provider, "eth_requestAccounts");
          if (!accounts || !accounts.length) throw widgetError("no_account", "No MetaMask account was shared.");
          this._account = accounts[0];
          this._chainId = normalizeChainId(await request(provider, "eth_chainId"));
          this._renderAccount();
          this._emit("mm-connected", { account: this._account, chainId: this._chainId });
        }

        await this._ensureChain(provider);

        var built = this.buildTransaction(this._account);

        if (this.snapId) {
          await this._confirmWithSnap(provider, {
            recipient: recipient,
            token: this.token,
            amount: built.amount,
            chainId: this.targetChainId
          });
        }

        this._setStatus("Confirm the transaction in MetaMask\u2026");
        var txHash = await request(provider, "eth_sendTransaction", [built.tx]);
        this._showSubmitted(txHash);
        this._emit("mm-tx-submitted", {
          txHash: txHash,
          token: this.token,
          amount: built.amount,
          recipient: recipient,
          chainId: this.targetChainId
        });
        return txHash;
      } catch (err) {
        return this._fail(err, "Payment failed.");
      } finally {
        this._setBusy(false);
      }
    }

    _showSubmitted(txHash) {
      var s = this._els.status;
      s.textContent = "";
      s.className = "status ok";
      s.appendChild(document.createTextNode("Transaction submitted: " + txHash + " "));
      var chain = CHAINS[this.targetChainId];
      if (chain && chain.explorer) {
        var a = document.createElement("a");
        a.href = chain.explorer + "/tx/" + encodeURIComponent(txHash);
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = this.targetChainId === "0x1" ? "View on Etherscan" : "View on explorer";
        s.appendChild(a);
      }
    }

    /* ----- modal ----- */

    openModal() {
      if (!this.isModal || !this._els.overlay) return;
      this._lastFocus = this._root.activeElement || document.activeElement;
      this._els.overlay.hidden = false;
      this._modalOpen = true;
      document.addEventListener("keydown", this._onKeydown, true);
      this._refreshProviderState();
      var target = this._account ? this._els.pay : this._els.connect;
      try { target.focus(); } catch (e) { /* ignore */ }
      this.dispatchEvent(new CustomEvent("mm-modal-open", { bubbles: true, composed: true }));
    }

    closeModal() {
      if (!this.isModal || !this._els.overlay) return;
      this._els.overlay.hidden = true;
      this._modalOpen = false;
      document.removeEventListener("keydown", this._onKeydown, true);
      var back = this._lastFocus || this._els.trigger;
      try { if (back) back.focus(); } catch (e) { /* ignore */ }
      this.dispatchEvent(new CustomEvent("mm-modal-close", { bubbles: true, composed: true }));
    }

    _onKeydown(e) {
      if (!this._modalOpen) return;
      if (e.key === "Escape") {
        e.preventDefault();
        this.closeModal();
        return;
      }
      if (e.key === "Tab" && this._els.dialog) {
        var focusable = Array.prototype.filter.call(
          this._els.dialog.querySelectorAll("button, input, a[href]"),
          function (el) { return !el.disabled && !el.hidden && el.offsetParent !== null && !el.readOnly; }
        );
        if (!focusable.length) return;
        var active = this._root.activeElement;
        var first = focusable[0];
        var last = focusable[focusable.length - 1];
        if (e.shiftKey && (active === first || !active)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
      }
    }
  }

  // Exposed for testing and advanced integrations. Not required for normal embedding.
  MetamaskPayWidget.utils = {
    toBaseUnits: toBaseUnits,
    toHexQuantity: toHexQuantity,
    encodeErc20Transfer: encodeErc20Transfer,
    isAddress: isAddress,
    normalizeChainId: normalizeChainId
  };

  customElements.define("metamask-pay-widget", MetamaskPayWidget);
})();
