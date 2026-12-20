package mcputil

import mcplib "github.com/mark3labs/mcp-go/mcp"

// ReadTool sets the title and the hints of a tool that changes nothing.
func ReadTool(title string) mcplib.ToolOption {
	return annotate(title, true, false, true)
}

// AddTool sets the title and the hints of a tool that only adds something new. It never overwrites or deletes, and
// calling it twice can add twice.
func AddTool(title string) mcplib.ToolOption {
	return annotate(title, false, false, false)
}

// DestructiveIdempotentTool sets the title and the hints of a tool that overwrites or deletes something, and that is
// safe to repeat: a second call with the same arguments changes nothing more.
func DestructiveIdempotentTool(title string) mcplib.ToolOption {
	return annotate(title, false, true, true)
}

// DestructiveTool sets the title and the hints of a tool that can overwrite or delete something, and that is not safe
// to repeat: a second call with the same arguments can change something again.
//
// A change that can be undone is still destructive.
func DestructiveTool(title string) mcplib.ToolOption {
	return annotate(title, false, true, false)
}

// annotate sets the title and all four hints of a tool. A hint left out would take its default, which is the most
// alarming value.
//
// The title is set on the tool and in its annotations, because some clients only read one of the two.
//
// The open world hint is always false: a tool only reaches the user's own bdbs, not the public internet.
func annotate(title string, readOnly, destructive, idempotent bool) mcplib.ToolOption {
	return func(t *mcplib.Tool) {
		t.Title = title
		t.Annotations = mcplib.ToolAnnotation{
			Title:           title,
			ReadOnlyHint:    new(readOnly),
			DestructiveHint: new(destructive),
			IdempotentHint:  new(idempotent),
			OpenWorldHint:   new(false),
		}
	}
}
