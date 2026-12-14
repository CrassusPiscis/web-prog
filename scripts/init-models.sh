#!/bin/sh
set -eu

ensure_model() {
  if ollama show "$1" >/dev/null 2>&1; then
    echo "Using cached model $1"
    return 0
  fi

  for attempt in 1 2 3; do
    echo "Downloading $1 (attempt $attempt/3)"
    if ollama pull "$1" && ollama show "$1" >/dev/null; then
      return 0
    fi
    if [ "$attempt" != 3 ]; then sleep 5; fi
  done
  echo "Could not install $1. Check connectivity and the model name." >&2
  return 1
}

ensure_model "$RAG_EMBED_MODEL"
ensure_model "$RAG_CHAT_MODEL"
if [ -n "$ROOM_CHAT_MODEL" ] && [ "$ROOM_CHAT_MODEL" != "$RAG_CHAT_MODEL" ]; then
  ensure_model "$ROOM_CHAT_MODEL"
fi
