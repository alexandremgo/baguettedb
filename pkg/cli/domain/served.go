package domain

// ServedInstance is a bdb serve running on a data directory: the URL it is reached at, the address of its web app,
// empty when it has none, and its process.
type ServedInstance struct {
	URL    string
	AppURL string
	PID    int
}
