package flow

import (
	"context"

	"github.com/guilhermt/myspec/internal/divergence"
	"github.com/guilhermt/myspec/internal/gh"
	"github.com/guilhermt/myspec/internal/session"
	"github.com/guilhermt/myspec/internal/task"
)

// MarkChecks exposes markChecks to the external tests of the package: a pass
// only starts from a reading without pending checks, so the flow never hands it
// one.
func (s *Service) MarkChecks(ctx context.Context, key session.Key, pass int, checks *gh.PRChecks) {
	s.markChecks(ctx, key, pass, checks)
}

// PRReportMessage exposes prReportMessage to the external tests of the package.
func PRReportMessage(path, content string, round int) string {
	return prReportMessage(path, content, round)
}

// PRLocalPassMessage exposes prLocalPassMessage to the external tests of the
// package.
func PRLocalPassMessage(reply, path, status string) string {
	return prLocalPassMessage(reply, path, status)
}

// DiscardedFindings exposes discardedFindings to the external tests of the
// package.
func DiscardedFindings(passes []task.PRPass, pass int) string {
	return discardedFindings(passes, pass)
}

// PRResolved exposes prResolved to the external tests of the package.
func PRResolved(pass task.PRPass) bool { return prResolved(pass) }

// ChecksGreen exposes checksGreen to the external tests of the package.
func ChecksGreen(c gh.PRChecks) bool { return checksGreen(c) }

// SlotOf exposes slotOf to the external tests of the package.
func SlotOf(stage string) string { return slotOf(stage) }

// Diverge exposes diverge to the external tests of the package.
func (s *Service) Diverge(
	ctx context.Context, t task.Task, stage string, kind divergence.Kind, facts divergence.Facts,
) {
	s.diverge(ctx, t, stage, kind, facts)
}
