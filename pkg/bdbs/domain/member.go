package domain

import (
	"time"

	"github.com/google/uuid"

	"github.com/alexandremgo/baguettedb/pkg/common/authz"
)

// VisitInterval is the shortest gap between two recorded visits of a member to a bdb: a visit sooner than that after
// the last recorded one is skipped, so a web app reopening a bdb doesn't write on every page load.
const VisitInterval = time.Minute

// Member represents a user's membership in a bdb with a specific role.
//
// FavoritedAt is when the member starred the bdb as a favourite, nil when it isn't one. LastVisitedAt is when they last
// opened it in the web app, nil before the first visit. Both are the member's own and never shown to other members.
type Member struct {
	BdbID         uuid.UUID
	UserID        uuid.UUID
	Role          authz.BdbRole
	CreatedAt     time.Time
	UpdatedAt     time.Time
	FavoritedAt   *time.Time
	LastVisitedAt *time.Time
}

// VisitDue reports whether a visit at now should be recorded: always when none was recorded yet, and otherwise once at
// least VisitInterval has passed since the last one.
func (m *Member) VisitDue(now time.Time) bool {
	return m.LastVisitedAt == nil || now.Sub(*m.LastVisitedAt) >= VisitInterval
}

// DiffMembers compares the members storage holds for a bdb with the ones it wants, matching them by user. It returns
// the wanted members storage lacks (added), the wanted members storage holds with another role (changed, carrying the
// wanted role), and the stored members no longer wanted (removed). added and changed keep wanted's order, removed
// keeps stored's; a member found in both with the same role appears in none of them.
func DiffMembers(stored, wanted []Member) (added, changed, removed []Member) {
	storedRoles := make(map[uuid.UUID]authz.BdbRole, len(stored))
	for _, m := range stored {
		storedRoles[m.UserID] = m.Role
	}

	wantedUsers := make(map[uuid.UUID]struct{}, len(wanted))
	for _, m := range wanted {
		wantedUsers[m.UserID] = struct{}{}
		role, held := storedRoles[m.UserID]
		switch {
		case !held:
			added = append(added, m)
		case role != m.Role:
			changed = append(changed, m)
		}
	}

	for _, m := range stored {
		if _, ok := wantedUsers[m.UserID]; !ok {
			removed = append(removed, m)
		}
	}

	return added, changed, removed
}
