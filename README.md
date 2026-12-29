# 🥖 BaguetteDB

**One structured database per topic that your AI agents, your apps and the people you invite all work in.**

[![CI](https://github.com/alexandremgo/baguettedb/actions/workflows/ci.yml/badge.svg)](https://github.com/alexandremgo/baguettedb/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/alexandremgo/baguettedb)](https://github.com/alexandremgo/baguettedb/releases)

[Website](https://baguettedb.com) · [Install](https://baguettedb.com/docs/install/) ·
[First steps](https://baguettedb.com/docs/first-steps/) · [Concepts](https://baguettedb.com/docs/concepts/) ·
[Releases](https://github.com/alexandremgo/baguettedb/releases)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.webp">
  <img src="docs/screenshot-light.webp" alt="A bakery's kanban board in the BaguetteDB web app, with two agents over it: one in a terminal adds the task Order the fèves for the galettes, another in a chat app moves Fix the proofing cabinet thermostat to Done. Both cards are outlined on the board.">
</picture>

A **bdb** (short for *baguettedb*) is a small SQLite database about one thing: the memories all your agents share, a
project's tasks on a board, your notes, your shopping and pantry, your recipes and meal plan, your workouts. Your AI
agents work in it over MCP or the command line, several of them in the same bdb, with your permissions: each bdb's
schema and rules are described to them, and every change they make is logged and can be undone. Your own apps can use
the same bdbs through the Data API.

## Features

- **Your AI agents alongside you**: they connect over MCP (stdio or Streamable HTTP) or run the `bdb` command line, to
  explore, query, change and restructure the bdbs you belong to, with built-in documentation they can read.
- **A Data API for your own apps**: a web page, a script or a mobile app uses a bdb as its database, with a key that
  runs only the formulas you pick for it.
- **Formulas**: saved SQL with parameters, kept in the bdb under a name. An agent runs one by name instead of
  rewriting the query, and gets the same result every time. The web app shows a view as a list, a table, a calendar or
  a board, and an action as a form or a one-click button.
- **Skills**: instructions stored in the bdb that teach agents how it is meant to be used.
- **Every change logged and undoable**: undo and redo, revert one change or a whole batch, a change log per bdb. The
  web app lists it in a Changes tab, with what each change touched.
- **One database per topic**, created blank or from a starter, such as kanban, groceries or workouts.
- **Your data on your machine**: with `bdb`, every bdb is a file in one folder you own (`~/.baguettedb`).
- **Encrypted at rest**: each bdb has a key of its own (SQLCipher), wrapped by one key that stays with you.
- **Sharing by invitation**: each bdb has its own members, as owner, editor or viewer.
- **A web app** where the people you share a bdb with see its data and run its formulas, served by the same binary as
  the MCP server.

## Run it on your machine

`bdb` runs BaguetteDB on your own machine for your own agents: one binary, with no separate server to run and no
Docker. Your bdbs live in `~/.baguettedb`.

### Install

BaguetteDB runs on Linux and macOS; Windows is not supported yet. With [Homebrew](https://brew.sh):

```bash
brew install alexandremgo/tap/baguettedb
bdb init          # your email, name and password
```

Or download the archive for your platform from the [releases](https://github.com/alexandremgo/baguettedb/releases):
`bdb_<version>_darwin_arm64.tar.gz` for a Mac with Apple Silicon, `darwin_amd64` for an Intel Mac, `linux_amd64` or
`linux_arm64` for Linux (any distribution). The release's `checksums.txt` lists their SHA-256. Then:

```bash
tar -xzf bdb_*.tar.gz
sudo mv bdb_*/bdb /usr/local/bin/
bdb init          # your email, name and password
```

Other platforms build it from source with `go install github.com/alexandremgo/baguettedb/cmd/bdb@latest`, which needs a
C toolchain, plus `pkg-config` and the OpenSSL 3 headers on Linux, and leaves out the web app.

> [!NOTE]
> The binaries are not signed for now: if macOS refuses to open one downloaded with a browser, clear the quarantine
> flag with `xattr -d com.apple.quarantine /usr/local/bin/bdb` (a download with `curl` doesn't set it).

### Connect your agent

An agent that runs commands on your machine, such as Claude Code or Codex, can use `bdb` as it is: nothing to
register, and `bdb docs` tells it where to start. To give an agent MCP tools instead, add the command `bdb mcp` to its
MCP client's settings, once: the client then starts it by itself, and the agent calls its tools. For the clients `bdb`
knows, `bdb mcp config` prints what to add, with the full path of the binary:

```bash
bdb mcp config --help              # lists the clients it knows
bdb mcp config --client <client>
```

### From the terminal

```bash
# Creates a bdb from the kanban starter, named Kanban
bdb bdbs create --starter kanban

# Prints its tables, its skills in full and its formulas: what an agent reads first
bdb bdbs describe Kanban

# Runs one of its formulas, adding a task
bdb formulas run-action Kanban add-task --param name="Buy bread"

# Adds a formula of your own, written as JSON in a file
bdb formulas create Kanban --file open-tasks.json

# Queries it in SQL
bdb q Kanban "SELECT name FROM tasks"

# Lists its changes, newest first, then undoes the last one
bdb changes Kanban
bdb changes undo Kanban

# Prints the guide for agents, then every command
bdb docs
bdb --help
```

### The web app and other machines

`bdb serve` serves the web app and the MCP endpoint on `http://127.0.0.1:3035`. People sign in to the web app with
their email and password. MCP clients and scripts send a personal access token instead: create one in the web app's
Settings or with `bdb tokens create <token-name>`, and `bdb mcp config --client <client> --http` prints the client's
setup with it. Your own apps call the Data API on the same address, under `/api/data/v1/`, with a Data API key created
in the web app, from the bdb's Share button. `--listen 0.0.0.0:3035` makes the server reachable from other machines.

> [!WARNING]
> `bdb serve` speaks plain HTTP: passwords, session cookies and tokens cross the network unencrypted. Before reaching
> it from other machines, put a TLS proxy in front.

### Several people on one machine

`bdb users create <email>` adds an account, and `--as <email>` acts as it:
`bdb --as alice@example.com mcp config --client <client>` registers Alice's own entry. This is a convenience, not a
boundary: whoever can run `bdb` on the data directory can read all of it. For people who must not see each other's
bdbs, run `bdb serve` and give each a token of their own.

## Your data

Everything is in `~/.baguettedb` (`--data-dir` or `BAGUETTEDB_DATA_DIR` choose another directory): one encrypted
SQLite file per bdb, the instance store with the accounts and memberships, and the `kek` file that unlocks every bdb.

> [!NOTE]
> Back up the bdb files, the instance store and the `kek` file together: none is useful without the others.

`bdb bdbs export` writes a bdb to an encrypted file, and `bdb bdbs import` turns such a file into a bdb, on this
machine or another.

`bdb info` shows which data directory a command uses and why, what it holds, and the `bdb serve` running on it.

## MCP tools

An agent acts with the permissions of one account, on the bdbs that account is a member of: the owner, or the
account `--as` names, over stdio; the account its token belongs to over HTTP.

| Area | Tools |
|---|---|
| Bdbs | `list_bdbs`, `list_starters`, `create_bdb` (blank or from a starter), `describe_bdb`, `update_bdb` |
| Schema and data | `describe_table`, `execute_query` (read), `execute_data` (insert, update, delete), `execute_schema` (create, alter, drop) |
| History | `list_changes`, `undo_last_change`, `redo_last_change`, `revert_change` (one change or a whole batch); owners also get `undo_last_change_anyone` and `redo_last_change_anyone` |
| Formulas | `list_formulas`, `get_formula`, `create_formula`, `update_formula`, `delete_formula`, `run_view_formula`, `run_action_formula` |
| Skills | `get_skill`, `create_skill`, `update_skill` |
| Reference | `get_docs`, the built-in manuals on three topics: `sql` (the engine's rules, the change log included), `formulas`, and `data-api` (how an app calls the Data API) |

Each tool has a `bdb` command that does the same, so an agent can work through either: `describe_bdb` is
`bdb bdbs describe`, `execute_data` is `bdb sql data`, `create_formula` is `bdb formulas create`, `get_docs` is
`bdb docs`. Each tool's parameters and behavior are in [docs/reference/mcp-tools.md](docs/reference/mcp-tools.md),
generated from the code.

## Development

Building from source, the development stack, tests and how the web app is embedded in the binary are covered in
[DEVELOPMENT.md](DEVELOPMENT.md).

## License

BaguetteDB is fair source under the [Functional Source License](LICENSE.md) (`FSL-1.1-ALv2`): use, modify and
redistribute it for anything but a competing commercial product or service. Each release becomes Apache 2.0 two years
later. The name is not licensed with the code: see [TRADEMARK.md](TRADEMARK.md).
