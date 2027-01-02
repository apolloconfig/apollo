# Apollo Portal Modern UI (`/v2`)

Modern React + TypeScript + Ant Design 6 frontend for Apollo Configuration Center Portal, served alongside the legacy AngularJS UI under `/v2/` with zero changes to legacy static assets.

## Tech Stack

- **Framework**: React 19, TypeScript 5.8, Vite 8
- **UI & Design System**: Ant Design 6 (`theme.useToken()`, Light / Dark / Glass modes, customizable accent color), Tailwind CSS v4
- **Data & Routing**: TanStack Query v5, React Router v7 (`HashRouter` under `/v2/`)
- **Editors & i18n**: Monaco Editor (source editing & side-by-side publish/rollback/diff), `i18next` (`en` / `zh-CN`)
- **Lint & Format**: Biome

## Coexistence Architecture

- Served at `/v2/` (with modern sign-in at `/v2/signin` and logout at `/v2/logout`).
- Legacy UI remains untouched at `/` and `/signin`; users can switch back anytime via the bottom-left **Back to Legacy** (`回到旧版`) link.
- All API calls use `/openapi/v1/*` authenticated via the existing Portal `SESSION` cookie (`PortalUserSessionFilter`).

## Prerequisites

- Node.js >= 20.19.0 or >= 22.12.0
- `pnpm` 9+

## Local Development

Start Apollo Portal locally (default `http://127.0.0.1:8070`), then run:

```bash
cd apollo-portal/frontend
pnpm install
pnpm dev
```

The Vite dev server runs on `http://127.0.0.1:5173` and proxies `/openapi`, `/signin`, `/v2/csrf`, `/v2/logout`, and `/prefix-path` to `APOLLO_PORTAL_URL` (default `http://127.0.0.1:8070`).

## Production Build & Maven Packaging

Build the static bundle into `apollo-portal/frontend/dist/`:

```bash
cd apollo-portal/frontend
pnpm build
```

When `apollo-portal/frontend/dist/index.html` exists, Maven automatically activates the `embed-modern-ui` profile in `apollo-portal/pom.xml` and packages the built assets into `META-INF/resources/v2/` (served by Spring Boot at `/v2/`):

```bash
./mvnw -pl apollo-portal,apollo-assembly -DskipTests package
```

## Code Quality

```bash
cd apollo-portal/frontend
pnpm typecheck   # tsc --noEmit
pnpm lint        # biome check .
pnpm lint:fix    # biome check --write .
```

## End-to-End Tests (`agent-browser`)

Modular end-to-end suites live under `e2e/` and run via [`agent-browser`](https://github.com/vercel-labs/agent-browser):

```bash
cd apollo-portal/frontend
PORTAL_BASE_URL=http://127.0.0.1:8070/v2/ \
CONFIG_SERVICE_URL=http://127.0.0.1:8080 \
pnpm test:e2e
```

Supported environment variables:

| Variable                              | Default                     | Description                                               |
| ------------------------------------- | --------------------------- | --------------------------------------------------------- |
| `PORTAL_BASE_URL`                     | `http://127.0.0.1:8070/v2/` | Target Portal `/v2/` base URL                             |
| `CONFIG_SERVICE_URL`                  | `http://127.0.0.1:8080`     | ConfigService URL for live release & gray routing checks  |
| `E2E_SUITES`                          | `all`                       | Comma-separated subset (`01`, `02`, `03`, `04`)           |
| `E2E_PARALLEL`                        | `0`                         | Set to `1` to run independent suites in parallel sessions |
| `E2E_SHOT_DIR`                        | _(disabled)_                | Directory to capture 1440x900 screenshots                 |
| `PORTAL_USERNAME` / `PORTAL_PASSWORD` | `apollo` / `admin`          | Portal test credentials                                   |

## Known Differences & Deferred Legacy Workflows

The Modern UI (`/v2/`) coexists with the untouched legacy AngularJS Portal (`/`). Most daily configuration, governance, and operations workflows are supported natively in `/v2/`, while the following niche legacy workflows are intentionally deferred for incremental follow-up PRs and remain available anytime via the bottom-left **Back to Legacy** (`回到旧版`) link:

| Area                      | Deferred Legacy Capability                                                                               | Workaround                                      |
| ------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| **Home Page**             | Recently visited apps (`localStorage`) & drag/pin-to-top favorite reordering                             | Use Favorites tab or switch to legacy `/`       |
| **Create Application**    | Selecting multiple initial admins & enforcing restricted org/owner defaults                              | Add extra admins in **Settings & Roles** or `/` |
| **Multi-Env Creation**    | Creating a cluster or config item across multiple environments in a single submit                        | Create per environment or use **Config Sync**   |
| **Public Namespace Link** | Multi-selecting multiple public namespaces in one association dialog                                     | Associate one public namespace at a time        |
| **Config Diff**           | 3+ target side-by-side matrix & flattened key-table diff for YAML/JSON/XML                               | Use 2-target diff or Monaco side-by-side diff   |
| **Config Sync**           | Filtering source items by last-modified timestamp                                                        | Select items directly in Step 1 / preview table |
| **Grayscale Release**     | IP picker across >200 active instances, branch-lock emergency prompt during Full Merge, historical rules | Enter IPs manually or manage in legacy `/`      |
