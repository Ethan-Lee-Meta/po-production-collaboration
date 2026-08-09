# Local development and production-hardening design

Date: 2026-08-08 (UTC+8)

## Objective

Make `codex/production-hardening` pass its full pull-request quality gate, close
the identified style-image deletion race, tighten the production Nginx host
boundary, clarify reference-data ownership, and provide a real one-command
local environment on macOS and Windows.

The work does not include pushing the branch, creating a pull request, changing
production infrastructure, or deleting local database volumes.

## Local environment architecture

The repository will use a cross-platform Node.js orchestrator rather than a
platform-specific shell script. Docker Compose will run PostgreSQL only. The
API and Worker will run as native Node.js watch processes, while the Web client
will be built and served by a small repository-owned Node.js static server.

`pnpm local:up` will:

1. validate Node.js 22, the repository pnpm version, and a reachable Docker
   daemon;
2. install the frozen workspace dependencies when they are absent;
3. start `infra/docker/compose.dev.yml` and wait for PostgreSQL;
4. run migrations and the explicit reference-data synchronization command;
5. generate or reuse a strong local administrator password under
   `.data/local/admin-password`, unless `ADMIN_PASSWORD` is supplied;
6. provision the local administrator idempotently;
7. build and serve the Web client and start the API and Worker with unified,
   prefixed output; and
8. forward termination signals to child processes while leaving PostgreSQL and
   its named volume intact.

`pnpm local:down` will stop local application containers without `--volumes`.
Destructive volume deletion will not be part of the default workflow.

Local defaults will stay bound to loopback. Generated credentials and runtime
state remain under the existing Git-ignored `.data/` directory.

## Style-image mutation serialization

Style-image upload and test-PO deletion currently cross a filesystem/database
boundary. A check for shared content followed by file staging and a later
database transaction leaves a window in which a second PO can reference the
same content-addressed file.

All style-image uploads and test-PO deletions will therefore share one
PostgreSQL session-level advisory lock. A reserved PostgreSQL session will hold
the lock across the complete critical section, including file storage or
staging and the database transaction. The lock is process-independent, so it
also remains correct if additional API containers are introduced. PostgreSQL
automatically releases it if the process or connection dies.

The deletion path will preserve the existing recoverable staging model. If the
database transaction fails, staged files are restored. If database deletion
has committed but final physical cleanup fails, the API reports a safe internal
error and leaves recoverable orphaned storage rather than a database reference
to a missing file.

## Nginx host and TLS boundary

The checked-in Nginx file will become a deployment template containing a
strict hostname placeholder. `deploy.sh` will derive the hostname from the
already validated `PUBLIC_ORIGIN`, render a temporary configuration, and only
then install and test it.

The rendered configuration will:

- reject unknown HTTP Host headers;
- redirect the configured HTTP hostname to its fixed HTTPS hostname;
- reject unknown TLS server names during the handshake;
- serve the application only for the configured hostname; and
- enable HSTS without `includeSubDomains` until all subdomains are explicitly
  confirmed to be HTTPS-only.

Rollback will continue to restore the previous release's rendered Nginx
configuration.

## Reference-data ownership

Normal API startup remains migration-only. Explicit synchronization stays
operator-controlled, but the documentation will no longer describe it as a
first-deployment-only action.

Reference data has two ownership classes:

- administrator-owned values, such as customer names, aliases, templates, and
  translations, are insert-if-missing and are never overwritten by sync;
- system-owned definitions, such as required roles, permissions, and workflow
  structure, may be versioned and updated by an explicitly announced release
  synchronization.

Production synchronization continues to require
`CONFIRM_REFERENCE_DATA_SYNC=true`, a current backup, and release-specific
operator intent.

## CI and formatting

The five existing Biome formatting failures will be fixed before other quality
gates are considered successful. Drizzle snapshots will remain checked by both
Biome and the new generate-and-compare CI step. The branch must pass
`pnpm check`, `git diff --check`, shell syntax validation, and Drizzle metadata
comparison before it is considered ready for a Draft PR.

## Error handling

Local orchestration failures will identify the failed prerequisite and exit
without deleting data. Child-process failure will stop the remaining native
processes and return a non-zero status. Docker Desktop will not be launched
automatically; the command will explain how to start it.

Production API failures continue to return safe problem details. Operational
logs retain internal diagnostics but credentials are never printed by the
local orchestrator or deployment renderer.

## Verification

Tests will cover:

- local password generation/reuse and environment construction;
- process cleanup behavior that can be exercised without Docker;
- serialization of concurrent style-image mutation sections;
- rendered Nginx hostname substitution and rejection of unsafe host values;
- administrator-owned reference-data preservation and system-owned updates;
- existing empty-JSON and safe-internal-error behavior; and
- the complete workspace check and build.

PostgreSQL integration tests and production-container smoke tests require a
running Docker daemon. On an ARM Mac, local development validation does not
replace the Linux X64 GitHub CI production-image gate.
