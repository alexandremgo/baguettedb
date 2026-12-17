package service

import (
	"context"
	"time"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/bdbs/domain"
	"github.com/alexandremgo/baguettedb/pkg/common/apptypes"
	"github.com/alexandremgo/baguettedb/pkg/common/authz"
)

// mockBdbRepo implements bdbRepository for unit tests.
type mockBdbRepo struct {
	bdb          *domain.Bdb
	member       *domain.Member
	err          error
	reorderedIDs []uuid.UUID
	gotMaxOwned  int
}

func (m *mockBdbRepo) CreateOwned(_ context.Context, _ *domain.Bdb, maxOwned int) error {
	m.gotMaxOwned = maxOwned
	return m.err
}
func (m *mockBdbRepo) FindByID(_ context.Context, _ uuid.UUID) (*domain.Bdb, error) {
	return m.bdb, m.err
}
func (m *mockBdbRepo) FindMember(_ context.Context, _, _ uuid.UUID) (*domain.Member, error) {
	return m.member, m.err
}
func (m *mockBdbRepo) Update(_ context.Context, _ *domain.Bdb) error { return m.err }
func (m *mockBdbRepo) SoftDelete(_ context.Context, _ uuid.UUID, _ time.Time) error {
	return m.err
}
func (m *mockBdbRepo) Restore(_ context.Context, _ uuid.UUID) error    { return m.err }
func (m *mockBdbRepo) HardDelete(_ context.Context, _ uuid.UUID) error { return m.err }
func (m *mockBdbRepo) ListPurgeable(_ context.Context, _ time.Time) ([]uuid.UUID, error) {
	return nil, m.err
}
func (m *mockBdbRepo) ListByUser(_ context.Context, _ uuid.UUID) ([]*domain.Bdb, error) {
	return nil, m.err
}
func (m *mockBdbRepo) ListOwnedIDsByUser(_ context.Context, _ uuid.UUID) ([]uuid.UUID, error) {
	return nil, m.err
}
func (m *mockBdbRepo) ReorderForUser(_ context.Context, _ uuid.UUID, ids []uuid.UUID) error {
	m.reorderedIDs = ids
	return m.err
}

func (m *mockBdbRepo) Favorite(context.Context, uuid.UUID, uuid.UUID, time.Time) error { return m.err }

func (m *mockBdbRepo) Unfavorite(context.Context, uuid.UUID, uuid.UUID) error { return m.err }

func (m *mockBdbRepo) RecordVisit(context.Context, uuid.UUID, uuid.UUID, time.Time) error {
	return m.err
}

type mockAuthApp struct{}

func (m *mockAuthApp) GetUserRoles(_ context.Context, _ uuid.UUID) ([]authz.Role, error) {
	return []authz.Role{"user"}, nil
}

func (m *mockAuthApp) GetUserProfiles(
	_ context.Context, userIDs []uuid.UUID,
) (map[uuid.UUID]*apptypes.UserProfile, error) {
	out := make(map[uuid.UUID]*apptypes.UserProfile, len(userIDs))
	for _, id := range userIDs {
		out[id] = &apptypes.UserProfile{Email: "test@test.com"}
	}
	return out, nil
}

// CreateDataAPIKey and the other Data API key methods do nothing, since these tests manage no keys.
func (m *mockAuthApp) CreateDataAPIKey(
	_ context.Context, _, _ uuid.UUID, _ string,
) (apptypes.CreatedDataAPIKey, error) {
	return apptypes.CreatedDataAPIKey{}, nil
}

func (m *mockAuthApp) ListDataAPIKeys(_ context.Context, _ uuid.UUID) ([]apptypes.DataAPIKey, error) {
	return nil, nil
}

func (m *mockAuthApp) RevokeDataAPIKey(_ context.Context, _, _ uuid.UUID) error { return nil }

func (m *mockAuthApp) RevokeDataAPIKeys(_ context.Context, _ uuid.UUID) error { return nil }

func (m *mockAuthApp) RevokeMemberDataAPIKeys(_ context.Context, _, _ uuid.UUID) error { return nil }

func (m *mockBdbRepo) CountActive(context.Context) (int64, error) {
	return 0, nil
}
