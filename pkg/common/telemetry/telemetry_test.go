package telemetry_test

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	collectormetrics "go.opentelemetry.io/proto/otlp/collector/metrics/v1"
	collectortrace "go.opentelemetry.io/proto/otlp/collector/trace/v1"
	"google.golang.org/grpc"

	"github.com/alexandremgo/baguettedb/pkg/common/config"
	"github.com/alexandremgo/baguettedb/pkg/common/telemetry"
)

// traceCollector is a fake OTLP server for traces. It saves every request it receives.
type traceCollector struct {
	collectortrace.UnimplementedTraceServiceServer

	mu       sync.Mutex
	requests []*collectortrace.ExportTraceServiceRequest
}

// Export saves the request and returns an empty response.
func (c *traceCollector) Export(
	_ context.Context, req *collectortrace.ExportTraceServiceRequest,
) (*collectortrace.ExportTraceServiceResponse, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.requests = append(c.requests, req)
	return &collectortrace.ExportTraceServiceResponse{}, nil
}

// metricsCollector is a fake OTLP server for metrics. It ignores what it receives.
type metricsCollector struct {
	collectormetrics.UnimplementedMetricsServiceServer
}

// Export returns an empty response.
func (metricsCollector) Export(
	context.Context, *collectormetrics.ExportMetricsServiceRequest,
) (*collectormetrics.ExportMetricsServiceResponse, error) {
	return &collectormetrics.ExportMetricsServiceResponse{}, nil
}

// startCollector starts a fake OTLP server on a local port and stops it when the test ends.
//
// It returns the traces collector and the address of the server.
func startCollector(t *testing.T) (*traceCollector, string) {
	t.Helper()
	var lc net.ListenConfig
	listener, err := lc.Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listening: %v", err)
	}
	traces := &traceCollector{}
	server := grpc.NewServer()
	collectortrace.RegisterTraceServiceServer(server, traces)
	collectormetrics.RegisterMetricsServiceServer(server, metricsCollector{})
	go func() { _ = server.Serve(listener) }()
	t.Cleanup(server.Stop)
	return traces, listener.Addr().String()
}

// TestInit_SendsNoURLQuery checks that the query of a URL is not sent to the collector.
//
// It makes one HTTP call with a secret in the query. Both the client and the server create a span for this call. The
// collector must receive the two spans, with the path of the URL but without the secret.
func TestInit_SendsNoURLQuery(t *testing.T) {
	collector, endpoint := startCollector(t)
	shutdown, err := telemetry.Init(t.Context(), "bakery", config.Config{
		OtelEnabled: true, OtelEndpoint: endpoint, OtelInsecure: true, OtelEnvironment: "test",
	})
	if err != nil {
		t.Fatalf("Init() error = %v", err)
	}

	handler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	server := httptest.NewServer(otelhttp.NewMiddleware("bakery")(handler))
	defer server.Close()
	client := http.Client{Transport: otelhttp.NewTransport(http.DefaultTransport)}
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, server.URL+"/orders?code=rye-secret", nil)
	if err != nil {
		t.Fatalf("building the request: %v", err)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("calling the server: %v", err)
	}
	_, _ = io.Copy(io.Discard, resp.Body)
	_ = resp.Body.Close()

	if err := shutdown(t.Context()); err != nil {
		t.Fatalf("shutdown() error = %v", err)
	}

	collector.mu.Lock()
	defer collector.mu.Unlock()
	var spans int
	var sent strings.Builder
	for _, export := range collector.requests {
		sent.WriteString(export.String())
		for _, resourceSpans := range export.GetResourceSpans() {
			for _, scopeSpans := range resourceSpans.GetScopeSpans() {
				spans += len(scopeSpans.GetSpans())
			}
		}
	}
	if spans != 2 {
		t.Fatalf("spans sent = %d, want 2, the client's and the server's", spans)
	}
	if !strings.Contains(sent.String(), server.URL+"/orders") {
		t.Errorf("the URL called is missing from what was sent:\n%s", sent.String())
	}
	if strings.Contains(sent.String(), "rye-secret") {
		t.Errorf("the URL's query was sent:\n%s", sent.String())
	}
}
