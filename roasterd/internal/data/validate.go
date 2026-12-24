// safety envelope + input validation for roast programs.
//
// roasterd will drive a real heater, fan and drum, so a profile is a set of
// machine commands, not just data: anything outside the envelope below is
// rejected outright rather than silently clamped into something the operator
// didn't write.
package data

import (
	"fmt"
	"math"
	"strings"
	"unicode"
	"unicode/utf8"
)

// envelope limits.
const (
	maxNameRunes      = 64
	maxLabelRunes     = 32 // roast_level, target_weight
	maxSteps          = 32
	maxStepSeconds    = 1800
	maxProgramSeconds = 1800
	maxProfiles       = 200

	minROR  = -50.0
	maxROR  = 60.0
	minFan  = 20 // minimum airflow while heating
	maxFan  = 100
	minDrum = 20 // minimum rotation while heating
	maxDrum = 200
)

// ErrorKind classifies a data-layer error so the HTTP layer can map it.
type ErrorKind int

const (
	KindInvalid  ErrorKind = iota + 1 // 400
	KindConflict                      // 409
	KindNotFound                      // 404
)

// Error is a data-layer error with a short operator-facing message.
type Error struct {
	Kind ErrorKind
	Msg  string
}

func (e *Error) Error() string { return e.Msg }

func invalid(format string, args ...any) error {
	return &Error{Kind: KindInvalid, Msg: fmt.Sprintf(format, args...)}
}

var (
	ErrRoastRunning        = &Error{Kind: KindConflict, Msg: "roast already running"}
	ErrLoadWhileRunning    = &Error{Kind: KindConflict, Msg: "cannot load a profile while a roast is running"}
	ErrActiveProfileLocked = &Error{Kind: KindConflict, Msg: "profile is in use by the running roast"}
	ErrProfileLimit        = &Error{Kind: KindConflict, Msg: fmt.Sprintf("profile limit reached (%d)", maxProfiles)}
	ErrProfileNotFound     = &Error{Kind: KindNotFound, Msg: "profile not found"}
)

// ValidateProfile checks p against the envelope and returns it normalized
// (name and labels trimmed, derived fields computed).
func ValidateProfile(p Profile) (Profile, error) {
	p.Name = strings.TrimSpace(p.Name)
	p.RoastLevel = strings.TrimSpace(p.RoastLevel)
	p.TargetWeight = strings.TrimSpace(p.TargetWeight)

	if err := checkText("name", p.Name, 1, maxNameRunes); err != nil {
		return p, err
	}
	if err := checkText("roast_level", p.RoastLevel, 0, maxLabelRunes); err != nil {
		return p, err
	}
	if err := checkText("target_weight", p.TargetWeight, 0, maxLabelRunes); err != nil {
		return p, err
	}
	if n := len(p.Steps); n < 1 || n > maxSteps {
		return p, invalid("profile needs 1-%d steps", maxSteps)
	}

	total := 0
	for i, s := range p.Steps {
		n := i + 1
		if s.Mode != ModeHold && s.Mode != ModeRamp {
			return p, invalid("step %d: mode must be hold or ramp", n)
		}
		if s.DurationSec < 1 || s.DurationSec > maxStepSeconds {
			return p, invalid("step %d: duration_sec must be 1-%d", n, maxStepSeconds)
		}
		if !inRange(s.ROR, minROR, maxROR) {
			return p, invalid("step %d: ror must be %g to %g", n, minROR, maxROR)
		}
		if s.Mode == ModeRamp && !inRange(s.ROREnd, minROR, maxROR) {
			return p, invalid("step %d: ror_end must be %g to %g", n, minROR, maxROR)
		}
		if s.FanSpeed < minFan || s.FanSpeed > maxFan {
			return p, invalid("step %d: fan_speed must be %d-%d", n, minFan, maxFan)
		}
		if s.DrumRPM < minDrum || s.DrumRPM > maxDrum {
			return p, invalid("step %d: drum_rpm must be %d-%d", n, minDrum, maxDrum)
		}
		total += s.DurationSec
	}
	if total > maxProgramSeconds {
		return p, invalid("total duration must be at most %ds", maxProgramSeconds)
	}
	return normalize(p), nil
}

// checkText enforces a rune-length range and forbids control characters.
func checkText(field, v string, minRunes, maxRunes int) error {
	if !utf8.ValidString(v) {
		return invalid("%s must be valid UTF-8", field)
	}
	n := utf8.RuneCountInString(v)
	if n < minRunes || n > maxRunes {
		if minRunes > 0 {
			return invalid("%s must be %d-%d characters", field, minRunes, maxRunes)
		}
		return invalid("%s must be at most %d characters", field, maxRunes)
	}
	for _, r := range v {
		if unicode.IsControl(r) {
			return invalid("%s must not contain control characters", field)
		}
	}
	return nil
}

// inRange is false for NaN.
func inRange(v, lo, hi float64) bool {
	return !math.IsNaN(v) && v >= lo && v <= hi
}
