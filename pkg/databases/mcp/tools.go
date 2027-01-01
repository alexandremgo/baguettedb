package mcp

import (
	"context"
	"errors"
	"fmt"
	"strconv"

	"github.com/google/uuid"
	mcplib "github.com/mark3labs/mcp-go/mcp"
	mcpserver "github.com/mark3labs/mcp-go/server"
	"github.com/rs/zerolog"
	"go.opentelemetry.io/otel"

	"github.com/alexandremgo/baguettedb/pkg/common/mcputil"
	"github.com/alexandremgo/baguettedb/pkg/databases/appinput"
	"github.com/alexandremgo/baguettedb/pkg/databases/domain"
	"github.com/alexandremgo/baguettedb/pkg/databases/service"
)

var tracer = otel.Tracer("baguettedb/databases/mcp")

// registerTools registers all database query tools on the MCP server.
func registerTools(
	s *mcpserver.MCPServer,
	querySvc *service.QueryService,
	skillSvc *service.SkillService,
	formulaSvc *service.FormulaService,
	docsSvc *service.DocsService,
	opts Options,
	logger zerolog.Logger,
) {
	s.AddTool(
		mcplib.NewTool(mcputil.ToolDescribeTable,
			mcputil.ReadTool("Describe a table"),
			mcplib.WithDescription(
				"Describes one table: columns, foreign keys, CHECK constraints, kind (table / view / virtual / "+
					"shadow, with the virtual-table module, e.g. fts5), plus the full bodies of skills targeting it. "+
					mcputil.ToolDescribeBdb+" normally returns all of this for every table at once — "+
					"reach for this tool when a "+mcputil.ToolDescribeBdb+" response's `omitted` note "+
					"says schemas or skill bodies were dropped, or to re-read one table without "+
					"re-fetching the whole bdb."),
			mcplib.WithString("bdb_id", mcplib.Required(), mcplib.Description("Bdb ID")),
			mcplib.WithString("table_name", mcplib.Required(), mcplib.Description("Name of the table to describe")),
		),
		describeTableHandler(querySvc, skillSvc, logger),
	)

	registerSkillTools(s, skillSvc, logger)
	registerFormulaTools(s, formulaSvc, opts, logger)

	s.AddTool(
		mcplib.NewTool(mcputil.ToolExecuteQuery,
			mcputil.ReadTool("Read data"),
			mcplib.WithDescription(
				"Executes a single read-only SELECT statement. "+
					"Multi-statement input is not supported. Results are capped: a larger result is refused with the "+
					"limit named in the error, so add a LIMIT or aggregate for big tables. "+rowsShape+
					" The full JSON1 function set, JSONB, and FTS5 are built in — engine capabilities, rules and "+
					"your limits in "+
					mcputil.ToolGetDocs+"(topic: 'sql'). "+sqlParamsAdvice),
			mcplib.WithString("bdb_id", mcplib.Required(), mcplib.Description("Bdb ID")),
			mcplib.WithString("sql", mcplib.Required(), mcplib.Description("Single SELECT statement to execute")),
			mcplib.WithObject("params", mcplib.Description(sqlParamsDescription)),
		),
		executeQueryHandler(querySvc, opts.AffectedValueMaxChars, logger),
	)

	s.AddTool(
		mcplib.NewTool(mcputil.ToolExecuteData,
			mcputil.DestructiveTool("Add, edit or delete data"),
			mcplib.WithDescription(
				"Writes data: executes one or more DML statements (INSERT, UPDATE, DELETE) atomically. Multiple "+
					"statements separated by ';' run in a single transaction; if any fails the whole request is "+
					"rolled back. All statements share one batch_id and produce a single undo entry. A request that "+
					"changes no row answers without batch_id and affected_rows. "+rowsShape+
					" The answer's "+
					"affected_rows give each changed row's old and new values: for an update, of the columns that "+
					"changed only. A text of several lines that an update changed comes as an object {truncated, "+
					"length} that carries, on the new value, a diff of the changed lines in unified format. Any "+
					"other text value over "+strconv.Itoa(opts.AffectedValueMaxChars)+" characters comes as an "+
					"object {truncated, length, excerpt, excerpt_start} (the excerpt sits at the change). "+
					mcputil.ToolListChanges+" with this answer's batch_id returns the whole values. The statement "+
					"and affected-row caps are listed in "+mcputil.ToolGetDocs+"(topic: 'sql') and named in a "+
					"refusal. For schema changes use "+
					mcputil.ToolExecuteSchema+"; for read-only queries use "+mcputil.ToolExecuteQuery+". Edit a "+
					"long text value in place with text_patch(text, old, new) or text_replace_between(text, start, "+
					"end, new) instead of rewriting it whole. JSON "+
					"values bind and store as TEXT, with the full JSON1 set usable in DML. BLOB values cannot be "+
					"stored (keep binary as base64 or hex text) — engine capabilities and rules in "+
					mcputil.ToolGetDocs+"(topic: 'sql'). "+sqlParamsAdvice),
			mcplib.WithString("bdb_id", mcplib.Required(), mcplib.Description("Bdb ID")),
			mcplib.WithString("sql", mcplib.Required(),
				mcplib.Description("DML statement(s) to execute; multiple separated by ';'")),
			mcplib.WithObject("params", mcplib.Description(sqlParamsDescription)),
		),
		executeDataHandler(querySvc, opts.AffectedValueMaxChars, logger),
	)

	s.AddTool(
		mcplib.NewTool(mcputil.ToolListChanges,
			mcputil.ReadTool("List changes"),
			mcplib.WithDescription(
				"Lists recent changes (data and schema) in this bdb, grouped by batch. By default returns "+
					"changes from all users; pass user_id to scope to one author, kind ('DML' or 'DDL') to filter "+
					"by category, or table_name to filter to a single table (matches DML target tables and DDL "+
					"object names). Each entry carries id (change_log_id), batch_id, and kind; pass id or "+
					"batch_id to revert_change to undo a specific change. Row values come reduced, as in a write's "+
					"answer: for an update the columns that changed only, a changed text of several lines as a "+
					"diff, another long text as an excerpt. Pass batch_id to get one change with the whole old "+
					"and new values of its rows. Entries written by undo, redo, or revert "+
					"record the statement that ran (a column restored by undo appears as its ADD COLUMN). "+
					"A drop that lost rows for good says how many in data_loss. "+
					"Note: virtual tables (e.g. FTS5) are captured only at the DDL level — direct row writes bypass "+
					"the change log, and undo of DROP returns an empty vtable to be rebuilt from the source."),
			mcplib.WithString("bdb_id", mcplib.Required(), mcplib.Description("Bdb ID")),
			mcplib.WithString("kind",
				mcplib.Description("'DML' for data changes, 'DDL' for schema changes; omit to return both")),
			mcplib.WithString("table_name",
				mcplib.Description("Filter to a single table (DML target or DDL object name)")),
			mcplib.WithString("user_id",
				mcplib.Description("UUID — scopes results to changes by this user; omit to return all users")),
			mcplib.WithString("batch_id",
				mcplib.Description("UUID — returns one change alone, with the whole old and new values of its rows")),
			mcplib.WithString("limit",
				mcplib.Description("Max number of entries to return (default 20, max 100)")),
		),
		listChangesHandler(querySvc, opts.AffectedValueMaxChars, logger),
	)

	s.AddTool(
		mcplib.NewTool(mcputil.ToolUndoLastChange,
			mcputil.DestructiveTool("Undo your last change"),
			mcplib.WithDescription(
				"Reverses your most recent change in this bdb, data or schema; other members' history is "+
					"untouched. Call repeatedly to walk back further. The undone batch moves to your redo stack "+
					"("+mcputil.ToolRedoLastChange+"). To reverse a specific entry by anyone, use "+
					mcputil.ToolRevertChange+"."),
			mcplib.WithString("bdb_id", mcplib.Required(), mcplib.Description("Bdb ID")),
			confirmDataLossOption(),
		),
		undoLastChangeHandler(querySvc, opts.AffectedValueMaxChars, logger),
	)

	s.AddTool(
		mcplib.NewTool(mcputil.ToolRedoLastChange,
			mcputil.DestructiveTool("Redo your last undone change"),
			mcplib.WithDescription(
				"Re-applies your most recently undone change in this bdb (data or schema). Any new change "+
					"you make clears your redo stack; other members' activity does not."),
			mcplib.WithString("bdb_id", mcplib.Required(), mcplib.Description("Bdb ID")),
			confirmDataLossOption(),
		),
		redoLastChangeHandler(querySvc, opts.AffectedValueMaxChars, logger),
	)

	s.AddTool(
		mcplib.NewTool(mcputil.ToolRevertChange,
			mcputil.DestructiveTool("Revert a change"),
			mcplib.WithDescription(
				"Reverts a specific change (data or schema) by executing its inverse. Targets any user's "+
					"change in this bdb — call "+mcputil.ToolListChanges+" first to find the change_log_id "+
					"or batch_id. "+
					"Pass either a single change_log_id or a batch_id to revert all entries in that batch. The "+
					"revert lands on your own undo stack, so you can undo it via "+mcputil.ToolUndoLastChange+"."),
			mcplib.WithString("bdb_id", mcplib.Required(), mcplib.Description("Bdb ID")),
			mcplib.WithString("change_log_id",
				mcplib.Description("Change log entry ID to revert (provide this OR batch_id)")),
			mcplib.WithString("batch_id",
				mcplib.Description("Batch ID to revert all entries from a single change (provide this OR "+
					"change_log_id)")),
			confirmDataLossOption(),
		),
		revertChangeHandler(querySvc, opts.AffectedValueMaxChars, logger),
	)

	s.AddTool(
		mcplib.NewTool(mcputil.ToolUndoLastChangeAnyone,
			mcputil.DestructiveTool("Undo anyone's last change"),
			mcplib.WithDescription(
				"Owner-only: reverses the most recent change in this bdb regardless of who made it (data or "+
					"schema). The reversed batch lands on YOUR redo stack "+
					"("+mcputil.ToolRedoLastChangeAnyone+"). Inspect "+
					"the timeline with "+mcputil.ToolListChanges+" first."),
			mcplib.WithString("bdb_id", mcplib.Required(), mcplib.Description("Bdb ID")),
			confirmDataLossOption(),
		),
		undoLastChangeAnyoneHandler(querySvc, opts.AffectedValueMaxChars, logger),
	)

	s.AddTool(
		mcplib.NewTool(mcputil.ToolRedoLastChangeAnyone,
			mcputil.DestructiveTool("Redo anyone's last undone change"),
			mcplib.WithDescription(
				"Owner-only: re-applies the most recently undone change in this bdb regardless of who undid "+
					"it. The re-applied batch lands on YOUR undo stack."),
			mcplib.WithString("bdb_id", mcplib.Required(), mcplib.Description("Bdb ID")),
			confirmDataLossOption(),
		),
		redoLastChangeAnyoneHandler(querySvc, opts.AffectedValueMaxChars, logger),
	)

	s.AddTool(
		mcplib.NewTool(mcputil.ToolExecuteSchema,
			mcputil.DestructiveTool("Create, edit or delete tables"),
			mcplib.WithDescription(
				"Executes one or more DDL statements (CREATE/ALTER/DROP TABLE/INDEX/VIEW/TRIGGER) "+
					"atomically. Multiple statements separated by ';' run in a single transaction; "+
					"if any fails, all are rolled back. The statement cap is listed in "+mcputil.ToolGetDocs+
					"(topic: 'sql'). "+
					"Every created or renamed-to name (tables, columns, indexes, views, triggers) "+
					"must start with a letter and contain only ASCII letters, digits, and "+
					"underscores, at most 128 chars. SQL keywords (e.g. 'order') are allowed but "+
					"best avoided — every later query has to double-quote them. "+
					"Note: ALTER TABLE RENAME TO is single-statement only, and statements that "+
					"reference objects created by an earlier statement in the same request (e.g. "+
					"CREATE TABLE foo; CREATE INDEX ON foo) must be split into separate requests. "+
					"A trigger that writes a regular table gets NOT replaying() added to its WHEN, so undo and redo "+
					"don't run it twice; one that also writes a full-text index is refused. "+
					"Declare JSON-holding columns TEXT with CHECK (json_valid(col)); expression indexes on "+
					"json_extract(...) are supported. BLOB columns can be declared but cannot hold BLOB values "+
					"(binary belongs in TEXT as base64 or hex) — engine capabilities and rules in "+
					mcputil.ToolGetDocs+"(topic: 'sql'). "+
					"Dropping a table or a column with more rows than an undo restores is refused, and the error "+
					"says how many rows would be lost for good."),
			mcplib.WithString("bdb_id", mcplib.Required(), mcplib.Description("Bdb ID")),
			mcplib.WithString("sql", mcplib.Required(),
				mcplib.Description("DDL statement(s) to execute; multiple separated by ';'")),
			confirmDataLossOption(),
		),
		executeSchemaHandler(querySvc, opts.AffectedValueMaxChars, logger),
	)

	registerDocsTool(s, docsSvc)
}

func describeTableHandler(
	querySvc *service.QueryService,
	skillSvc *service.SkillService,
	logger zerolog.Logger,
) mcpserver.ToolHandlerFunc {
	return func(ctx context.Context, request mcplib.CallToolRequest) (*mcplib.CallToolResult, error) {
		ctx, span := tracer.Start(ctx, "mcp.describe_table")
		defer span.End()

		userID, err := parseUserID(ctx)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		bdbID, err := parseBdbID(request)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		args := request.GetArguments()
		tableName, _ := args["table_name"].(string)
		if tableName == "" {
			return mcplib.NewToolResultError("table_name is required"), nil
		}

		result, err := querySvc.DescribeTable(ctx, userID, bdbID, tableName)
		if err != nil {
			logger.Error().Err(err).
				Str("user_id", userID.String()).Str("bdb_id", bdbID.String()).
				Str("table", tableName).Msg("MCP describe_table failed")
			return mcplib.NewToolResultError(fmt.Sprintf("failed to describe table: %v", err)), nil
		}

		skills, err := skillSvc.ListSkillsForTable(ctx, userID, bdbID, tableName)
		if err != nil {
			logger.Error().Err(err).
				Str("user_id", userID.String()).Str("bdb_id", bdbID.String()).
				Str("table", tableName).
				Msg("MCP describe_table: failed to load skills, returning schema-only")
			skills = nil
		}

		return marshalToJSON(toTableDescription(result, skills))
	}
}

func executeQueryHandler(
	querySvc *service.QueryService, maxValueChars int, logger zerolog.Logger,
) mcpserver.ToolHandlerFunc {
	return func(ctx context.Context, request mcplib.CallToolRequest) (*mcplib.CallToolResult, error) {
		ctx, span := tracer.Start(ctx, "mcp.execute_query")
		defer span.End()

		userID, err := parseUserID(ctx)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		bdbID, err := parseBdbID(request)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		args := request.GetArguments()
		sql, _ := args["sql"].(string)
		if sql == "" {
			return mcplib.NewToolResultError("sql is required"), nil
		}

		params, err := sqlParams(args)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		result, err := querySvc.ExecuteNamed(ctx, userID, bdbID, sql, params, domain.IntentQuery)
		if err != nil {
			logger.Error().Err(err).
				Str("user_id", userID.String()).Str("bdb_id", bdbID.String()).
				Msg("MCP execute_query failed")
			return executeErrorResult("query execution failed", err, true), nil
		}

		return marshalToJSON(toQueryResult(result, maxValueChars))
	}
}

func executeDataHandler(
	querySvc *service.QueryService, maxValueChars int, logger zerolog.Logger,
) mcpserver.ToolHandlerFunc {
	return func(ctx context.Context, request mcplib.CallToolRequest) (*mcplib.CallToolResult, error) {
		ctx, span := tracer.Start(ctx, "mcp.execute_data")
		defer span.End()

		userID, err := parseUserID(ctx)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		bdbID, err := parseBdbID(request)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		args := request.GetArguments()
		sql, _ := args["sql"].(string)
		if sql == "" {
			return mcplib.NewToolResultError("sql is required"), nil
		}

		params, err := sqlParams(args)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		result, err := querySvc.ExecuteNamed(ctx, userID, bdbID, sql, params, domain.IntentExecute)
		if err != nil {
			logger.Error().Err(err).
				Str("user_id", userID.String()).Str("bdb_id", bdbID.String()).
				Msg("MCP execute_data failed")
			return executeErrorResult("mutation execution failed", err, true), nil
		}

		return marshalToJSON(toQueryResult(result, maxValueChars))
	}
}

func executeSchemaHandler(
	querySvc *service.QueryService, maxValueChars int, logger zerolog.Logger,
) mcpserver.ToolHandlerFunc {
	return func(ctx context.Context, request mcplib.CallToolRequest) (*mcplib.CallToolResult, error) {
		ctx, span := tracer.Start(ctx, "mcp.execute_schema")
		defer span.End()

		userID, err := parseUserID(ctx)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		bdbID, err := parseBdbID(request)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		args := request.GetArguments()
		sql, _ := args["sql"].(string)
		if sql == "" {
			return mcplib.NewToolResultError("sql is required"), nil
		}

		confirmDataLoss, err := parseConfirmDataLoss(args)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}
		result, err := querySvc.ExecuteSchema(ctx, userID, bdbID, sql, confirmDataLoss)
		if err != nil {
			logger.Error().Err(err).
				Str("user_id", userID.String()).Str("bdb_id", bdbID.String()).
				Msg("MCP execute_schema failed")
			return executeErrorResult("schema execution failed", err, false), nil
		}

		return marshalToJSON(toQueryResult(result, maxValueChars))
	}
}

func listChangesHandler(
	querySvc *service.QueryService, maxValueChars int, logger zerolog.Logger,
) mcpserver.ToolHandlerFunc {
	return func(ctx context.Context, request mcplib.CallToolRequest) (*mcplib.CallToolResult, error) {
		ctx, span := tracer.Start(ctx, "mcp.list_changes")
		defer span.End()

		userID, err := parseUserID(ctx)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		bdbID, err := parseBdbID(request)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		args := request.GetArguments()
		tableName, _ := args["table_name"].(string)

		kindArg, _ := args["kind"].(string)
		var kind domain.ChangeKind
		switch kindArg {
		case "", "DML", "DDL":
			kind = domain.ChangeKind(kindArg)
		default:
			return mcplib.NewToolResultError("kind must be 'DML', 'DDL', or omitted"), nil
		}

		var filterUserID *uuid.UUID
		if raw, ok := args["user_id"].(string); ok && raw != "" {
			parsed, parseErr := uuid.Parse(raw)
			if parseErr != nil {
				return mcplib.NewToolResultError(fmt.Sprintf("invalid user_id: %v", parseErr)), nil
			}
			filterUserID = &parsed
		}

		limit := 20
		if limitStr, ok := args["limit"].(string); ok && limitStr != "" {
			if parsed, parseErr := strconv.Atoi(limitStr); parseErr == nil {
				limit = parsed
			}
		}

		batchID, _ := args["batch_id"].(string)
		if batchID != "" {
			if _, parseErr := uuid.Parse(batchID); parseErr != nil {
				return mcplib.NewToolResultError(fmt.Sprintf("invalid batch_id: %v", parseErr)), nil
			}
		}

		filter := service.ChangeFilter{Kind: kind, TableName: tableName, UserID: filterUserID, BatchID: batchID}
		result, err := querySvc.ListChanges(ctx, userID, bdbID, filter, limit, 0)
		if err != nil {
			logger.Error().Err(err).Str("user_id", userID.String()).Str("bdb_id", bdbID.String()).
				Msg("MCP list_changes failed")
			return mcplib.NewToolResultError(fmt.Sprintf("list changes failed: %v", err)), nil
		}

		// When the caller asks for one change by its batch ID, its values are sent whole.
		return marshalToJSON(toListChanges(result, batchID != "", maxValueChars))
	}
}

func undoLastChangeHandler(
	querySvc *service.QueryService, maxValueChars int, logger zerolog.Logger,
) mcpserver.ToolHandlerFunc {
	return func(ctx context.Context, request mcplib.CallToolRequest) (*mcplib.CallToolResult, error) {
		ctx, span := tracer.Start(ctx, "mcp.undo_last_change")
		defer span.End()

		userID, err := parseUserID(ctx)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		bdbID, err := parseBdbID(request)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		confirmDataLoss, err := parseConfirmDataLoss(request.GetArguments())
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		result, err := querySvc.UndoLastChange(ctx, userID, bdbID, confirmDataLoss)
		if err != nil {
			if conflictErr, ok := errors.AsType[*service.ConflictError](err); ok {
				return conflictToolResult(conflictErr.Conflict), nil
			}
			logger.Error().Err(err).
				Str("user_id", userID.String()).Str("bdb_id", bdbID.String()).
				Msg("MCP undo_last_mutation failed")
			return reversalErrorResult("undo failed", err), nil
		}

		return marshalToJSON(toQueryResult(result, maxValueChars))
	}
}

func redoLastChangeHandler(
	querySvc *service.QueryService, maxValueChars int, logger zerolog.Logger,
) mcpserver.ToolHandlerFunc {
	return func(ctx context.Context, request mcplib.CallToolRequest) (*mcplib.CallToolResult, error) {
		ctx, span := tracer.Start(ctx, "mcp.redo_last_change")
		defer span.End()

		userID, err := parseUserID(ctx)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		bdbID, err := parseBdbID(request)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		confirmDataLoss, err := parseConfirmDataLoss(request.GetArguments())
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		result, err := querySvc.RedoLastChange(ctx, userID, bdbID, confirmDataLoss)
		if err != nil {
			if conflictErr, ok := errors.AsType[*service.ConflictError](err); ok {
				return conflictToolResult(conflictErr.Conflict), nil
			}
			logger.Error().Err(err).
				Str("user_id", userID.String()).Str("bdb_id", bdbID.String()).
				Msg("MCP redo_last_mutation failed")
			return reversalErrorResult("redo failed", err), nil
		}

		return marshalToJSON(toQueryResult(result, maxValueChars))
	}
}

func undoLastChangeAnyoneHandler(
	querySvc *service.QueryService, maxValueChars int, logger zerolog.Logger,
) mcpserver.ToolHandlerFunc {
	return func(ctx context.Context, request mcplib.CallToolRequest) (*mcplib.CallToolResult, error) {
		ctx, span := tracer.Start(ctx, "mcp.undo_last_change_anyone")
		defer span.End()

		userID, err := parseUserID(ctx)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		bdbID, err := parseBdbID(request)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		confirmDataLoss, err := parseConfirmDataLoss(request.GetArguments())
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		result, err := querySvc.UndoLastChangeAnyone(ctx, userID, bdbID, confirmDataLoss)
		if err != nil {
			if conflictErr, ok := errors.AsType[*service.ConflictError](err); ok {
				return conflictToolResult(conflictErr.Conflict), nil
			}
			logger.Error().Err(err).
				Str("user_id", userID.String()).Str("bdb_id", bdbID.String()).
				Msg("MCP undo_last_change_anyone failed")
			return reversalErrorResult("undo-anyone failed", err), nil
		}

		return marshalToJSON(toQueryResult(result, maxValueChars))
	}
}

func redoLastChangeAnyoneHandler(
	querySvc *service.QueryService, maxValueChars int, logger zerolog.Logger,
) mcpserver.ToolHandlerFunc {
	return func(ctx context.Context, request mcplib.CallToolRequest) (*mcplib.CallToolResult, error) {
		ctx, span := tracer.Start(ctx, "mcp.redo_last_change_anyone")
		defer span.End()

		userID, err := parseUserID(ctx)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		bdbID, err := parseBdbID(request)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		confirmDataLoss, err := parseConfirmDataLoss(request.GetArguments())
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		result, err := querySvc.RedoLastChangeAnyone(ctx, userID, bdbID, confirmDataLoss)
		if err != nil {
			if conflictErr, ok := errors.AsType[*service.ConflictError](err); ok {
				return conflictToolResult(conflictErr.Conflict), nil
			}
			logger.Error().Err(err).
				Str("user_id", userID.String()).Str("bdb_id", bdbID.String()).
				Msg("MCP redo_last_change_anyone failed")
			return reversalErrorResult("redo-anyone failed", err), nil
		}

		return marshalToJSON(toQueryResult(result, maxValueChars))
	}
}

func revertChangeHandler(
	querySvc *service.QueryService, maxValueChars int, logger zerolog.Logger,
) mcpserver.ToolHandlerFunc {
	return func(ctx context.Context, request mcplib.CallToolRequest) (*mcplib.CallToolResult, error) {
		ctx, span := tracer.Start(ctx, "mcp.revert_change")
		defer span.End()

		userID, err := parseUserID(ctx)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		bdbID, err := parseBdbID(request)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		args := request.GetArguments()
		changeLogIDStr, _ := args["change_log_id"].(string)
		batchID, _ := args["batch_id"].(string)
		confirmDataLoss, err := parseConfirmDataLoss(args)
		if err != nil {
			return mcplib.NewToolResultError(err.Error()), nil
		}

		// Routes to single-entry or batch revert based on which parameter is provided.
		switch {
		case changeLogIDStr != "" && batchID != "":
			return mcplib.NewToolResultError("provide either change_log_id or batch_id, not both"), nil

		case changeLogIDStr != "":
			changeLogID, parseErr := strconv.ParseInt(changeLogIDStr, 10, 64)
			if parseErr != nil {
				return mcplib.NewToolResultError("invalid change_log_id"), nil
			}
			result, revertErr := querySvc.RevertChange(ctx, userID, bdbID, changeLogID, confirmDataLoss)
			if revertErr != nil {
				if conflictErr, ok := errors.AsType[*service.ConflictError](revertErr); ok {
					return conflictToolResult(conflictErr.Conflict), nil
				}
				logger.Error().Err(revertErr).
					Str("user_id", userID.String()).Str("bdb_id", bdbID.String()).
					Int64("change_log_id", changeLogID).Msg("MCP revert_change failed")
				return reversalErrorResult("revert failed", revertErr), nil
			}
			return marshalToJSON(toQueryResult(result, maxValueChars))

		case batchID != "":
			result, revertErr := querySvc.RevertChangeBatch(ctx, userID, bdbID, batchID, confirmDataLoss)
			if revertErr != nil {
				if conflictErr, ok := errors.AsType[*service.ConflictError](revertErr); ok {
					return conflictToolResult(conflictErr.Conflict), nil
				}
				logger.Error().Err(revertErr).
					Str("user_id", userID.String()).Str("bdb_id", bdbID.String()).
					Str("batch_id", batchID).Msg("MCP revert_change (batch) failed")
				return reversalErrorResult("revert failed", revertErr), nil
			}
			return marshalToJSON(toQueryResult(result, maxValueChars))

		default:
			return mcplib.NewToolResultError("change_log_id or batch_id is required"), nil
		}
	}
}

// parseUserID extracts and parses the user ID from the MCP context.
func parseUserID(ctx context.Context) (uuid.UUID, error) {
	sub, ok := mcputil.UserIDFromContext(ctx)
	if !ok {
		return uuid.Nil, errors.New("missing user identity")
	}

	userID, err := uuid.Parse(sub)
	if err != nil {
		return uuid.Nil, errors.New("invalid user identity")
	}

	return userID, nil
}

// rowsShape is the sentence of a tool description on the shape of the rows in its answer.
const rowsShape = "Answers {columns, types, rows}: the column names, their declared types (empty when there " +
	"is none, as for a computed column), and each row as a list of values in the order of columns."

// sqlParamsAdvice is the sentence of a tool description on giving values apart from the SQL.
const sqlParamsAdvice = "To keep a value out of the SQL text, write a named placeholder (:name) and give its value " +
	"in params: text then arrives exactly as given, quotes, backslashes and line breaks included, with nothing to " +
	"escape."

// sqlParamsDescription describes the params argument of the tools that take values apart from the SQL.
const sqlParamsDescription = "Optional values for the SQL's named placeholders, keyed by name without the colon " +
	"(e.g. sql \"UPDATE notes SET body = :body WHERE id = :id\" with {\"body\": \"It's done\", \"id\": 3}). A " +
	"string binds as text, a whole number as an integer, another number as a real, true/false as 1/0, null as " +
	"NULL, an array or object as its JSON text. Several statements share the one set, each using the names it " +
	"needs; a value no statement uses is refused."

// sqlParams reads the optional params argument of a tool call into the values to bind, keyed by placeholder name.
// Absent or null params hold no value; params that are not an object are an error.
func sqlParams(args map[string]any) (map[string]domain.TypedValue, error) {
	raw, present := args["params"]
	if !present || raw == nil {
		return appinput.SQLParams(nil)
	}
	object, ok := raw.(map[string]any)
	if !ok {
		return nil, errors.New("params must be an object of values keyed by parameter name, " +
			"e.g. {\"title\": \"Rye loaf\"}")
	}
	values, err := appinput.SQLParams(object)
	if err != nil {
		return nil, fmt.Errorf("params: %w", err)
	}
	return values, nil
}

// executeErrorResult returns the tool error for a failed execute_* call: failure (e.g. "query execution failed") and
// its cause, with advice naming the tool to use when the statement's kind is the cause, and what to do about the
// parameters when they are. takesParams tells whether the tool takes values for the SQL's placeholders.
func executeErrorResult(failure string, err error, takesParams bool) *mcplib.CallToolResult {
	if refused, ok := errors.AsType[*domain.StatementKindError](err); ok {
		var advice string
		switch {
		case refused.Count > 1:
			advice = "send one statement per " + mcputil.ToolExecuteQuery + " call"
		case refused.Kind == domain.StatementDQL:
			advice = "use " + mcputil.ToolExecuteQuery + " for it"
		case refused.Kind == domain.StatementDML:
			advice = "use " + mcputil.ToolExecuteData + " for it"
		case refused.Kind == domain.StatementDDL:
			advice = "use " + mcputil.ToolExecuteSchema + " for it"
		default:
			advice = "no tool runs it"
		}
		return mcplib.NewToolResultError(fmt.Sprintf("%s: %v; %s", failure, refused, advice))
	}
	if errors.Is(err, domain.ErrUnconfirmedDataLoss) {
		return dataLossErrorResult(failure, err)
	}
	if errors.Is(err, domain.ErrMissingParameters) {
		if !takesParams {
			return mcplib.NewToolResultError(fmt.Sprintf("%s: %v; this tool takes none, so write the values in the SQL",
				failure, err))
		}
		return mcplib.NewToolResultError(fmt.Sprintf("%s: %v; give each one a value in params, keyed by its name "+
			"without the colon", failure, err))
	}
	if errors.Is(err, domain.ErrUnusedParameters) {
		return mcplib.NewToolResultError(fmt.Sprintf("%s: %v; use each one in the SQL as :name, or leave it out of "+
			"params", failure, err))
	}
	return mcplib.NewToolResultError(fmt.Sprintf("%s: %v", failure, err))
}

// reversalErrorResult returns the tool error for a failed undo, redo or revert: failure (e.g. "undo failed") and its
// cause, with how to confirm when it was refused for the data it loses.
func reversalErrorResult(failure string, err error) *mcplib.CallToolResult {
	if errors.Is(err, domain.ErrUnconfirmedDataLoss) {
		return dataLossErrorResult(failure, err)
	}
	return mcplib.NewToolResultError(fmt.Sprintf("%s: %v", failure, err))
}

// dataLossErrorResult returns the tool error for a change refused for the data it loses, telling the agent to ask the
// user before it confirms.
func dataLossErrorResult(failure string, err error) *mcplib.CallToolResult {
	return mcplib.NewToolResultError(fmt.Sprintf("%s: %v. Nothing was changed. Tell the user what would be lost, "+
		"and that they can export the bdb from the web app first; if they agree to lose it, call this tool again "+
		"with confirm_data_loss: true", failure, err))
}

// confirmDataLossOption declares the confirm_data_loss parameter of the tools that can drop a table or a column.
func confirmDataLossOption() mcplib.ToolOption {
	return mcplib.WithBoolean("confirm_data_loss",
		mcplib.Description("Accepts a drop that loses rows, or values of a column, for good. Leave it out at first: "+
			"set it to true only after this tool refused the drop, and the user agreed to lose what it names."))
}

// parseConfirmDataLoss reads confirm_data_loss from a tool's arguments, false when absent. A value that is not a
// boolean is an error: ignoring it would refuse the drop again without saying why.
func parseConfirmDataLoss(args map[string]any) (bool, error) {
	value, given := args["confirm_data_loss"]
	if !given || value == nil {
		return false, nil
	}
	confirmed, ok := value.(bool)
	if !ok {
		return false, fmt.Errorf("confirm_data_loss must be true or false, got %#v", value)
	}
	return confirmed, nil
}

// parseBdbID extracts and parses the bdb ID from the MCP tool request.
func parseBdbID(request mcplib.CallToolRequest) (uuid.UUID, error) {
	args := request.GetArguments()
	bdbIDStr, _ := args["bdb_id"].(string)
	if bdbIDStr == "" {
		return uuid.Nil, errors.New("bdb_id is required")
	}

	bdbID, err := uuid.Parse(bdbIDStr)
	if err != nil {
		return uuid.Nil, errors.New("invalid bdb_id")
	}

	return bdbID, nil
}

// conflictToolResult renders a refused undo / redo / revert as a tool error whose text is the JSON conflict payload,
// so an agent reads the reason, the blockers, and the resolution hints.
// A conflict is a normal outcome of the contract, not a failure of the tool, so it is not logged as an error.
func conflictToolResult(c *domain.ChangeConflict) *mcplib.CallToolResult {
	body, err := mcputil.MarshalToolResult(toChangeConflictResult(c))
	if err != nil {
		return mcplib.NewToolResultError(domain.ErrChangeConflict.Error())
	}
	return mcplib.NewToolResultError(string(body))
}

// marshalToJSON returns result as a JSON text tool result, or an error tool result when it cannot be marshaled.
func marshalToJSON(result any) (*mcplib.CallToolResult, error) {
	data, err := mcputil.MarshalToolResult(result)
	if err != nil {
		return mcplib.NewToolResultError(fmt.Sprintf("failed to marshal result: %v", err)), nil
	}
	return mcplib.NewToolResultText(string(data)), nil
}
