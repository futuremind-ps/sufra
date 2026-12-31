# Security Policy

## Reporting
Please report vulnerabilities privately to the FutureMind Technologies team
(futuremind.ps@gmail.com) rather than opening a public issue. We aim to
acknowledge within 72 hours.

## Deployment notes
- Always set a strong `JWT_SECRET` in production.
- Disable demo data with `SEED_DEMO=0`; the demo credentials
  (`demo@sufra.app` / `demo1234`) are public and demo-only.
- Serve behind HTTPS; tokens are bearer credentials.
- Back up the SQLite database file (`DATABASE_PATH`) regularly.
