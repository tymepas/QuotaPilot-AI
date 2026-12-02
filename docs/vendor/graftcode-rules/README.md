# GraftCode assistant rules (vendor copy, unmodified)

Source: <https://github.com/grft-dev/graftcode>, folder `rules/Claude/`
Commit: `63d0d7bbd411fe720ae2f346e410851058c2b577` (rules last changed 2 September 2026)
Retrieved: 3 December 2026

| File here | Upstream path |
|---|---|
| `graftcode-router.md` | `rules/Claude/CLAUDE.md` |
| `graftcode-typescript-node-nextjs.md` | `rules/Claude/.claude/rules/graftcode-typescript-node-nextjs.md` |

The upstream README asks for these to be copied to `CLAUDE.md` and `.claude/rules/`. They are stored
here instead, for two reasons:

1. This project has its own `CLAUDE.md`, which must not be overwritten.
2. Files in `.claude/rules/` load into every session (about 62 KB), and parts of these rules were
   verified against Gateway 1.3.0 and differ from what this project observed on 1.5.1.

Only the rule for this project's stack was copied. Do not edit these files; refresh them from upstream.

## Where this project differs, and why

| Vendor rule | This project | Reason |
|---|---|---|
| Vision routes are served on the WebSocket port (1.3.0) | `/status`, `/mcp`, `/GV`, `/npm`, `/libraries` answer on HTTP port 81; `/npm` and `/libraries` also answer on port 80 | Observed on Gateway 1.5.1 |
| Pass the key with `--projectKey` | Key supplied through the `GC_PROJECT_KEY` environment variable of the Gateway process | Product owner's rule: no secrets on command lines. Verified working on 1.5.1 |
| Return plain DTOs and arrays | Methods return JSON text envelopes | The Gateway typed this JavaScript module's values as `string / integer / number`; JSON text gives the Graft client and MCP tools the same result. Moving the producer to typed DTOs is an open design option |
| Ask Docker or local before hosting | Local native `gg.exe` | Decided by the product owner's brief |
| Use `--graftOnly` while building | Not used yet | The flag exists in 1.5.1 but was not exercised; the hosted Gateway is needed for the dashboard and tests anyway |
| Read caller identity from headers with `--useContext=1` | Not used | `gg.exe --help` on 1.5.1 marks `--useContext` deprecated; the current mechanism must be confirmed before it is relied on |
| No route handlers as the contract | One route handler, `/api/health` | It is a connectivity probe that itself calls the backend through the Graft; it is not a business contract |
