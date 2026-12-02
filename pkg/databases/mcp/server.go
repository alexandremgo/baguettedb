// Package mcp serves the databases MCP surface: table descriptions, query, data and schema execution, the change log
// with undo, redo and revert, skills, formulas and their runs, and the built-in reference documentation, rendered with
// the caller's limits. NewServer registers the tools on a server with no transport attached.
package mcp

import (
	mcpserver "github.com/mark3labs/mcp-go/server"
	"github.com/rs/zerolog"

	"github.com/alexandremgo/baguettedb/pkg/databases/service"
)

// Options tunes how the tools shape their answers.
type Options struct {
	// AffectedValueMaxChars is the limit, in characters, above which a one-line text value is cut in a tool's answer:
	// the answer then has the length of the text and an excerpt of it. Zero or negative selects the default (500).
	//
	// A text of several lines that an update changed is not concerned: it is answered as a diff.
	AffectedValueMaxChars int
}

// NewServer creates an MCP server with all database query tools registered.
func NewServer(
	querySvc *service.QueryService, skillSvc *service.SkillService,
	formulaSvc *service.FormulaService, docsSvc *service.DocsService, opts Options, logger zerolog.Logger,
) *mcpserver.MCPServer {
	if opts.AffectedValueMaxChars <= 0 {
		opts.AffectedValueMaxChars = defaultAffectedValueMaxChars
	}

	s := mcpserver.NewMCPServer(
		"baguettedb-databases",
		"1.0.0",
	)

	registerTools(s, querySvc, skillSvc, formulaSvc, docsSvc, opts, logger)

	return s
}
