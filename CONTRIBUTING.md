# Contributing to Sufra

Thanks for helping build Arabic-first restaurant software.

## Setup
```bash
npm install
npm run dev
```

## Ground rules
- Keep the domain engine (`server/src/domain.ts`) pure and dependency-free;
  every new rule needs unit tests in `server/tests/domain.test.ts`.
- Money is integer minor units everywhere. Never floats for money.
- Every query must be scoped by `restaurant_id` (data isolation).
- Arabic-first UI: RTL, Arabic labels, normalization-aware search.
- Minimal dependencies: react, react-dom, express, qrcode (+ dev tooling).
- Run `npm run typecheck`, `npm test`, and `npm run build` before submitting.

## Pull requests
Small, focused PRs with tests. Describe the restaurant workflow you changed.
