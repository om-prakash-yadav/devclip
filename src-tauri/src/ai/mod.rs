//! AI: on-device embeddings (semantic search), the vector index, hybrid
//! search, and the cloud assistant (Groq, OpenAI, Anthropic, Gemini, OpenRouter).

pub mod assistant;
pub mod client;
pub mod embedder;
pub mod hybrid;
pub mod indexer;
pub mod keystore;
pub mod prompts;
pub mod provider;
pub mod vector_index;
