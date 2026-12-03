package app

import (
	"context"
	"time"
)

// checksPollInterval is how often the app asks GitHub about the pull requests
// whose checks a pass waits for.
const checksPollInterval = 15 * time.Second

// prPollTicks is how many ticks go by between two readings of every pull
// request the flows wait on (the merge, the close, the trouble), which change
// far more slowly than a CI run: once a minute.
const prPollTicks = 4

// pullsRefreshTicks is how many ticks go by between two readings of the open
// pull requests of the registered repositories and of the deploys of the
// managed ones, every five minutes: they change far more slowly than the pull
// request of a task the app is waiting on. It is the reading with the Deploys
// view closed.
const pullsRefreshTicks = 20

// pollPRs asks the flows to read the pull requests whose checks they wait for
// on every tick, every pull request they wait on once a minute, and the open
// pull requests of every repository and the deploys every five minutes, until
// ctx ends. The flows do the asking on goroutines of their own; this only
// keeps time.
func (a *App) pollPRs(ctx context.Context) {
	ticker := time.NewTicker(checksPollInterval)
	defer ticker.Stop()

	ticks := 0
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			ticks++
			if ticks%prPollTicks == 0 {
				// The full reading also reads the waits for checks.
				a.flow.PollPRs()
				a.reviewFlow.Poll()
			} else {
				a.flow.PollChecks()
				a.reviewFlow.PollChecks()
			}
			if ticks%pullsRefreshTicks == 0 {
				a.pulls.Refresh()
				a.deploys.Refresh()
			}
		}
	}
}
