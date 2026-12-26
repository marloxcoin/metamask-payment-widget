# Security Policy

## Supported Versions

Only the latest commit on the `main` branch is actively supported.

## Reporting a Vulnerability

If you discover a security vulnerability in this repository, please report it privately using GitHub Security Advisories rather than opening a public issue:

- [Report a vulnerability privately](https://github.com/marloxcoin/metamask-payment-widget/security/advisories/new)

Please include clear reproduction steps and the affected file or component.

## Security Design Notes

- This repository contains client-side HTML/JavaScript and a MetaMask Snap starter only.
- Never commit private keys, seed phrases, Infura/RPC API keys, or other secrets to this repository.
- All Ethereum transactions must be reviewed and signed directly by the user inside their own MetaMask wallet.
