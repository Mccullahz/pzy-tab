package httpx

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestDecodeJSONRejectsTrailingData(t *testing.T) {
	var v map[string]any
	for _, body := range []string{`{"a":1}x`, `{"a":1}{}`, `{"a":1} 2`} {
		if err := DecodeJSON(strings.NewReader(body), &v, false); err == nil {
			t.Errorf("%q: trailing data accepted", body)
		}
	}
	if err := DecodeJSON(strings.NewReader("{\"a\":1}\n  "), &v, false); err != nil {
		t.Errorf("trailing whitespace rejected: %v", err)
	}
}

func TestDecodeJSONUnknownFields(t *testing.T) {
	var v struct {
		A int `json:"a"`
	}
	if err := DecodeJSON(strings.NewReader(`{"a":1,"b":2}`), &v, false); err != nil {
		t.Errorf("lenient decode failed: %v", err)
	}
	if err := DecodeJSON(strings.NewReader(`{"a":1,"b":2}`), &v, true); err == nil {
		t.Error("strict decode accepted an unknown field")
	}
}

func TestDecodeStatusMapsMaxBytes(t *testing.T) {
	rec := httptest.NewRecorder()
	body := http.MaxBytesReader(rec, io.NopCloser(strings.NewReader(`{"a":"`+strings.Repeat("x", 100)+`"}`)), 10)
	var v map[string]any
	err := DecodeJSON(body, &v, false)
	if err == nil || DecodeStatus(err) != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized body: err=%v status=%d", err, DecodeStatus(err))
	}
	if DecodeStatus(io.ErrUnexpectedEOF) != http.StatusBadRequest {
		t.Fatal("ordinary decode error should be 400")
	}
}
