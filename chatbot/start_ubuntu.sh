#!/bin/bash
# chatbot/start_ubuntu.sh
# Startskript für Ubuntu mit RTX 4070

export OLLAMA_NUM_GPU=99
export CUDA_VISIBLE_DEVICES=0

# Lokaler Ollama ("Lokal" im Adminpanel). Weitere Ollama-Server je Aufgabe im Adminpanel einstellen.
export LLM_BASE_URL="${LLM_BASE_URL:-http://127.0.0.1:11434}"
export LLM_CHAT_MODEL=llama3.1:8b
# Embedding wie am Server eingestellt (server/.env): Index und Abfragen brauchen dasselbe Modell
server_setting() { sed -n "s/^$1=//p" "$(dirname "$0")/../server/.env" 2>/dev/null | tail -n 1 | tr -d "\"'\r"; }
export LLM_EMBED_MODEL="${LLM_EMBED_MODEL:-$(server_setting LLM_EMBED_MODEL)}"
export LLM_EMBED_MODEL="${LLM_EMBED_MODEL:-mxbai-embed-large}"
export LLM_EMBED_NUM_GPU="${LLM_EMBED_NUM_GPU:-$(server_setting LLM_EMBED_NUM_GPU)}"

export LLM_CHAT_TIMEOUT_MS=60000
export LLM_SIM_TIMEOUT_MS=300000
export LLM_EMBED_TIMEOUT_MS=30000

export LLM_NUM_CTX=8192
export LLM_NUM_BATCH=512

export RAG_DIM=1024
export RAG_TOP_K=5
export RAG_MAX_CTX=2500
export RAG_SCORE_THRESHOLD=0.35

export CHATBOT_DEBUG=1
export CHATBOT_PROFILE=llama_8b_gpu

cd "$(dirname "$0")"

echo "=== EINFO Chatbot Server ==="
echo "Modell: $LLM_CHAT_MODEL"
echo "Embedding: $LLM_EMBED_MODEL"
echo "RAG-Dim: $RAG_DIM"
echo ""

node server/index.js
