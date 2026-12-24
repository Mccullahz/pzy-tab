package data

import (
	"errors"
	"fmt"
	"math"
	"strings"
	"testing"
)

// fresh replaces the global roaster with a new one so a test starts from the
// seed state regardless of what ran before it.
func fresh(t *testing.T) {
	t.Helper()
	state = newRoaster()
}

func validProfile(name string) Profile {
	return Profile{
		Name: name, RoastLevel: "AG:70", TargetWeight: "1KG",
		Steps: []Step{
			{DurationSec: 300, Mode: ModeHold, ROR: 20, FanSpeed: 60, DrumRPM: 60},
			{DurationSec: 300, Mode: ModeRamp, ROR: 20, ROREnd: 8, FanSpeed: 50, DrumRPM: 55},
		},
	}
}

func kindOf(err error) ErrorKind {
	var de *Error
	if errors.As(err, &de) {
		return de.Kind
	}
	return 0
}

func TestSeedAndCatalogProfilesPassValidation(t *testing.T) {
	for _, p := range newRoaster().profiles {
		if _, err := ValidateProfile(p); err != nil {
			t.Errorf("seed %q invalid: %v", p.Name, err)
		}
	}
	for _, m := range catalog {
		if _, err := ValidateProfile(m.Profile); err != nil {
			t.Errorf("catalog %q invalid: %v", m.Name, err)
		}
	}
}

func TestValidateProfileRejectsOutOfEnvelope(t *testing.T) {
	mut := func(f func(*Profile)) Profile {
		p := validProfile("Test")
		p.Steps = append([]Step(nil), p.Steps...)
		f(&p)
		return p
	}
	manySteps := make([]Step, maxSteps+1)
	for i := range manySteps {
		manySteps[i] = Step{DurationSec: 1, Mode: ModeHold, ROR: 1, FanSpeed: 50, DrumRPM: 50}
	}

	cases := map[string]Profile{
		"empty name":        mut(func(p *Profile) { p.Name = "   " }),
		"long name":         mut(func(p *Profile) { p.Name = strings.Repeat("a", 65) }),
		"control char":      mut(func(p *Profile) { p.Name = "bad\nname" }),
		"long roast level":  mut(func(p *Profile) { p.RoastLevel = strings.Repeat("x", 33) }),
		"long weight":       mut(func(p *Profile) { p.TargetWeight = strings.Repeat("x", 33) }),
		"no steps":          mut(func(p *Profile) { p.Steps = nil }),
		"too many steps":    mut(func(p *Profile) { p.Steps = manySteps }),
		"zero duration":     mut(func(p *Profile) { p.Steps[0].DurationSec = 0 }),
		"long step":         mut(func(p *Profile) { p.Steps[0].DurationSec = 1801 }),
		"long program":      mut(func(p *Profile) { p.Steps[0].DurationSec = 1501 }),
		"ror high":          mut(func(p *Profile) { p.Steps[0].ROR = 61 }),
		"ror low":           mut(func(p *Profile) { p.Steps[0].ROR = -51 }),
		"ror nan":           mut(func(p *Profile) { p.Steps[0].ROR = math.NaN() }),
		"ramp ror_end high": mut(func(p *Profile) { p.Steps[1].ROREnd = 99 }),
		"fan low":           mut(func(p *Profile) { p.Steps[0].FanSpeed = 0 }),
		"fan high":          mut(func(p *Profile) { p.Steps[0].FanSpeed = 101 }),
		"drum low":          mut(func(p *Profile) { p.Steps[0].DrumRPM = 19 }),
		"drum high":         mut(func(p *Profile) { p.Steps[0].DrumRPM = 201 }),
		"bad mode":          mut(func(p *Profile) { p.Steps[0].Mode = "nonsense" }),
	}
	for name, p := range cases {
		if _, err := ValidateProfile(p); kindOf(err) != KindInvalid {
			t.Errorf("%s: got %v, want an invalid-profile error", name, err)
		}
	}

	// a hold step's ror_end is derived, so junk there is not an error.
	if _, err := ValidateProfile(mut(func(p *Profile) { p.Steps[0].ROREnd = 999 })); err != nil {
		t.Errorf("hold step ror_end should be ignored: %v", err)
	}
}

func TestSaveProfileEnforcesLimit(t *testing.T) {
	fresh(t)
	for i := len(state.profiles); i < maxProfiles; i++ {
		if _, err := SaveProfile(validProfile(fmt.Sprintf("p%d", i))); err != nil {
			t.Fatalf("insert %d: %v", i, err)
		}
	}
	if _, err := SaveProfile(validProfile("one too many")); !errors.Is(err, ErrProfileLimit) {
		t.Fatalf("over limit: got %v, want ErrProfileLimit", err)
	}
	// overwriting an existing name is still allowed when full.
	if _, err := SaveProfile(validProfile("p10")); err != nil {
		t.Fatalf("overwrite when full: %v", err)
	}
}

func TestActiveProfileIsLockedWhileRunning(t *testing.T) {
	fresh(t)
	active := Snapshot().ActiveProfile.Name
	if _, err := Start(); err != nil {
		t.Fatal(err)
	}
	defer Stop()

	if _, err := LoadProfile("Brazil Cerrado"); !errors.Is(err, ErrLoadWhileRunning) {
		t.Errorf("load while running: got %v", err)
	}
	if _, err := SaveProfile(validProfile(active)); !errors.Is(err, ErrActiveProfileLocked) {
		t.Errorf("replace active while running: got %v", err)
	}
	if _, err := DeleteProfile(active); !errors.Is(err, ErrActiveProfileLocked) {
		t.Errorf("delete active while running: got %v", err)
	}
	if got := Snapshot().ActiveProfile; got == nil || got.Name != active || got.DurationSec != 720 {
		t.Fatalf("active profile changed mid-roast: %+v", got)
	}

	// other profiles can still be edited.
	if _, err := SaveProfile(validProfile("Brazil Cerrado")); err != nil {
		t.Errorf("edit inactive profile while running: %v", err)
	}
	if _, err := DeleteProfile("Ethiopia Yirgacheffe"); err != nil {
		t.Errorf("delete inactive profile while running: %v", err)
	}

	Stop()
	if _, err := LoadProfile("Brazil Cerrado"); err != nil {
		t.Errorf("load after stop: %v", err)
	}
	if _, err := LoadProfile("nope"); !errors.Is(err, ErrProfileNotFound) {
		t.Errorf("load unknown: got %v", err)
	}
}

func TestStartWhileRunningIsRefused(t *testing.T) {
	fresh(t)
	var started int
	OnRoastEvent(func(e RoastEvent) {
		if e.Kind == RoastStarted {
			started++
		}
	})
	defer OnRoastEvent(nil)

	if _, err := Start(); err != nil {
		t.Fatal(err)
	}
	defer Stop()
	tickTo(90)
	fan := 40
	SetOverride(Overrides{FanSpeed: &fan})

	st, err := Start()
	if !errors.Is(err, ErrRoastRunning) {
		t.Fatalf("second start: got %v, want ErrRoastRunning", err)
	}
	if st.ElapsedSeconds != 90 || !st.Running || st.Overrides.FanSpeed == nil {
		t.Fatalf("second start changed the live roast: %+v", st)
	}
	if started != 1 {
		t.Fatalf("RoastStarted fired %d times, want 1", started)
	}
}

func TestOverridesClampedToEnvelope(t *testing.T) {
	fresh(t)
	restart(t)
	defer Stop()

	zero, huge, ror := 0, 1000, 500.0
	st, err := SetOverride(Overrides{FanSpeed: &zero, DrumRPM: &zero, ROR: &ror})
	if err != nil {
		t.Fatal(err)
	}
	if st.FanSpeed != minFan || st.DrumRPM != minDrum || st.TargetROR != maxROR {
		t.Errorf("low clamp: fan %d drum %d ror %v", st.FanSpeed, st.DrumRPM, st.TargetROR)
	}
	st, _ = SetOverride(Overrides{FanSpeed: &huge, DrumRPM: &huge})
	if st.FanSpeed != maxFan || st.DrumRPM != maxDrum {
		t.Errorf("high clamp: fan %d drum %d", st.FanSpeed, st.DrumRPM)
	}

	for _, bad := range []float64{math.NaN(), math.Inf(1), math.Inf(-1)} {
		if _, err := SetOverride(Overrides{ROR: &bad}); kindOf(err) != KindInvalid {
			t.Errorf("ror %v accepted", bad)
		}
	}
}

func TestClearOverrideRejectsUnknownParam(t *testing.T) {
	fresh(t)
	fan := 50
	SetOverride(Overrides{FanSpeed: &fan})

	if _, err := ClearOverride("fan_sped"); kindOf(err) != KindInvalid {
		t.Fatalf("typo param: got %v", err)
	}
	if Snapshot().Overrides.FanSpeed == nil {
		t.Fatal("a rejected clear still dropped the override")
	}
	for _, p := range []string{"ror", "fan_speed", "drum_rpm", "all", ""} {
		if _, err := ClearOverride(p); err != nil {
			t.Errorf("param %q rejected: %v", p, err)
		}
	}
}

func TestOverTemperatureInterlock(t *testing.T) {
	fresh(t)
	var events []RoastEvent
	OnRoastEvent(func(e RoastEvent) { events = append(events, e) })
	defer OnRoastEvent(nil)

	restart(t)
	ror := maxROR
	SetOverride(Overrides{ROR: &ror})
	for i := 0; i < 1000 && Snapshot().Running; i++ {
		Tick()
	}

	st := Snapshot()
	if st.Running {
		t.Fatal("roast still running after crossing the over-temp limit")
	}
	if st.Fault != FaultOverTemperature {
		t.Fatalf("fault = %q, want %q", st.Fault, FaultOverTemperature)
	}
	if st.Temperature < overTempLimit-1 || st.Temperature > overTempLimit+2 {
		t.Errorf("stopped at %v, want right at the %v limit", st.Temperature, overTempLimit)
	}
	for _, e := range events {
		if e.Kind == RoastCompleted {
			t.Fatal("a forced stop reported the roast as completed")
		}
	}

	// the fault latches across ticks and clears on the next start.
	Tick()
	if Snapshot().Fault != FaultOverTemperature {
		t.Fatal("fault did not latch")
	}
	st = restart(t)
	defer Stop()
	if st.Fault != "" {
		t.Fatalf("fault not cleared by Start: %q", st.Fault)
	}
}

func TestMaxDurationInterlock(t *testing.T) {
	fresh(t)
	var events []RoastEvent
	OnRoastEvent(func(e RoastEvent) { events = append(events, e) })
	defer OnRoastEvent(nil)

	// a program longer than the envelope can only arrive by bypassing
	// validation; the interlock is the backstop for exactly that.
	state.active = &Profile{
		Name:        "runaway",
		Steps:       []Step{{DurationSec: 4000, Mode: ModeHold, ROR: 0, FanSpeed: 50, DrumRPM: 50}},
		DurationSec: 4000,
	}
	restart(t)
	for i := 0; i < 3000 && Snapshot().Running; i++ {
		Tick()
	}
	st := Snapshot()
	if st.Running || st.Fault != FaultMaxDuration {
		t.Fatalf("running=%v fault=%q, want stopped with %q", st.Running, st.Fault, FaultMaxDuration)
	}
	if st.ElapsedSeconds != maxRoastSeconds+1 {
		t.Errorf("stopped at %ds, want %d", st.ElapsedSeconds, maxRoastSeconds+1)
	}
	for _, e := range events {
		if e.Kind == RoastCompleted {
			t.Fatal("a forced stop reported the roast as completed")
		}
	}
}
