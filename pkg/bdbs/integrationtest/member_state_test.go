//go:build integration

package integrationtest

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"

	"github.com/alexandremgo/baguettedb/pkg/common/testutil"
)

// sendNoBody sends a request without a body to path and returns the response status.
func sendNoBody(t *testing.T, router chi.Router, method, path, token string) int {
	t.Helper()
	status, _ := testutil.DoRequest(t, router, method, path, token, nil)
	return status
}

// favoritePath returns the route that stars and unstars the bdb bdbID.
func favoritePath(bdbID string) string {
	return fmt.Sprintf("/api/bdbs/v1/bdbs/%s/favorite", bdbID)
}

// visitPath returns the route that records a visit to the bdb bdbID.
func visitPath(bdbID string) string {
	return fmt.Sprintf("/api/bdbs/v1/bdbs/%s/visit", bdbID)
}

// getBdb reads the bdb bdbID as the token's user and fails the test unless the read succeeds.
func getBdb(t *testing.T, router chi.Router, token, bdbID string) map[string]any {
	t.Helper()
	status, resp := testutil.DoRequest(t, router, http.MethodGet, "/api/bdbs/v1/bdbs/"+bdbID, token, nil)
	if status != http.StatusOK {
		t.Fatalf("getting bdb: status = %d, want %d: %v", status, http.StatusOK, resp)
	}
	return resp
}

// listedBdb returns the bdb bdbID as it appears in the token's user's list, failing the test when it is missing.
func listedBdb(t *testing.T, router chi.Router, token, bdbID string) map[string]any {
	t.Helper()
	status, resp := testutil.DoRequestList(t, router, http.MethodGet, "/api/bdbs/v1/bdbs", token, nil)
	if status != http.StatusOK {
		t.Fatalf("listing bdbs: status = %d, want %d", status, http.StatusOK)
	}
	for _, b := range resp {
		if b["id"] == bdbID {
			return b
		}
	}
	t.Fatalf("bdb %s missing from the list", bdbID)
	return nil
}

// TestFavoriteBdb_StarsAndUnstars checks that PUT stars a bdb, shown as my_favorited_at on the bdb and in the list,
// that starring it again keeps the time of the first star, and that DELETE removes the star.
func TestFavoriteBdb_StarsAndUnstars(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	token := userToken(t, seedUser(t, "fav-star@test.com"))
	_, bdb := createBdb(t, router, token, "Bread log", "")
	bdbID := bdb["id"].(string)

	if _, starred := getBdb(t, router, token, bdbID)["my_favorited_at"]; starred {
		t.Fatal("a new bdb is already starred")
	}

	if status := sendNoBody(t, router, http.MethodPut, favoritePath(bdbID), token); status != http.StatusNoContent {
		t.Fatalf("starring: status = %d, want %d", status, http.StatusNoContent)
	}
	first, ok := getBdb(t, router, token, bdbID)["my_favorited_at"].(string)
	if !ok || first == "" {
		t.Fatal("my_favorited_at missing after starring")
	}
	if got := listedBdb(t, router, token, bdbID)["my_favorited_at"]; got != first {
		t.Errorf("listed my_favorited_at = %v, want %v", got, first)
	}

	if status := sendNoBody(t, router, http.MethodPut, favoritePath(bdbID), token); status != http.StatusNoContent {
		t.Fatalf("starring again: status = %d, want %d", status, http.StatusNoContent)
	}
	if got := getBdb(t, router, token, bdbID)["my_favorited_at"]; got != first {
		t.Errorf("my_favorited_at after starring again = %v, want the first star's %v", got, first)
	}

	if status := sendNoBody(t, router, http.MethodDelete, favoritePath(bdbID), token); status != http.StatusNoContent {
		t.Fatalf("unstarring: status = %d, want %d", status, http.StatusNoContent)
	}
	if got, starred := getBdb(t, router, token, bdbID)["my_favorited_at"]; starred {
		t.Errorf("my_favorited_at after unstarring = %v, want it absent", got)
	}
	if status := sendNoBody(t, router, http.MethodDelete, favoritePath(bdbID), token); status != http.StatusNoContent {
		t.Errorf("unstarring a bdb without a star: status = %d, want %d", status, http.StatusNoContent)
	}
}

// TestFavoriteBdb_IsPersonal checks that a star belongs to the member who set it: another member, a viewer, neither
// sees it nor is refused a star of their own, and their star leaves the first member's untouched.
func TestFavoriteBdb_IsPersonal(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	ownerToken := userToken(t, seedUser(t, "fav-personal-owner@test.com"))
	viewerToken := userToken(t, seedUser(t, "fav-personal-viewer@test.com"))
	_, bdb := createBdb(t, router, ownerToken, "Market days", "")
	bdbID := bdb["id"].(string)
	joinBdbAs(t, router, ownerToken, viewerToken, bdbID, "viewer")

	sendNoBody(t, router, http.MethodPut, favoritePath(bdbID), ownerToken)
	ownerStar := getBdb(t, router, ownerToken, bdbID)["my_favorited_at"]

	if got, starred := getBdb(t, router, viewerToken, bdbID)["my_favorited_at"]; starred {
		t.Errorf("the viewer sees my_favorited_at = %v, the owner's star", got)
	}

	status := sendNoBody(t, router, http.MethodPut, favoritePath(bdbID), viewerToken)
	if status != http.StatusNoContent {
		t.Fatalf("viewer starring: status = %d, want %d", status, http.StatusNoContent)
	}
	if _, starred := getBdb(t, router, viewerToken, bdbID)["my_favorited_at"]; !starred {
		t.Error("the viewer's own star is missing")
	}

	sendNoBody(t, router, http.MethodDelete, favoritePath(bdbID), viewerToken)
	if got := getBdb(t, router, ownerToken, bdbID)["my_favorited_at"]; got != ownerStar {
		t.Errorf("owner's my_favorited_at after the viewer unstarred = %v, want %v", got, ownerStar)
	}
}

// TestFavoriteBdb_RefusesNonMembers checks that someone outside a bdb can neither star it nor record a visit to it.
func TestFavoriteBdb_RefusesNonMembers(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	ownerToken := userToken(t, seedUser(t, "fav-outsider-owner@test.com"))
	outsiderToken := userToken(t, seedUser(t, "fav-outsider@test.com"))
	_, bdb := createBdb(t, router, ownerToken, "Oven maintenance", "")
	bdbID := bdb["id"].(string)

	status := sendNoBody(t, router, http.MethodPut, favoritePath(bdbID), outsiderToken)
	if status != http.StatusForbidden {
		t.Errorf("outsider starring: status = %d, want %d", status, http.StatusForbidden)
	}
	status = sendNoBody(t, router, http.MethodPost, visitPath(bdbID), outsiderToken)
	if status != http.StatusForbidden {
		t.Errorf("outsider visiting: status = %d, want %d", status, http.StatusForbidden)
	}
}

// TestFavoriteBdb_GoesWithTheMembership checks that a member's star and last visit go when they leave: invited back,
// they start with neither.
func TestFavoriteBdb_GoesWithTheMembership(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	ownerToken := userToken(t, seedUser(t, "fav-leave-owner@test.com"))
	guestID := seedUser(t, "fav-leave-guest@test.com")
	guestToken := userToken(t, guestID)
	_, bdb := createBdb(t, router, ownerToken, "Supplier contacts", "")
	bdbID := bdb["id"].(string)
	joinBdb(t, router, ownerToken, guestToken, bdbID)

	sendNoBody(t, router, http.MethodPut, favoritePath(bdbID), guestToken)
	sendNoBody(t, router, http.MethodPost, visitPath(bdbID), guestToken)

	if status := sendNoBody(t, router, http.MethodDelete,
		fmt.Sprintf("/api/bdbs/v1/bdbs/%s/members/%s", bdbID, guestID), ownerToken); status != http.StatusOK {
		t.Fatalf("removing the guest: status = %d, want %d", status, http.StatusOK)
	}
	joinBdb(t, router, ownerToken, guestToken, bdbID)

	rejoined := getBdb(t, router, guestToken, bdbID)
	for _, field := range []string{"my_favorited_at", "my_last_visited_at"} {
		if got, set := rejoined[field]; set {
			t.Errorf("%s after leaving and rejoining = %v, want it absent", field, got)
		}
	}
}

// TestRecordBdbVisit_SetsTheLastVisit checks that POST visit answers 204 and shows as my_last_visited_at on the bdb
// and in the list.
func TestRecordBdbVisit_SetsTheLastVisit(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	token := userToken(t, seedUser(t, "visit@test.com"))
	_, bdb := createBdb(t, router, token, "Recipes", "")
	bdbID := bdb["id"].(string)

	if _, visited := getBdb(t, router, token, bdbID)["my_last_visited_at"]; visited {
		t.Fatal("a new bdb already has a last visit")
	}

	if status := sendNoBody(t, router, http.MethodPost, visitPath(bdbID), token); status != http.StatusNoContent {
		t.Fatalf("visiting: status = %d, want %d", status, http.StatusNoContent)
	}
	visit, ok := getBdb(t, router, token, bdbID)["my_last_visited_at"].(string)
	if !ok || visit == "" {
		t.Fatal("my_last_visited_at missing after a visit")
	}
	if got := listedBdb(t, router, token, bdbID)["my_last_visited_at"]; got != visit {
		t.Errorf("listed my_last_visited_at = %v, want %v", got, visit)
	}
}

// TestFavoriteBdb_MovesToTheTop checks that starring a bdb moves it to the top of the caller's order, so it leads
// their favourites, and that starring a bdb already starred leaves the order the caller arranged since.
func TestFavoriteBdb_MovesToTheTop(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	token := userToken(t, seedUser(t, "fav-top@test.com"))
	_, first := createBdb(t, router, token, "Bread log", "")
	_, second := createBdb(t, router, token, "Market days", "")
	_, third := createBdb(t, router, token, "Recipes", "")
	assertOrder(t, listedNames(t, router, token), "Recipes", "Market days", "Bread log")

	sendNoBody(t, router, http.MethodPut, favoritePath(first["id"].(string)), token)
	assertOrder(t, listedNames(t, router, token), "Bread log", "Recipes", "Market days")

	reorder(t, router, token, third["id"].(string), first["id"].(string), second["id"].(string))
	sendNoBody(t, router, http.MethodPut, favoritePath(first["id"].(string)), token)
	assertOrder(t, listedNames(t, router, token), "Recipes", "Bread log", "Market days")
}

// TestRecordBdbVisit_SkipsOneTooSoon checks that a second visit right after the first answers 204 like any other, and
// keeps the time of the first.
func TestRecordBdbVisit_SkipsOneTooSoon(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	token := userToken(t, seedUser(t, "visit-twice@test.com"))
	_, bdb := createBdb(t, router, token, "Oven log", "")
	bdbID := bdb["id"].(string)

	sendNoBody(t, router, http.MethodPost, visitPath(bdbID), token)
	first, ok := getBdb(t, router, token, bdbID)["my_last_visited_at"].(string)
	if !ok || first == "" {
		t.Fatal("my_last_visited_at missing after a visit")
	}

	if status := sendNoBody(t, router, http.MethodPost, visitPath(bdbID), token); status != http.StatusNoContent {
		t.Fatalf("visiting again: status = %d, want %d", status, http.StatusNoContent)
	}
	if got := getBdb(t, router, token, bdbID)["my_last_visited_at"]; got != first {
		t.Errorf("my_last_visited_at after a second visit = %v, want the first visit's %v", got, first)
	}
}

// TestMemberState_HiddenFromOtherMembers checks that a member's star and last visit show to nobody else: neither as the
// other member's own, nor on the entries of the bdb's member list.
func TestMemberState_HiddenFromOtherMembers(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	ownerToken := userToken(t, seedUser(t, "state-owner@test.com"))
	guestToken := userToken(t, seedUser(t, "state-guest@test.com"))
	_, bdb := createBdb(t, router, ownerToken, "Delivery rounds", "")
	bdbID := bdb["id"].(string)
	joinBdb(t, router, ownerToken, guestToken, bdbID)

	sendNoBody(t, router, http.MethodPut, favoritePath(bdbID), ownerToken)
	sendNoBody(t, router, http.MethodPost, visitPath(bdbID), ownerToken)

	seen := getBdb(t, router, guestToken, bdbID)
	for _, field := range []string{"my_favorited_at", "my_last_visited_at"} {
		if got, set := seen[field]; set {
			t.Errorf("the guest sees %s = %v, the owner's", field, got)
		}
	}
	members := seen["members"].([]any)
	if len(members) != 2 {
		t.Fatalf("members = %d, want 2", len(members))
	}
	for _, m := range members {
		for field := range m.(map[string]any) {
			if strings.Contains(field, "favorited") || strings.Contains(field, "visited") {
				t.Errorf("a member entry carries %s", field)
			}
		}
	}
}

// TestMemberState_SoftDeletedBdb checks that once a bdb is deleted, only its owner, who can still read it, stars it or
// records a visit to it.
func TestMemberState_SoftDeletedBdb(t *testing.T) {
	truncateAll(t)
	router := setupRouter(t)
	ownerToken, viewerToken, bdbID := softDeleteWithEditor(t, router)

	requests := []struct{ method, path string }{
		{http.MethodPut, favoritePath(bdbID)},
		{http.MethodDelete, favoritePath(bdbID)},
		{http.MethodPost, visitPath(bdbID)},
	}
	for _, r := range requests {
		if status := sendNoBody(t, router, r.method, r.path, viewerToken); status != http.StatusForbidden {
			t.Errorf("viewer, %s %s: status = %d, want %d", r.method, r.path, status, http.StatusForbidden)
		}
		if status := sendNoBody(t, router, r.method, r.path, ownerToken); status != http.StatusNoContent {
			t.Errorf("owner, %s %s: status = %d, want %d", r.method, r.path, status, http.StatusNoContent)
		}
	}
}
