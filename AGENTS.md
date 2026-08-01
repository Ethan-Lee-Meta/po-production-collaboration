# Workspace Agent Instructions

## Capability fallback

- When an in-scope task needs a missing skill or capability, first inspect installed tools and trusted official skill catalogs.
- If a suitable official skill exists, install it, validate it, and continue the original task.
- If no suitable skill exists, create the smallest reusable local skill with `skill-creator`, validate it, and continue.
- Announce capability installation or creation while working and record material limitations in the final handoff.
- Inspect third-party code before running it. Do not automatically run untrusted external code.
- Do not bypass security, approval, credential, payment, licensing, or external-side-effect boundaries. Ask the user when one of those boundaries is required.
- Do not create a new skill when the missing capability can be handled safely with an existing tool or a small task-local implementation.
