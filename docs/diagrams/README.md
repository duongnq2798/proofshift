# Diagrams

Six diagrams. Each one explains one part of ProofShift, and each was checked against the code in `src/` when it was drawn (2026-12-21).

| Diagram | What it shows | Files |
| --- | --- | --- |
| System architecture | The whole system on one page: SonarQube Cloud, the crew's four roles, Tirion, GitHub, the ledger and the morning report. | [PNG](system-architecture.png) · [SVG](system-architecture.svg) · [source](system-architecture.html) |
| Issue flow | One issue's decisions: triage, Tirion's fix, the behavior gate, the PR, the Sonar PR gate, a retry, or a refusal with a reason. | [PNG](issue-flow.png) · [SVG](issue-flow.svg) · [source](issue-flow.html) |
| One fix, start to merge | The same journey in time order, as calls between the crew, its checkpoint and ledger, Tirion, GitHub and SonarQube Cloud. | [PNG](sequence-one-fix.png) · [SVG](sequence-one-fix.svg) · [source](sequence-one-fix.html) |
| Issue lifecycle | The per-issue state machine (`src/state.ts`): one retry after a failed gate, refusal after the second failure, the operator's `requeue`, and what a crash does. | [PNG](issue-lifecycle.png) · [SVG](issue-lifecycle.svg) · [source](issue-lifecycle.html) |
| Data flow | Where the morning report's numbers come from: the checkpoints, the append-only ledger, and a live re-check of SonarQube and GitHub. | [PNG](data-flow.png) · [SVG](data-flow.svg) · [source](data-flow.html) |
| Component architecture | The modules in `src/`, grouped in six layers, and the Omega piece each layer uses. | [PNG](component-architecture.png) · [SVG](component-architecture.svg) · [source](component-architecture.html) |

## How they are made

- **Source.** Each `.html` file is the source: one page with an inline SVG. The operator's assistant (Claude Code) drew them with its diagram-design skill. Every file passed the skill's `self_check.py` (accessibility and text fit) and `verify_geometry.py` (connectors, labels and overlaps), and each rendered image was opened and looked at.
- **Exports.**
  - The `.svg` files come from `export_svg.py`.
  - The `.png` files come from `export_png.py` at scale 2. They have an opaque paper background, so they also read on GitHub's dark theme.
- **Which file the README uses.** The README embeds the PNGs. GitHub shows an SVG as an image and does not load the web fonts it names. The text would then fall back to other fonts and could overflow its boxes. Use the SVG when you need a vector file.
- **Updating a diagram.**
  1. Edit the `.html` file.
  2. Run both checks.
  3. Export both formats again.
  4. Commit the three files together.
