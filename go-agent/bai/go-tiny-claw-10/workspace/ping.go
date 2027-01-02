package main

import (
	"fmt"
	"log"
	"net/http"
)

// ping 探活接口，返回 pong。
func ping(w http.ResponseWriter, _ *http.Request) {
	fmt.Fprintln(w, "pong")
}

func main() {
	http.HandleFunc("/ping", ping)
	log.Println("ping server listening on :8080")
	log.Fatal(http.ListenAndServe(":8080", nil))
}
