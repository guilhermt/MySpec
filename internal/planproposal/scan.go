package planproposal

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// fence matches a line that may open or close a fenced code block: up to three
// spaces, a run of three or more backticks or tildes, and the rest of the
// line. The rest excludes the line terminators the conversation's own reader
// excludes, so that both read the same blocks.
var fence = regexp.MustCompile("^( {0,3})(`{3,}|~{3,})([^\r  ]*)$")

// block is one myspec-plan block of a text: its body and whether its closing
// fence came before the end of the text.
type block struct {
	source string
	closed bool
}

// opening is the fence a line opens a code block with, the info after it and
// the indent of the fence.
type opening struct {
	fence  string
	info   string
	indent int
}

// openingOf is the opening of a code block on line; false for a line that
// opens none: a backtick fence has no backtick in its info.
func openingOf(line string) (opening, bool) {
	match := fence.FindStringSubmatch(line)
	if match == nil || (match[2][0] == '`' && strings.Contains(match[3], "`")) {
		return opening{}, false
	}
	return opening{fence: match[2], info: match[3], indent: len(match[1])}, true
}

// closes reports whether line closes the block opened with fence: a fence of
// the same mark, as long at least, with nothing after it.
func closes(line, opened string) bool {
	match := fence.FindStringSubmatch(line)
	if match == nil {
		return false
	}
	run := match[2]
	return run[0] == opened[0] && len(run) >= len(opened) && strings.TrimSpace(match[3]) == ""
}

// isProposal reports whether the info of a fence marks a proposal block: its
// first word is the language, in any case.
func isProposal(info string) bool {
	words := strings.Fields(info)
	return len(words) > 0 && strings.EqualFold(words[0], Language)
}

// blocks finds the myspec-plan blocks of text, in order. The blocks of other
// languages are skipped whole, since what they hold cannot open a proposal.
func blocks(text string) []block {
	var found []block
	lines := strings.Split(text, "\n")
	for index := 0; index < len(lines); index++ {
		open, ok := openingOf(lines[index])
		if !ok {
			continue
		}
		end := index + 1
		for end < len(lines) && !closes(lines[end], open.fence) {
			end++
		}
		if isProposal(open.info) {
			body := make([]string, 0, end-index-1)
			for _, row := range lines[index+1 : end] {
				body = append(body, unindent(row, open.indent))
			}
			found = append(found, block{source: strings.Join(body, "\n"), closed: end < len(lines)})
		}
		index = end
	}
	return found
}

// unindent takes up to indent leading whitespace characters off row.
func unindent(row string, indent int) string {
	for range indent {
		r, size := utf8.DecodeRuneInString(row)
		if size == 0 || !unicode.IsSpace(r) {
			break
		}
		row = row[size:]
	}
	return row
}
