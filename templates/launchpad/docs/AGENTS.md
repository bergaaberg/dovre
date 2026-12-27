# {{name}}

{{about}}

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before changing how the parts fit together, and update it when they change.

## Rules

- Never commit secrets, tokens or real personal data.
- Run this repo's own checks before committing, and never claim one that wasn't run.
- Deploying, and changing production data, needs the owner's explicit go-ahead.
- Dovre shows this app on its Launchpad from `health()` and `ops()`. Keep both cheap, and free of secrets and personal data.
