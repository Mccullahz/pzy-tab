// Package httpx holds the small request-decoding helpers shared by the
// browser-facing handlers (internal/api) and the order board (internal/sync).
package httpx

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
)

// ErrTrailingData means the body held something after the first JSON value.
var ErrTrailingData = errors.New("unexpected data after JSON value")

// DecodeJSON decodes exactly one JSON value from r into v. Anything other than
// whitespace after it is rejected, so `{"a":1}garbage` and `{}{}` fail. With
// disallowUnknown, fields v does not declare are rejected too.
func DecodeJSON(r io.Reader, v any, disallowUnknown bool) error {
	dec := json.NewDecoder(r)
	if disallowUnknown {
		dec.DisallowUnknownFields()
	}
	if err := dec.Decode(v); err != nil {
		return err
	}
	var extra json.RawMessage
	switch err := dec.Decode(&extra); {
	case err == io.EOF:
		return nil
	case isTooLarge(err):
		return err
	default:
		return ErrTrailingData
	}
}

// DecodeStatus maps a DecodeJSON error to an HTTP status: 413 when the body hit
// the http.MaxBytesReader cap, 400 for anything else.
func DecodeStatus(err error) int {
	if isTooLarge(err) {
		return http.StatusRequestEntityTooLarge
	}
	return http.StatusBadRequest
}

// WriteDecodeError writes the short plain-text error for a failed decode.
func WriteDecodeError(w http.ResponseWriter, err error, msg string) {
	code := DecodeStatus(err)
	if code == http.StatusRequestEntityTooLarge {
		msg = "request body too large"
	}
	http.Error(w, msg, code)
}

func isTooLarge(err error) bool {
	var mbe *http.MaxBytesError
	return errors.As(err, &mbe)
}
