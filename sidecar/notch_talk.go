package main

// Talking to the notch: the microphone is open while the talk keys are held.
//
// The keys say three things (notch_keys.go): talking started, talking ended
// by letting go, talking ended by a slip. This file turns them into one
// recording each, and tells the brain with one event type, `notch.talk`:
//
//	start      the microphone is open                  {talk_id}
//	end        let go: here is the recording           {talk_id, voiced_ms, duration_ms, sample_rate, reason} + audio
//	cancelled  thrown away here, never sent            {talk_id}
//	refused    the microphone was not opened           {reason}
//
// Why it is decided here and not in the brain: the microphone is this app's
// (tray_status.go), a round trip would clip the first syllable, and if the
// connection drops in the middle of a sentence only this side can close the
// device. The brain decides everything after the audio.
//
// What never leaves this machine: a recording that was cancelled, one made
// while the microphone was muted, and one with too little speech in it to be
// an instruction (the brain is told how little, and gets no audio).
//
// Every recording has an id made here when the microphone opens. The brain
// acts on audio only if its id is the recording it was told is open.
//
// Nothing in this file touches a platform. The microphone is handed in.

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log"
	"sort"
	"sync"
	"sync/atomic"
	"time"
)

const (
	notchTalkEvent = "notch.talk"
	// The longest one recording may be. Past it the microphone closes by
	// itself: a key that stuck, or a lost key-up, must not leave it open.
	notchTalkCap = 60 * time.Second
	// Less voiced sound than this is not an instruction. The audio is not sent.
	// One short word ("yes", "stop") is about 180 to 220 ms of voice, so the
	// floor is under that: at 250 those words were thrown away.
	notchTalkMinVoicedMs = 150

	// How loud a piece of sound must be to count as voice is not one number:
	// a webcam microphone across a desk is ten times quieter than a headset.
	// So it is judged against the recording's own quiet: a piece is voice
	// when it is this many times louder than the quiet tenth of the pieces.
	// (The first build used the fixed 500 of the one-shot capture. On the
	// first real microphone it met, a Logitech C270, speech hardly reached
	// it, and every recording was thrown away as "too little".)
	// (At 2.5 a fan under a quiet microphone raised the level above the
	// speech. 1.8 still leaves a steady room, quiet or not, under it.)
	notchTalkVoiceOverQuiet = 1.8
	// Never lower than this: below it is the hiss of the microphone itself.
	notchTalkVoiceFloorRMS = 90.0
	// Never higher than this, however loud the room: what the fixed level
	// passed, this passes too.
	notchTalkVoiceCapRMS = 500.0
)

// notchTalkPiece is one piece of sound as the device handed it over: how loud
// it was, and how many bytes long.
type notchTalkPiece struct {
	rms   float32
	bytes int32
}

// notchTalkHeard is what was measured in one recording. It is written to the
// log for every recording, so that a level that is wrong for some microphone
// can be seen and not guessed at.
type notchTalkHeard struct {
	VoicedMs int64
	// How loud a piece had to be to count as voice in this recording.
	Level float64
	// The quiet tenth, the middle, the loud tenth and the loudest piece.
	Quiet, Middle, Loud, Loudest float64
	Pieces                       int
}

// notchTalkMeasure says how much voice there is in a recording.
func notchTalkMeasure(pieces []notchTalkPiece, sampleRate int) notchTalkHeard {
	heard := notchTalkHeard{Pieces: len(pieces), Level: notchTalkVoiceFloorRMS}
	if len(pieces) == 0 {
		return heard
	}
	if sampleRate <= 0 {
		sampleRate = pebbleAudioSampleRate
	}
	levels := make([]float64, len(pieces))
	for i, piece := range pieces {
		levels[i] = float64(piece.rms)
	}
	sort.Float64s(levels)
	at := func(part float64) float64 { return levels[int(part*float64(len(levels)-1))] }
	heard.Quiet, heard.Middle, heard.Loud, heard.Loudest = at(0.1), at(0.5), at(0.9), levels[len(levels)-1]
	level := heard.Quiet * notchTalkVoiceOverQuiet
	if level < notchTalkVoiceFloorRMS {
		level = notchTalkVoiceFloorRMS
	}
	if level > notchTalkVoiceCapRMS {
		level = notchTalkVoiceCapRMS
	}
	heard.Level = level
	var voiced int64
	for _, piece := range pieces {
		if float64(piece.rms) >= level {
			voiced += int64(piece.bytes)
		}
	}
	// 16-bit mono: two bytes a sample.
	heard.VoicedMs = voiced * 1000 / (int64(sampleRate) * 2)
	return heard
}

// notchTalkMic is the microphone as talking needs it.
type notchTalkMic struct {
	// Open starts a recording. A non-empty answer says why it did not:
	// "muted", "busy" (something else is recording), or "error".
	Open func(id string, onChunk func([]byte)) (refused string)
	// Close stops it and hands over what was recorded.
	Close func() (pcm []byte, dur time.Duration)
	// Muted says whether the person has the microphone muted now.
	Muted func() bool
	// SampleRate is the recording's rate, for the brain.
	SampleRate int
}

type notchTalkCmd struct {
	kind   uint8 // 1 start, 2 end, 3 cancel, 4 let go of the microphone
	reason string
	// For an end sent by the cap's timer: the recording it was armed for.
	id string
	// Closed when the command has been carried out.
	done chan struct{}
}

// notchTalker makes one recording per hold of the talk keys.
type notchTalker struct {
	mu   sync.Mutex
	mic  *notchTalkMic
	send func(phase string, payload map[string]any, pcm []byte)
	cap  time.Duration

	cmds chan notchTalkCmd
	once sync.Once

	// Owned by the run loop.
	cur        string
	capTimer   *time.Timer
	sampleRate int

	// The pieces of the open recording. Written on the audio thread.
	piecesMu sync.Mutex
	pieces   []notchTalkPiece
	// When the open recording's talking began (owned by the run loop), and
	// when its first sound came (UnixNano; 0: none yet; written on the audio
	// thread): for the log. A device slow to give sound (all-zero pieces are
	// a device still starting) loses the start of what was said, and the line
	// says how much. Nothing runs on past the letting go: what was said
	// before the first sound cannot be recovered after it, and the room after
	// the person stopped is not theirs to send.
	beganAt    time.Time
	firstSound atomic.Int64

	// Why a hold of the talk keys did not open the microphone, written at a
	// bounded rate (notchEveryLog).
	refusals notchEveryLog
}

func newNotchTalker() *notchTalker {
	return &notchTalker{cap: notchTalkCap, cmds: make(chan notchTalkCmd, 16)}
}

// How long opening the microphone may take before the log says so: the loop
// waits on it, and keys pressed meanwhile queue behind it.
const notchTalkSlowOpen = 2 * time.Second

// notchEveryLog writes a line at most once per key per notchRejectLogEvery,
// counting the ones it held back into the next. For lines that a person
// pressing keys can cause again and again.
type notchEveryLog struct {
	mu     sync.Mutex
	last   map[string]time.Time
	hidden map[string]int
	// Where the lines go. Nil: the log.
	out func(line string)
}

func (l *notchEveryLog) say(key, line string, now time.Time) (written bool) {
	l.mu.Lock()
	if l.last == nil {
		l.last, l.hidden = map[string]time.Time{}, map[string]int{}
	}
	if last, ok := l.last[key]; ok && now.Sub(last) < notchRejectLogEvery {
		l.hidden[key]++
		l.mu.Unlock()
		return false
	}
	if hidden := l.hidden[key]; hidden > 0 {
		line += fmt.Sprintf(" (%d more like it since the last such line)", hidden)
	}
	l.last[key], l.hidden[key] = now, 0
	out := l.out
	l.mu.Unlock()
	if out != nil {
		out(line)
	} else {
		log.Print(line)
	}
	return true
}

// refused writes why a hold of the talk keys opened no microphone.
func (t *notchTalker) refused(key, why string) {
	t.refusals.say(key, "[notch] talk: the keys were held and no recording started: "+why, time.Now())
}

// use gives the talker its way to the brain and, if this app has one, its
// microphone. With no microphone (nil) a hold of the keys is answered with
// "refused", so the notch can say why nothing is heard.
func (t *notchTalker) use(mic *notchTalkMic, send func(phase string, payload map[string]any, pcm []byte)) {
	t.mu.Lock()
	t.mic, t.send = mic, send
	t.mu.Unlock()
}

// forget takes the microphone and the way to the brain away, when the
// connection that had them ends. A recording that is open is thrown away. It
// goes through the loop, so that recording is closed on the microphone it was
// opened on before that microphone is forgotten, and comes back when it is.
func (t *notchTalker) forget() {
	done := make(chan struct{})
	t.start()
	t.cmds <- notchTalkCmd{kind: 4, done: done}
	<-done
}

func (t *notchTalker) start() {
	t.once.Do(func() { go t.run() })
}

// key takes what the keys said. It never blocks: on a Mac it is called from
// inside the keyboard tap, which the system switches off if it is slow.
func (t *notchTalker) key(action notchKeyAction) {
	var cmd notchTalkCmd
	switch action {
	case notchKeyTalkStart:
		cmd = notchTalkCmd{kind: 1}
	case notchKeyTalkEnd:
		cmd = notchTalkCmd{kind: 2, reason: "released"}
	case notchKeyTalkCancel:
		cmd = notchTalkCmd{kind: 3}
	default:
		return
	}
	t.start()
	select {
	case t.cmds <- cmd:
	default:
		// Full only if the loop is stuck in the device. Whatever is open is
		// closed by its cap. Said, because from outside it looks exactly like
		// keys that are not heard.
		t.refused("stuck", "the talk loop is still busy with an earlier recording (the microphone may be stuck opening or closing); this key was dropped")
	}
}

func (t *notchTalker) run() {
	for cmd := range t.cmds {
		switch cmd.kind {
		case 1:
			t.begin()
		case 2:
			if cmd.id == "" || cmd.id == t.cur {
				t.end(cmd.reason)
			}
		case 3:
			t.drop(true)
		case 4:
			t.drop(false)
			t.mu.Lock()
			t.mic, t.send = nil, nil
			t.mu.Unlock()
		}
		if cmd.done != nil {
			close(cmd.done)
		}
	}
}

func (t *notchTalker) parts() (*notchTalkMic, func(string, map[string]any, []byte)) {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.mic, t.send
}

func newNotchTalkID() string {
	var b [12]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "t" + hex.EncodeToString([]byte(time.Now().Format("150405.000000000")))
	}
	return "t" + hex.EncodeToString(b[:])
}

func (t *notchTalker) begin() {
	if t.cur != "" {
		t.refused("open", "a recording is already open ("+t.cur+")")
		return
	}
	mic, send := t.parts()
	if send == nil {
		t.refused("conn", "no connection to the brain")
		return
	}
	if mic == nil {
		t.refused("none", "no microphone was given to the notch on this connection")
		send("refused", map[string]any{"reason": "none"}, nil)
		return
	}
	id := newNotchTalkID()
	t.piecesMu.Lock()
	// Room for the whole cap at the device's 20 ms pieces, so nothing grows on the audio thread.
	if cap(t.pieces) < 4096 {
		t.pieces = make([]notchTalkPiece, 0, 4096)
	}
	t.pieces = t.pieces[:0]
	t.piecesMu.Unlock()
	opening := time.Now()
	t.firstSound.Store(0)
	refused := mic.Open(id, func(chunk []byte) {
		// On the audio thread: measure, note, and nothing else.
		piece := notchTalkPiece{rms: float32(pcmRMSint16(chunk)), bytes: int32(len(chunk))}
		if piece.rms > 0 && t.firstSound.Load() == 0 {
			t.firstSound.CompareAndSwap(0, time.Now().UnixNano())
		}
		t.piecesMu.Lock()
		if len(t.pieces) < cap(t.pieces) {
			t.pieces = append(t.pieces, piece)
		}
		t.piecesMu.Unlock()
	})
	if took := time.Since(opening); took >= notchTalkSlowOpen {
		log.Printf("[notch] talk: opening the microphone took %.1fs", took.Seconds())
	}
	if refused != "" {
		switch refused {
		case "muted":
			t.refused("muted", "the microphone is muted")
		case "busy":
			t.refused("busy", "the microphone is held by another capture")
		case "error":
			t.refused("error", "the microphone could not be opened")
		case "permission":
			t.refused("permission", "the microphone permission was not asked for yet: the system was asked now, and the person told to hold the keys again")
		case "denied":
			t.refused("denied", "the microphone permission is refused in the system's settings")
		default:
			t.refused("other", "the microphone was refused ("+refused+")")
		}
		send("refused", map[string]any{"reason": refused}, nil)
		return
	}
	t.cur = id
	t.beganAt = opening
	t.sampleRate = mic.SampleRate
	send("start", map[string]any{"talk_id": id}, nil)
	t.capTimer = time.AfterFunc(t.cap, func() {
		// Never dropped: the cap is what closes a recording whose key-up was
		// lost, and a dropped cap left that recording open for good, so that
		// every later hold of the keys found "a recording already open" and
		// started nothing. On the timer's own goroutine, so waiting for room
		// holds nothing else up; an end for a recording that has already
		// ended is passed over by its id.
		t.cmds <- notchTalkCmd{kind: 2, reason: "cap", id: id}
	})
}

// notchMicAccess is the microphone permission as the system has it now
// ("granted", "denied", "undetermined"), where the platform can say without
// asking; nil where it cannot. Set by the Mac's permissions file.
var notchMicAccess func() string

// notchMicAsk puts up the system's window that asks the person for the
// microphone; nil where there is none. Asking opens no device.
var notchMicAsk func()

// notchMicRefusal is why the microphone must not be opened for a talk now,
// or "". The first press after a new build on a real Mac (17 December 2026)
// opened the microphone before macOS had asked the person about it: its
// window came up while the keys were held, and the device gave nothing (0
// pieces in 1.57 s). So with the permission not yet asked for, the press
// asks for it and records nothing, and the person is told to allow it and
// hold the keys again ("permission"). Refused for good, the person is told
// where to switch it on ("denied"): macOS does not ask twice.
func notchMicRefusal(access func() string, ask func()) string {
	if access == nil {
		return ""
	}
	switch access() {
	case "undetermined":
		if ask != nil {
			ask()
		}
		return "permission"
	case "denied":
		return "denied"
	}
	return ""
}

// notchTalkNoPiecesSaid is what a recording the device gave nothing at all
// for adds to its line. The first press after a start on a real Mac (17
// December 2026) recorded 0 pieces in 1.57 s, and every later one had sound
// within 80 ms. A microphone the system has not yet asked the person about
// gives nothing while its window is up, so the permission is said with it.
func notchTalkNoPiecesSaid(pieces int, access func() string) string {
	if pieces > 0 {
		return ""
	}
	said := "; the device gave nothing"
	if access != nil {
		if a := access(); a != "" {
			said += ", microphone permission " + a
		}
	}
	return said
}

// close stops the open recording and comes back with it.
func (t *notchTalker) close() (id string, pcm []byte, dur time.Duration, mic *notchTalkMic, send func(string, map[string]any, []byte)) {
	id = t.cur
	t.cur = ""
	if t.capTimer != nil {
		t.capTimer.Stop()
		t.capTimer = nil
	}
	mic, send = t.parts()
	if mic != nil {
		pcm, dur = mic.Close()
	}
	return id, pcm, dur, mic, send
}

// measure says how much voice the recording that was just closed had in it,
// and writes what it found to the log with what became of the recording.
func (t *notchTalker) measure(id string, dur time.Duration, outcome func(notchTalkHeard) string) notchTalkHeard {
	t.piecesMu.Lock()
	heard := notchTalkMeasure(t.pieces, t.sampleRate)
	t.piecesMu.Unlock()
	first := "no sound at all"
	if f := t.firstSound.Load(); f != 0 && !t.beganAt.IsZero() {
		first = fmt.Sprintf("first sound after %d ms", time.Unix(0, f).Sub(t.beganAt).Milliseconds())
	}
	first += notchTalkNoPiecesSaid(heard.Pieces, notchMicAccess)
	log.Printf("[notch] talk %s: %.2fs, %d ms of voice at level %.0f (quiet %.0f, middle %.0f, loud %.0f, loudest %.0f, %d pieces, %s): %s",
		id, dur.Seconds(), heard.VoicedMs, heard.Level, heard.Quiet, heard.Middle, heard.Loud, heard.Loudest, heard.Pieces, first, outcome(heard))
	return heard
}

func (t *notchTalker) end(reason string) {
	if t.cur == "" {
		return
	}
	id, pcm, dur, mic, send := t.close()
	if send == nil {
		return
	}
	// Muted while the keys were held: what was recorded before stays here.
	if mic == nil || mic.Muted() {
		t.measure(id, dur, func(notchTalkHeard) string { return "muted, not sent" })
		send("cancelled", map[string]any{"talk_id": id}, nil)
		return
	}
	voiced := t.measure(id, dur, func(heard notchTalkHeard) string {
		switch {
		case heard.VoicedMs < notchTalkMinVoicedMs:
			return "too little voice, not sent"
		case reason == "cap":
			return "ran into the limit, sent as far as it got"
		}
		return "sent"
	}).VoicedMs
	payload := map[string]any{
		"talk_id":     id,
		"voiced_ms":   voiced,
		"duration_ms": dur.Milliseconds(),
		"sample_rate": t.sampleRate,
		"channels":    1,
		"format":      "pcm_s16le",
		"reason":      reason,
	}
	if voiced < notchTalkMinVoicedMs {
		// Too little to be an instruction: the brain is told, and the sound
		// stays here.
		send("end", payload, nil)
		return
	}
	// One that ran into the limit is sent as far as it got, marked as that
	// (reason "cap"): the brain asks before acting on words that may stop in
	// the middle of a sentence. The whole minute used to be thrown away.
	send("end", payload, pcm)
}

// drop throws the open recording away. tell says whether the brain hears of it.
func (t *notchTalker) drop(tell bool) {
	if t.cur == "" {
		return
	}
	id, _, dur, _, send := t.close()
	t.measure(id, dur, func(notchTalkHeard) string { return "thrown away, not sent" })
	if tell && send != nil {
		send("cancelled", map[string]any{"talk_id": id}, nil)
	}
}
