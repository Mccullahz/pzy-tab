// handler for mock data

package api

import (
	"encoding/json"
	"net/http"

	"github.com/mccullahz/pzy-tab/roasterd/internal/data"
)

func MockDataHandler(w http.ResponseWriter, r *http.Request) {
	mockData := data.GenerateMockData()

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(mockData)
}
