.PHONY: docs-reference notices vulncheck build build-ui build-cli build-cli-ui release-cli webui-sync build-auth build-bdbs build-databases build-mcp-gateway run run-auth run-bdbs run-databases run-mcp-gateway test test-fresh test-integration test-integration-fresh test-all-postgres test-all-sqlite test-all test-all-fresh lint dev-up dev-down dev-clean web-setup web-dev web-pwa-dev web-build web-test web-lock web-lock-check web-npm

build:
	go build -o bin/baguettedb ./cmd/monolith

# Version stamped into the CLI: the nearest tag, else the commit; "dev" outside a git checkout.
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)

# Builds bdb, the command line of a local instance (the same code also builds as `baguettedb` from ./cmd/baguettedb).
build-cli:
	go build -ldflags="-X github.com/alexandremgo/baguettedb/pkg/cli.version=$(VERSION)" -o bin/bdb ./cmd/bdb

# Builds the monolith with the web frontend embedded (see webui-sync).
build-ui: web-build webui-sync build

# Builds bdb with the web frontend embedded, so `bdb serve` serves the web app and its sign-in links open it.
build-cli-ui: web-build webui-sync build-cli

# Builds the command line as a release ships it, into dist/bdb: the web app embedded, and no shared library beyond the
# system's (scripts/build-cli-release.sh; on Linux it builds in a container, fully static).
release-cli: web-build webui-sync
	scripts/build-cli-release.sh $(VERSION)

# Copies the built frontend into the directory the monolith and bdb embed. Without it `go build` still succeeds and
# the binary serves the API only. Vite's build metadata (.vite/) stays out: THIRD_PARTY_LICENSES already carries the
# license texts it lists.
webui-sync:
	find pkg/webui/dist -mindepth 1 ! -name .gitkeep -delete
	cp -R web/dist/. pkg/webui/dist/
	rm -rf pkg/webui/dist/.vite

build-auth:
	go build -o bin/baguettedb-auth ./cmd/auth

build-bdbs:
	go build -o bin/baguettedb-bdbs ./cmd/bdbs

build-databases:
	go build -o bin/baguettedb-databases ./cmd/databases

build-mcp-gateway:
	go build -o bin/baguettedb-mcp-gateway ./cmd/mcp-gateway

run:
	go run ./cmd/monolith

run-auth:
	go run ./cmd/auth

run-bdbs:
	go run ./cmd/bdbs

run-databases:
	go run ./cmd/databases

run-mcp-gateway:
	go run ./cmd/mcp-gateway

test:
	go test ./...

test-fresh:
	go test -count=1 ./...

# The targets running the integration tests first embed the web app in the code under test, as a release does: part of
# bdb serve's behavior only exists with it.
test-integration: web-build webui-sync
	go test -tags=integration ./...

test-integration-fresh: web-build webui-sync
	go test -tags=integration -count=1 ./...

# Unit and integration tests on the Postgres instance store, bypassing the cache.
test-all-postgres: web-build webui-sync
	BAGUETTEDB_TEST_STORE=postgres go test -tags=integration -count=1 ./...

# Unit and integration tests on the SQLite instance store, bypassing the cache.
test-all-sqlite: web-build webui-sync
	BAGUETTEDB_TEST_STORE=sqlite go test -tags=integration -count=1 ./...

test-all: web-build webui-sync
	go test -tags=integration ./...

# Unit and integration tests on both instance stores, bypassing the cache.
test-all-fresh: test-all-postgres test-all-sqlite

# Formatting, vet and golangci-lint over the whole codebase.
lint:
	@unformatted=$$(gofmt -l .); \
	if [ -n "$$unformatted" ]; then \
		echo "gofmt: the following files are not formatted (run 'gofmt -w .'):"; \
		echo "$$unformatted"; \
		exit 1; \
	fi
	go vet ./...
	golangci-lint run ./...

# Regenerates docs/reference/ from the MCP tool registrations, the embedded manuals and the gateway instructions.
docs-reference:
	go run ./cmd/mcp-reference -out docs/reference

# Regenerates THIRD_PARTY_LICENSES from the Go modules bdb links and the web app's bundle. Run after any dependency
# change; CI fails when the committed file differs.
notices: web-build
	go run ./cmd/third-party-notices

# Scans the shipping binaries for vulnerabilities they reach, skipping the advisories .github/govulncheck-skip lists, as
# CI's Vulnerability Scan does. Needs govulncheck and jq.
vulncheck:
	scripts/govulncheck.sh

dev-up:
	docker compose up --build

dev-down:
	docker compose down

# Tears down the dev stack and wipes all state: the postgres volume and the
# local data dir (per-bdb SQLCipher files plus the KEK generated on first
# start). Useful when resetting after schema changes or stale local databases.
dev-clean:
	docker compose down -v
	rm -rf ./local-data

# web-setup installs the web app's dependencies exactly as the lockfile pins them, leaving the lockfile untouched.
# A plain `npm install` on macOS drops other platforms' optional packages from it; web-lock is the target that
# rewrites the lockfile.
web-setup:
	cd web && npm ci

web-dev:
	cd web && npm run dev

# web-pwa-dev runs the dev server with the service worker enabled (PWA_DEV) for PWA testing.
web-pwa-dev:
	cd web && PWA_DEV=true npm run dev

web-build:
	cd web && npm run build

# web-test runs the web app's unit tests.
web-test:
	cd web && npm test

# web-lock regenerates the web app's lockfile from scratch (an incremental install can leave transitive entries half
# reconciled), then verifies it with web-lock-check. Run after any dependency change in web/package.json. It removes
# web/node_modules, so a running dev server needs a restart afterwards.
web-lock:
	cd web && rm -rf node_modules package-lock.json && npm install
	$(MAKE) web-lock-check

# web-lock-check installs the web app's lockfile with `npm ci` in a linux container on CI's node major, from a copy of
# the two manifests, so nothing is written to web/. A macOS `npm ci` skips other platforms' optional dependencies and
# can pass on a lockfile CI rejects. Needs docker.
web-lock-check:
	docker run --rm \
		-v "$(CURDIR)/web/package.json:/manifests/package.json:ro" \
		-v "$(CURDIR)/web/package-lock.json:/manifests/package-lock.json:ro" \
		node:24-alpine sh -c 'mkdir /check && cp /manifests/* /check/ && cd /check && npm ci'

# web-npm runs one npm command on the web app in a linux container on CI's node major, then runs web-lock-check:
# `make web-npm ARGS="update cross-spawn"`. Use it for a targeted change to the lockfile: run on macOS, such a command
# drops other platforms' optional packages from it. The container installs into a throwaway node_modules and leaves
# web/node_modules alone, so run web-setup afterwards to install the new lockfile locally. Needs docker.
web-npm:
	$(if $(ARGS),,$(error ARGS is empty, give the npm command: make web-npm ARGS="update cross-spawn"))
	docker run --rm \
		--user "$$(id -u):$$(id -g)" -e npm_config_cache=/tmp/npm-cache \
		-v "$(CURDIR)/web:/web" --mount type=tmpfs,destination=/web/node_modules,tmpfs-mode=1777 -w /web \
		node:24-alpine npm $(ARGS)
	$(MAKE) web-lock-check
