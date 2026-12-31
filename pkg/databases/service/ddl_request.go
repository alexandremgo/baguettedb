package service

import (
	"context"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"

	"github.com/alexandremgo/baguettedb/pkg/databases/domain"
)

// executeDDLRequest runs a request of N>=1 user DDL statements through the DDL pipeline inside one transaction —
// pre-image capture, execution, _change_log and _change_snapshots writes, trigger regeneration, and the batch close
// that pushes the batch onto the caller's undo stack and clears the caller's redo stack — then the post-commit
// housekeeping.
//
// The transaction opens in tenant mode: the user's statements are prepared under the authorizer a second time, at
// execution, so one whose meaning changed since classification is still refused; the pipeline's own reads and
// writes on platform tables go through ExecInternal.
//
// The returned losses have one entry per drop that removed more rows than an undo restores. Without confirmDataLoss,
// such a request is rolled back whole and returns them as a *domain.DataLossError.
func (s *QueryService) executeDDLRequest(
	ctx context.Context,
	databaseID string,
	userID uuid.UUID,
	stmts []domain.ClassifiedStatement,
	confirmDataLoss bool,
) (*domain.QueryResult, []domain.DataLoss, error) {
	ctx, span := tracer.Start(ctx, "QueryService.executeDDLRequest",
		trace.WithAttributes(
			attribute.String("database_id", databaseID),
			attribute.String("user.id", userID.String()),
			attribute.Int("stmt.count", len(stmts)),
		),
	)
	defer span.End()

	batchID := uuid.NewString()
	var result *domain.QueryResult
	var losses []domain.DataLoss
	err := s.executor.WithTx(ctx, databaseID, false, func(ctx context.Context, tx Tx) error {
		units, err := s.userDDLUnits(tx, stmts)
		if err != nil {
			return err
		}
		result, losses, err = s.executeDDLRequestInTx(ctx, tx, userID, units, batchID,
			domain.ChangeOriginChange, undoStackPushAndRedoClearStmts(batchID, userID))
		if err == nil && len(losses) > 0 && !confirmDataLoss {
			return &domain.DataLossError{Losses: losses}
		}
		return err
	})
	if err != nil {
		return nil, nil, err
	}

	// The transaction has committed: a request budget firing right after it must not drop the retention sweep or the
	// size refresh.
	postCommitCtx := context.WithoutCancel(ctx)
	s.cleanupStack(postCommitCtx, databaseID, domain.UndoStackTable, userID)
	s.dbSvc.RefreshStoredSize(postCommitCtx, databaseID)
	s.logDataLosses(databaseID, batchID, losses)
	return result, losses, nil
}

// executeDDLRequestInTx runs a DDL batch inside the transaction tx: the units in order, then the batch close. The
// batch is recorded under batchID with origin; stackStmts are the caller's stack moves and run last, so a failure
// anywhere rolls the whole batch back.
//
// ChangeOriginChange marks fresh user DDL, the only origin the admission checks gate — the identifier rules on the
// names an ALTER introduces and on the columns of a fresh CREATE. Computed statements may legitimately carry names
// admitted before those rules existed and must keep working.
func (s *QueryService) executeDDLRequestInTx(
	ctx context.Context,
	tx Tx,
	userID uuid.UUID,
	units []domain.DDLUnit,
	batchID string,
	origin string,
	stackStmts []domain.SQLStatement,
) (*domain.QueryResult, []domain.DataLoss, error) {
	result, losses, err := s.runDDLUnitsInTx(ctx, tx, userID, units, batchID, origin)
	if err != nil {
		return nil, nil, err
	}
	if err := closeChangeBatchInTx(ctx, tx, userID, batchID, origin, stackStmts); err != nil {
		return nil, nil, err
	}
	return result, losses, nil
}

// logDataLosses logs each of the losses accepted with a batch.
func (s *QueryService) logDataLosses(databaseID, batchID string, losses []domain.DataLoss) {
	for _, l := range losses {
		s.dbSvc.logger.Info().
			Str("database_id", databaseID).
			Str("batch_id", batchID).
			Int("rows", l.Rows).
			Int("saved_rows", l.Saved).
			Msg("a confirmed drop removed more rows than can be restored")
	}
}

// runDDLUnitsInTx performs units in order inside tx and records each one under batchID with origin: the pre-image is
// captured (snapshot + metadata), the unit's statements run, the _change_log DDL row is written, and the optional
// _change_snapshots row is written for destructive shapes. Per-table change-log triggers are regenerated once at the
// end for every table whose shape changed.
//
// The result has the batch ID and no row count. SQLite only counts the rows of inserts, updates and deletes: after a
// schema change, it still gives the count of the last write.
//
// The losses have one entry for each drop that removed more rows than it saved.
func (s *QueryService) runDDLUnitsInTx(
	ctx context.Context,
	tx Tx,
	userID uuid.UUID,
	units []domain.DDLUnit,
	batchID string,
	origin string,
) (*domain.QueryResult, []domain.DataLoss, error) {
	if err := rejectRenameToInMultiStmt(units); err != nil {
		return nil, nil, err
	}

	fresh := origin == domain.ChangeOriginChange
	if fresh {
		for i, unit := range units {
			if unit.Shape.DDLType != domain.DDLAlterTable {
				continue
			}
			if err := validateAlterAdmission(unit.Alter); err != nil {
				if len(units) > 1 {
					return nil, nil, fmt.Errorf("statement %d: %w", i+1, err)
				}
				return nil, nil, err
			}
		}
	}

	span := trace.SpanFromContext(ctx)
	span.SetAttributes(attribute.String("batch_id", batchID))

	tablesToRegen := map[string]struct{}{}
	dropped := map[string]struct{}{}
	var losses []domain.DataLoss

	for i, unit := range units {
		if unit.Shape.DDLType == domain.DDLAlterTable {
			named, err := withRealNamesInTx(ctx, tx, unit)
			if err != nil {
				return nil, nil, fmt.Errorf("statement %d: %w", i+1, err)
			}
			unit = named
		}

		// A fresh trigger that writes a regular table skips undo and redo replays, which write its rows back
		// themselves. Checked here rather than up front so a virtual table an earlier statement created counts.
		if fresh && unit.Shape.DDLType == domain.DDLCreateTrigger {
			guarded, err := guardTriggerUnitInTx(ctx, tx, unit)
			if err != nil {
				if len(units) > 1 {
					return nil, nil, fmt.Errorf("statement %d: %w", i+1, err)
				}
				return nil, nil, err
			}
			unit = guarded
		}

		// 1. Capture pre-image (snapshot + metadata) before mutating state. Domain capture builders are pure;
		//    service code issues the SQL reads.
		snap, alterMeta, err := s.captureDDLPreImage(ctx, tx, unit.Shape, unit.Alter)
		if err != nil {
			return nil, nil, fmt.Errorf("statement %d: capture: %w", i+1, err)
		}

		// 2. Perform the unit with the support work its recorded shape calls for (pre-drop triggers for ALTER,
		//    skill cascades for DROP / RENAME, regen tracking for CREATE).
		if err := s.runDDLUnit(ctx, tx, i, unit, tablesToRegen, dropped); err != nil {
			return nil, nil, err
		}

		// Column names aren't visible at prepare time, so a fresh CREATE's columns are validated from the engine's
		// post-execute schema; a violation rolls back the whole request and the table never becomes visible.
		if fresh && unit.Shape.DDLType == domain.DDLCreateTable {
			if err := validateCreatedColumnsInTx(ctx, tx, unit.Shape); err != nil {
				if len(units) > 1 {
					return nil, nil, fmt.Errorf("statement %d: %w", i+1, err)
				}
				return nil, nil, err
			}
		}

		// 3. Write the _change_log DDL row with the shared batch_id.
		changeLogID, err := insertChangeLogDDL(ctx, tx, batchID, userID, unit.Shape, unit.Alter, alterMeta, origin)
		if err != nil {
			return nil, nil, fmt.Errorf("statement %d: %w", i+1, err)
		}

		// 4. Write the _change_snapshots sidecar row for destructive subtypes that captured pre-image data.
		if snap != nil {
			if err := insertChangeSnapshot(ctx, tx, changeLogID, *snap); err != nil {
				return nil, nil, fmt.Errorf("statement %d: %w", i+1, err)
			}
			if snap.Truncated {
				losses = append(losses, domain.DataLoss{
					Table:  unit.Shape.Tables[0],
					Column: unit.Alter.ColumnName,
					Rows:   snap.RowCountTotal,
					Saved:  len(snap.RowPayload),
				})
			}
		}
	}

	// 5. Deferred trigger regeneration: replace per-table _change_log triggers from the post-DDL pragma_table_info
	//    column list.
	for table := range tablesToRegen {
		if _, isDropped := dropped[table]; isDropped {
			continue
		}
		if err := regenChangeLogTriggersInTx(ctx, tx, table); err != nil {
			return nil, nil, fmt.Errorf("regenerating triggers for %q: %w", table, err)
		}
	}

	span.SetAttributes(attribute.Int("snapshot.truncated_count", len(losses)))
	return &domain.QueryResult{BatchID: batchID, DataLoss: losses}, losses, nil
}

// closeChangeBatchInTx ends a change batch inside tx: it stamps batchID and origin on every __pending__ DML row the
// batch's triggers wrote — rows a foreign-key action or a user trigger produced while the batch ran — then applies
// the caller's stack statements. Both are atomic with the batch: a failure rolls the whole batch back.
func closeChangeBatchInTx(
	ctx context.Context, tx Tx, userID uuid.UUID, batchID, origin string, stackStmts []domain.SQLStatement,
) error {
	correction := changeLogCorrectionStmt(userID, batchID, origin)
	if _, err := tx.ExecInternal(ctx, correction.SQL, correction.Args); err != nil {
		return fmt.Errorf("change log correction: %w", err)
	}
	for _, st := range stackStmts {
		if _, err := tx.ExecInternal(ctx, st.SQL, st.Args); err != nil {
			return fmt.Errorf("stack update: %w", err)
		}
	}
	return nil
}

// guardTriggerUnitInTx returns unit, a user CREATE TRIGGER, with domain.ReplayingGuard added to its WHEN when its
// body writes a regular table, judged against the virtual tables the schema holds at this point of the transaction.
// A body writing both a regular and a virtual table returns domain.ErrMixedTrigger.
func guardTriggerUnitInTx(ctx context.Context, tx Tx, unit domain.DDLUnit) (domain.DDLUnit, error) {
	if len(unit.Exec) != 1 || unit.Exec[0].SQL != unit.Shape.SQL {
		return unit, nil
	}
	isVirtual, err := virtualTablesInTx(ctx, tx)
	if err != nil {
		return unit, err
	}
	guarded, err := domain.GuardTrigger(unit.Shape.SQL, isVirtual)
	if err != nil {
		return unit, err
	}
	unit.Shape.SQL = guarded
	unit.Exec = []domain.SQLStatement{{SQL: guarded}}
	return unit, nil
}

// virtualTablesInTx returns a function reporting whether a table name, in any case, names one of the virtual tables
// the schema holds at this point of the transaction.
func virtualTablesInTx(ctx context.Context, tx Tx) (func(name string) bool, error) {
	res, err := tx.ExecInternal(ctx,
		"SELECT lower(name) FROM sqlite_master WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL TABLE%'", nil)
	if err != nil {
		return nil, fmt.Errorf("listing virtual tables: %w", err)
	}
	virtual := make(map[string]struct{}, len(res.Rows))
	for _, row := range res.Rows {
		virtual[row[0].String()] = struct{}{}
	}
	return func(name string) bool {
		_, ok := virtual[strings.ToLower(name)]
		return ok
	}, nil
}

// withRealNamesInTx returns the ALTER TABLE unit with the real names of its table and column, as the schema has them.
//
// SQLite ignores the case of names: ALTER TABLE LOAVES changes the table loaves. The change log does not, so it must
// record loaves.
//
// When the schema has no such table or column, the name stays as the user wrote it.
func withRealNamesInTx(ctx context.Context, tx Tx, unit domain.DDLUnit) (domain.DDLUnit, error) {
	table, err := realNameInTx(ctx, tx, unit.Alter.TableName,
		"SELECT name FROM sqlite_master WHERE type = 'table' AND name = ? COLLATE NOCASE")
	if err != nil {
		return unit, err
	}
	unit.Alter.TableName = table
	unit.Shape.Tables = []string{table}
	if unit.Alter.Subtype == domain.AlterTableAddColumn || unit.Alter.ColumnName == "" {
		return unit, nil
	}
	unit.Alter.ColumnName, err = realNameInTx(ctx, tx, unit.Alter.ColumnName,
		"SELECT name FROM pragma_table_info(?2) WHERE name = ?1 COLLATE NOCASE", table)
	return unit, err
}

// realNameInTx runs query to find the real name of name, and returns it. It returns name when the query finds nothing.
//
// query gets name as its first parameter, and args as the next ones.
func realNameInTx(ctx context.Context, tx Tx, name, query string, args ...string) (string, error) {
	values := []domain.TypedValue{domain.TextValue(name)}
	for _, arg := range args {
		values = append(values, domain.TextValue(arg))
	}
	r, err := tx.ExecInternal(ctx, query, values)
	if err != nil {
		return "", fmt.Errorf("reading the name of %q: %w", name, err)
	}
	if len(r.Rows) == 0 {
		return name, nil
	}
	return r.Rows[0][0].String(), nil
}

// userDDLUnits wraps classified user statements as units that execute themselves, parsing each ALTER TABLE against
// the schema h resolves.
func (s *QueryService) userDDLUnits(h ParseHandle, stmts []domain.ClassifiedStatement) ([]domain.DDLUnit, error) {
	units := make([]domain.DDLUnit, 0, len(stmts))
	for i, stmt := range stmts {
		var alter domain.AlterTableInfo
		if stmt.DDLType == domain.DDLAlterTable {
			parsed, err := s.classifier.ClassifyAlterTable(h, stmt.SQL)
			if err != nil {
				return nil, fmt.Errorf("%w: statement %d: %w", domain.ErrUnsupportedStatement, i+1, err)
			}
			alter = parsed
		}
		units = append(units, domain.UserDDLUnit(stmt, alter))
	}
	return units, nil
}

// validateAlterAdmission checks the identifier rule on the names an ALTER TABLE statement introduces: the
// new table name on RENAME TO, and the new column name on ADD COLUMN / RENAME COLUMN.
//
// Existing names are deliberately not validated, so a pre-existing non-conforming column can still be
// renamed to a conforming name or dropped.
func validateAlterAdmission(info domain.AlterTableInfo) error {
	switch info.Subtype {
	case domain.AlterTableRenameTo:
		return domain.ValidateIdentifier(info.NewTableName)
	case domain.AlterTableAddColumn:
		return domain.ValidateIdentifier(info.ColumnName)
	case domain.AlterTableRenameColumn:
		return domain.ValidateIdentifier(info.NewColumnName)
	}
	return nil
}

// validateCreatedColumnsInTx checks the identifier rule on every column of a just-created table (or virtual
// table) by reading the engine's post-execute schema inside the open transaction.
func validateCreatedColumnsInTx(ctx context.Context, tx Tx, stmt domain.ClassifiedStatement) error {
	if len(stmt.Tables) == 0 {
		return nil
	}
	args := []domain.TypedValue{domain.TextValue(stmt.Tables[0])}
	r, err := tx.ExecInternal(ctx, "SELECT name FROM pragma_table_info(?)", args)
	if err != nil {
		return fmt.Errorf("read table_info: %w", err)
	}
	for _, row := range r.Rows {
		if len(row) == 0 {
			continue
		}
		name, _ := row[0].Value.(string)
		if err := domain.ValidateIdentifier(name); err != nil {
			return fmt.Errorf("invalid column name: %w", err)
		}
	}
	return nil
}

// rejectRenameToInMultiStmt enforces the documented limitation that ALTER TABLE RENAME TO must be a single-statement
// request: tracking the new name across multiple statements would complicate the regen set.
func rejectRenameToInMultiStmt(units []domain.DDLUnit) error {
	if len(units) <= 1 {
		return nil
	}
	for i, unit := range units {
		if unit.Shape.DDLType == domain.DDLAlterTable && unit.Alter.Subtype == domain.AlterTableRenameTo {
			return fmt.Errorf("%w: ALTER TABLE RENAME TO is not supported in multi-statement DDL (statement %d); "+
				"submit it as a single-statement request", domain.ErrUnsupportedStatement, i+1)
		}
	}
	return nil
}

// runDDLUnit performs one unit inside the open transaction with the support work its recorded shape calls for: the
// per-table _change_log triggers are dropped before an ALTER, _skill_targets cascade on DROP TABLE / RENAME TO, and
// the tables whose shape changed are tracked in tablesToRegen / dropped.
func (s *QueryService) runDDLUnit(
	ctx context.Context,
	tx Tx,
	stmtIdx int,
	unit domain.DDLUnit,
	tablesToRegen map[string]struct{},
	dropped map[string]struct{},
) error {
	objectName := ""
	if len(unit.Shape.Tables) > 0 {
		objectName = unit.Shape.Tables[0]
	}
	// The unit's own statements run on Exec: a user's DDL stays under the authorizer, and a computed inverse unit
	// runs inside an internal transaction where Exec already bypasses it.
	execAll := func() error {
		for _, st := range unit.Exec {
			if _, e := tx.Exec(ctx, st.SQL, st.Args); e != nil {
				return fmt.Errorf("statement %d: %w", stmtIdx+1, explainExecError(e))
			}
		}
		return nil
	}

	switch unit.Shape.DDLType {
	case domain.DDLAlterTable:
		if objectName == "" {
			return fmt.Errorf("statement %d: ALTER TABLE missing target", stmtIdx+1)
		}
		// Pre-drop the per-table _change_log triggers so the ALTER
		// doesn't fail trigger validation against a stale NEW/OLD
		// column reference.
		for _, drop := range dropTriggerSet(objectName) {
			if _, e := tx.ExecInternal(ctx, drop, nil); e != nil {
				return fmt.Errorf("statement %d: dropping pre-ALTER triggers: %w", stmtIdx+1, e)
			}
		}
		if e := execAll(); e != nil {
			return e
		}
		if unit.Alter.Subtype == domain.AlterTableRenameTo && unit.Alter.NewTableName != "" {
			cascade := CascadeStatementOnTableRenamed(objectName, unit.Alter.NewTableName)
			if _, ce := tx.ExecInternal(ctx, cascade.SQL, cascade.Args); ce != nil {
				return fmt.Errorf("statement %d: _skill_targets rename cascade: %w", stmtIdx+1, ce)
			}
			delete(tablesToRegen, objectName)
			tablesToRegen[unit.Alter.NewTableName] = struct{}{}
		} else {
			tablesToRegen[objectName] = struct{}{}
		}
		return nil

	case domain.DDLDropTable:
		if e := execAll(); e != nil {
			return e
		}
		if objectName != "" {
			cascade := CascadeStatementOnTableDropped(objectName)
			if _, ce := tx.ExecInternal(ctx, cascade.SQL, cascade.Args); ce != nil {
				return fmt.Errorf("statement %d: _skill_targets cascade: %w", stmtIdx+1, ce)
			}
			dropped[objectName] = struct{}{}
			delete(tablesToRegen, objectName)
		}
		return nil

	case domain.DDLCreateTable:
		if e := execAll(); e != nil {
			return e
		}
		if objectName != "" {
			tablesToRegen[objectName] = struct{}{}
		}
		return nil

	default:
		// CREATE/DROP INDEX, CREATE/DROP TRIGGER, CREATE/DROP VIEW.
		return execAll()
	}
}

// dropTriggerSet returns the DROP TRIGGER IF EXISTS statements for the
// per-table _change_log triggers.
func dropTriggerSet(tableName string) []string {
	drop1, drop2, drop3 := domain.GenerateDropChangeLogTriggers(tableName)
	return []string{drop1, drop2, drop3}
}

// regenChangeLogTriggersInTx drops and recreates the per-table
// _change_log triggers using the current pragma_table_info column list.
// In-transaction counterpart to regenChangeLogTriggersForTable in the
// post-migration hook (which uses the database-level executor).
//
// Virtual tables are exempt: SQLite forbids CREATE TRIGGER on a virtual table, and writes via the module's xUpdate
// bypass the trigger mechanism anyway.
func regenChangeLogTriggersInTx(ctx context.Context, tx Tx, tableName string) error {
	virtual, err := isVirtualTableInTx(ctx, tx, tableName)
	if err != nil {
		return fmt.Errorf("classify table kind: %w", err)
	}
	if virtual {
		return nil
	}
	for _, drop := range dropTriggerSet(tableName) {
		if _, e := tx.ExecInternal(ctx, drop, nil); e != nil {
			return fmt.Errorf("drop trigger: %w", e)
		}
	}
	pragmaSQL := fmt.Sprintf("PRAGMA table_info(%s)", domain.QuoteIdentifier(tableName))
	r, err := tx.ExecInternal(ctx, pragmaSQL, nil)
	if err != nil {
		return fmt.Errorf("read table_info: %w", err)
	}
	cols := pragmaResultToTriggerColumns(r)
	if len(cols) == 0 {
		// Table doesn't exist (dropped earlier in the same request) or
		// has no columns; nothing to regenerate.
		return nil
	}
	insertTrigger, updateTrigger, deleteTrigger := domain.GenerateChangeLogTriggers(tableName, cols)
	for _, triggerSQL := range []string{insertTrigger, updateTrigger, deleteTrigger} {
		if _, e := tx.ExecInternal(ctx, triggerSQL, nil); e != nil {
			return fmt.Errorf("create trigger: %w", e)
		}
	}
	return nil
}

// isVirtualTableInTx is isVirtualTable through the open transaction.
func isVirtualTableInTx(ctx context.Context, tx Tx, tableName string) (bool, error) {
	return isVirtualTable(ctx, txQueryExecutor{tx}, "", tableName)
}

// ExecuteDDLRequestForTesting exposes executeDDLRequest, with data losses confirmed, for integration tests that need
// direct access to the losses it returns.
func (s *QueryService) ExecuteDDLRequestForTesting(
	ctx context.Context,
	databaseID string,
	userID uuid.UUID,
	stmts []domain.ClassifiedStatement,
) (*domain.QueryResult, []domain.DataLoss, error) {
	return s.executeDDLRequest(ctx, databaseID, userID, stmts, true)
}
