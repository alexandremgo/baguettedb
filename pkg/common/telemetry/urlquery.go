package telemetry

import (
	"context"
	"strings"

	"go.opentelemetry.io/otel/attribute"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.39.0"
)

// queryFreeExporter removes the query from the URLs in each span, then sends the spans with the exporter it wraps.
//
// The query is the part of a URL after the "?". It can contain a secret, like a sign-in code, or personal data, like an
// email address typed in a search.
type queryFreeExporter struct {
	sdktrace.SpanExporter
}

// ExportSpans removes the query from the URLs in spans and sends them.
func (e queryFreeExporter) ExportSpans(ctx context.Context, spans []sdktrace.ReadOnlySpan) error {
	queryFree := make([]sdktrace.ReadOnlySpan, len(spans))
	for i, span := range spans {
		queryFree[i] = queryFreeSpan{span}
	}
	return e.SpanExporter.ExportSpans(ctx, queryFree)
}

// queryFreeSpan is a span with no URL query in its attributes.
type queryFreeSpan struct {
	sdktrace.ReadOnlySpan
}

// Attributes returns the attributes of the span, with two changes:
//   - url.query is removed
//   - url.full keeps only the part before the "?"
func (s queryFreeSpan) Attributes() []attribute.KeyValue {
	attrs := s.ReadOnlySpan.Attributes()
	kept := make([]attribute.KeyValue, 0, len(attrs))
	for _, attr := range attrs {
		switch attr.Key {
		case semconv.URLQueryKey:
			continue
		case semconv.URLFullKey:
			url, _, _ := strings.Cut(attr.Value.AsString(), "?")
			attr = semconv.URLFull(url)
		}
		kept = append(kept, attr)
	}
	return kept
}
