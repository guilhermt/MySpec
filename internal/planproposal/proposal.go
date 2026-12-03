// Package planproposal reads the proposals of a plan the plan agent presents
// in its conversation: the fenced myspec-plan blocks of its text, each a step
// per line, "number | size | title | dependencies".
package planproposal

import (
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Language is the info word that marks a proposal block.
const Language = "myspec-plan"

// Step is one step of a proposal.
type Step struct {
	Number    int    `json:"number"`
	Title     string `json:"title"`
	Size      string `json:"size"`      // S, M or L
	DependsOn []int  `json:"dependsOn"` // ascending, without repeats; never nil
}

// Proposal is one myspec-plan block of a text, legible or not.
type Proposal struct {
	// Source is the body of the block, its lines joined by "\n", as the
	// conversation splits it; the card finds its proposal by it.
	Source string `json:"source"`
	// Number is the place of a legible proposal among the legible proposals
	// of its conversation, from 1; 0 when Problem is set.
	Number  int    `json:"number"`
	Problem string `json:"problem"` // why the proposal cannot be drawn; "" when legible
	Steps   []Step `json:"steps"`   // by number; nil when Problem is set
}

// Legible reports whether the proposal can be drawn.
func (p Proposal) Legible() bool { return p.Problem == "" }

// errNotClosed is the problem of a block whose closing fence never came.
var errNotClosed = errors.New("the proposal block is not closed")

// digits matches a field made only of digits.
var digits = regexp.MustCompile(`^\d+$`)

// Read finds the myspec-plan blocks of text, in order, and reads each one.
// The legible ones are numbered from before+1, before being how many legible
// proposals the conversation had before this text. nil when text has none.
func Read(text string, before int) []Proposal {
	found := blocks(text)
	if len(found) == 0 {
		return nil
	}
	proposals := make([]Proposal, 0, len(found))
	number := before
	for _, block := range found {
		proposal := Proposal{Source: block.source}
		var steps []Step
		err := errNotClosed
		if block.closed {
			steps, err = Parse(block.source)
		}
		if err != nil {
			proposal.Problem = err.Error()
		} else {
			number++
			proposal.Number = number
			proposal.Steps = steps
		}
		proposals = append(proposals, proposal)
	}
	return proposals
}

// Parse reads the body of one block: the steps, or the first problem.
func Parse(source string) ([]Step, error) {
	var steps []Step
	for index, line := range strings.Split(source, "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		step, err := parseLine(line)
		if err != nil {
			return nil, fmt.Errorf("line %d: %w", index+1, err)
		}
		steps = append(steps, step)
	}
	if len(steps) == 0 {
		return nil, errors.New("the proposal has no steps")
	}
	slices.SortStableFunc(steps, func(a, b Step) int { return a.Number - b.Number })
	if err := checkGraph(steps); err != nil {
		return nil, err
	}
	return steps, nil
}

// parseLine reads one line of a block that is not blank.
func parseLine(line string) (Step, error) {
	fields := strings.Split(line, "|")
	if len(fields) != 4 {
		return Step{}, errors.New(`expected "number | size | title | dependencies"`)
	}
	for i := range fields {
		fields[i] = strings.TrimSpace(fields[i])
	}
	number, ok := stepNumber(fields[0])
	if !ok {
		return Step{}, fmt.Errorf("%q is not a step number", fields[0])
	}
	if number == 0 {
		return Step{}, errors.New("step numbers start at 1")
	}
	if size := fields[1]; size != "S" && size != "M" && size != "L" {
		return Step{}, fmt.Errorf("the size of step %d must be S, M or L", number)
	}
	if fields[2] == "" {
		return Step{}, fmt.Errorf("step %d has no title", number)
	}
	dependsOn, ok := dependencies(fields[3])
	if !ok {
		return Step{}, fmt.Errorf(
			"cannot read the dependencies %q; write none, or step numbers separated by commas", fields[3],
		)
	}
	return Step{Number: number, Title: fields[2], Size: fields[1], DependsOn: dependsOn}, nil
}

// stepNumber reads a field made only of digits.
func stepNumber(field string) (int, bool) {
	if !digits.MatchString(field) {
		return 0, false
	}
	number, err := strconv.Atoi(field)
	return number, err == nil
}

// dependencies reads the dependencies field: none, or step numbers separated
// by commas. They come ascending, without repeats, and never nil.
func dependencies(field string) ([]int, bool) {
	if strings.EqualFold(field, "none") {
		return []int{}, true
	}
	var numbers []int
	for item := range strings.SplitSeq(field, ",") {
		number, ok := stepNumber(strings.TrimSpace(item))
		if !ok {
			return nil, false
		}
		numbers = append(numbers, number)
	}
	slices.Sort(numbers)
	return slices.Compact(numbers), true
}

// checkGraph finds the first problem of the dependencies among steps, sorted
// by number: a repeated number, a step depending on itself or on a step not
// in the proposal, or a cycle.
func checkGraph(steps []Step) error {
	for i := 1; i < len(steps); i++ {
		if steps[i].Number == steps[i-1].Number {
			return fmt.Errorf("step %d appears more than once", steps[i].Number)
		}
	}
	present := make(map[int]bool, len(steps))
	for _, step := range steps {
		present[step.Number] = true
	}
	for _, step := range steps {
		for _, on := range step.DependsOn {
			if on == step.Number {
				return fmt.Errorf("step %d depends on itself", step.Number)
			}
			if !present[on] {
				return fmt.Errorf("step %d depends on step %d, which is not in the proposal", step.Number, on)
			}
		}
	}
	if cycle := firstCycle(steps); cycle != nil {
		return cycleProblem(cycle)
	}
	return nil
}

// firstCycle is the first cycle among the dependencies of steps, sorted by
// number and each without repeated dependencies, that a depth-first search
// finds: the steps from the one an edge goes back to, on the stack, to the
// last one visited. nil when there is none.
func firstCycle(steps []Step) []int {
	edges := make(map[int][]int, len(steps))
	for _, step := range steps {
		edges[step.Number] = step.DependsOn
	}

	const (
		unvisited = iota
		onStack
		finished
	)
	state := make(map[int]int, len(steps))
	var stack []int

	var visit func(number int) []int
	visit = func(number int) []int {
		state[number] = onStack
		stack = append(stack, number)
		for _, next := range edges[number] {
			switch state[next] {
			case unvisited:
				if cycle := visit(next); cycle != nil {
					return cycle
				}
			case onStack:
				return slices.Clone(stack[slices.Index(stack, next):])
			}
		}
		stack = stack[:len(stack)-1]
		state[number] = finished
		return nil
	}
	for _, step := range steps {
		if state[step.Number] == unvisited {
			if cycle := visit(step.Number); cycle != nil {
				return cycle
			}
		}
	}
	return nil
}

// cycleProblem is the problem of the steps of one cycle, each depending on the
// next, written from the lowest number and closed on it.
func cycleProblem(cycle []int) error {
	lowest := slices.Index(cycle, slices.Min(cycle))
	ordered := append(slices.Clone(cycle[lowest:]), cycle[:lowest]...)
	ordered = append(ordered, ordered[0])

	parts := make([]string, len(ordered))
	for i, number := range ordered {
		parts[i] = strconv.Itoa(number)
	}
	return errors.New("steps depend on each other in a cycle: " + strings.Join(parts, " → "))
}
