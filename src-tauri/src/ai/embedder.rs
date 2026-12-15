//! Lazily loaded local text-embedding model (all-MiniLM-L6-v2 via fastembed).
//!
//! The ONNX model (~90 MB) is downloaded once into the app data directory on
//! first use; afterwards everything runs offline. It is loaded only when a
//! clip needs embedding or a search needs a query vector, and unloaded again
//! after a period of inactivity to keep resident memory low.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use fastembed::{EmbeddingModel, InitOptions, TextEmbedding};
use serde::Serialize;

/// Stored next to each embedding so a future model change triggers re-indexing.
pub const MODEL_ID: &str = "all-MiniLM-L6-v2";
pub const DIM: usize = 384;
/// The model attends to ~256 word pieces; longer input only costs time.
const MAX_EMBED_CHARS: usize = 2_000;
const MAX_TOKENS: usize = 256;
/// Embedding is background work: keep it from saturating the CPU.
const INTRA_THREADS: usize = 2;
const IDLE_UNLOAD_AFTER: Duration = Duration::from_secs(10 * 60);
const RETRY_FAILED_AFTER: Duration = Duration::from_secs(60);
/// hf-hub cache folder for `Qdrant/all-MiniLM-L6-v2-onnx`.
const MODEL_CACHE_FOLDER: &str = "models--Qdrant--all-MiniLM-L6-v2-onnx";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelState {
    /// Not in memory (never used yet, or unloaded after idling).
    NotLoaded,
    /// First-run download from Hugging Face in progress.
    Downloading,
    /// Loading the cached model from disk.
    Loading,
    Ready,
    Failed,
}

type StateListener = Box<dyn Fn(ModelState) + Send + Sync>;

struct Inner {
    model: Option<TextEmbedding>,
    last_used: Instant,
    failed_at: Option<Instant>,
}

pub struct Embedder {
    cache_dir: PathBuf,
    inner: Mutex<Inner>,
    /// Kept outside `inner` so it can be read while a slow load holds `inner`.
    state: Mutex<(ModelState, Option<String>)>,
    on_state_change: Option<StateListener>,
}

impl Embedder {
    pub fn new(cache_dir: PathBuf, on_state_change: Option<StateListener>) -> Self {
        Self {
            cache_dir,
            inner: Mutex::new(Inner { model: None, last_used: Instant::now(), failed_at: None }),
            state: Mutex::new((ModelState::NotLoaded, None)),
            on_state_change,
        }
    }

    pub fn state(&self) -> ModelState {
        lock(&self.state).0
    }

    pub fn last_error(&self) -> Option<String> {
        lock(&self.state).1.clone()
    }

    /// True when the model files are already on disk, so loading is fast and offline.
    pub fn is_cached(&self) -> bool {
        is_model_cached(&self.cache_dir)
    }

    /// Embed documents for indexing. Loads (and, on first run, downloads) the
    /// model if needed, so this may block for a long time: call it only from
    /// the background indexer thread.
    pub fn embed_documents(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
        let prepared: Vec<&str> = texts.iter().map(|t| truncate_chars(t, MAX_EMBED_CHARS)).collect();
        let mut inner = lock(&self.inner);
        self.ensure_loaded(&mut inner)?;
        let Some(model) = inner.model.as_mut() else {
            return Err("embedding model unavailable".into());
        };
        let mut vectors = model.embed(prepared, None).map_err(|e| format!("embedding failed: {e}"))?;
        inner.last_used = Instant::now();
        for v in &mut vectors {
            normalize(v);
        }
        Ok(vectors)
    }

    /// Embed a search query, or return `None` when semantic search is not
    /// available right now (model still downloading, or failed). Never
    /// triggers a download, so search latency stays bounded.
    pub fn embed_query(&self, query: &str) -> Option<Vec<f32>> {
        match self.state() {
            ModelState::Ready => {}
            ModelState::NotLoaded if self.is_cached() => {}
            _ => return None,
        }
        match self.embed_documents(&[query.to_owned()]) {
            Ok(mut vectors) => vectors.pop(),
            Err(err) => {
                log::warn!("query embedding failed: {err}");
                None
            }
        }
    }

    /// Free the model's memory if it has not been used for a while.
    pub fn unload_if_idle(&self) {
        // try_lock: if the model is busy it is, by definition, not idle.
        let Ok(mut inner) = self.inner.try_lock() else { return };
        if inner.model.is_some() && inner.last_used.elapsed() >= IDLE_UNLOAD_AFTER {
            inner.model = None;
            self.set_state(ModelState::NotLoaded, None);
            log::info!("embedding model unloaded after idling");
        }
    }

    fn ensure_loaded(&self, inner: &mut MutexGuard<'_, Inner>) -> Result<(), String> {
        if inner.model.is_some() {
            return Ok(());
        }
        if let Some(failed_at) = inner.failed_at {
            if failed_at.elapsed() < RETRY_FAILED_AFTER {
                return Err(self.last_error().unwrap_or_else(|| "embedding model failed to load".into()));
            }
        }

        let cached = self.is_cached();
        self.set_state(if cached { ModelState::Loading } else { ModelState::Downloading }, None);
        log::info!(
            "{} embedding model {MODEL_ID} (cache: {})",
            if cached { "loading" } else { "downloading" },
            self.cache_dir.display()
        );
        let started = Instant::now();

        if let Err(err) = std::fs::create_dir_all(&self.cache_dir) {
            log::warn!("could not create model cache dir: {err}");
        }
        let options = InitOptions::new(EmbeddingModel::AllMiniLML6V2)
            .with_cache_dir(self.cache_dir.clone())
            .with_max_length(MAX_TOKENS)
            .with_intra_threads(INTRA_THREADS)
            .with_show_download_progress(false);

        match TextEmbedding::try_new(options) {
            Ok(model) => {
                inner.model = Some(model);
                inner.failed_at = None;
                inner.last_used = Instant::now();
                self.set_state(ModelState::Ready, None);
                log::info!("embedding model ready in {:.1}s", started.elapsed().as_secs_f32());
                Ok(())
            }
            Err(err) => {
                let message = format!("could not load embedding model: {err}");
                log::error!("{message}");
                inner.failed_at = Some(Instant::now());
                self.set_state(ModelState::Failed, Some(message.clone()));
                Err(message)
            }
        }
    }

    fn set_state(&self, state: ModelState, error: Option<String>) {
        let changed = {
            let mut current = lock(&self.state);
            let changed = current.0 != state;
            *current = (state, error);
            changed
        };
        if changed {
            if let Some(listener) = &self.on_state_change {
                listener(state);
            }
        }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn is_model_cached(cache_dir: &Path) -> bool {
    let snapshots = cache_dir.join(MODEL_CACHE_FOLDER).join("snapshots");
    std::fs::read_dir(snapshots).map(|mut entries| entries.next().is_some()).unwrap_or(false)
}

fn truncate_chars(text: &str, max_chars: usize) -> &str {
    match text.char_indices().nth(max_chars) {
        Some((byte_index, _)) => &text[..byte_index],
        None => text,
    }
}

/// Scale to unit length so cosine similarity becomes a plain dot product.
pub fn normalize(v: &mut [f32]) {
    let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm > f32::EPSILON {
        v.iter_mut().for_each(|x| *x /= norm);
    }
}

pub fn to_blob(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}

pub fn from_blob(bytes: &[u8]) -> Option<Vec<f32>> {
    if bytes.len() != DIM * 4 {
        return None;
    }
    Some(
        bytes
            .chunks_exact(4)
            .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blob_roundtrip_and_validation() {
        let v: Vec<f32> = (0..DIM).map(|i| i as f32 * 0.5).collect();
        assert_eq!(from_blob(&to_blob(&v)), Some(v));
        assert_eq!(from_blob(&[0u8; 12]), None);
    }

    #[test]
    fn normalize_makes_unit_vectors() {
        let mut v = vec![3.0, 4.0];
        normalize(&mut v);
        assert!((v[0] - 0.6).abs() < 1e-6 && (v[1] - 0.8).abs() < 1e-6);
        let mut zero = vec![0.0, 0.0];
        normalize(&mut zero);
        assert_eq!(zero, vec![0.0, 0.0]);
    }

    #[test]
    fn truncation_respects_char_boundaries() {
        assert_eq!(truncate_chars("héllo", 2), "hé");
        assert_eq!(truncate_chars("abc", 10), "abc");
    }

    /// Downloads the real model (~90 MB) on first run, so it is opt-in:
    /// `cargo test semantic_relevance -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn semantic_relevance() {
        let cache = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target").join("fastembed-test-cache");
        let embedder = Embedder::new(cache, None);
        let docs = [
            "Bind for 0.0.0.0:8080 failed: port is already allocated",
            "SELECT id, email FROM users WHERE created_at > now() - interval '7 days'",
            "const [state, setState] = useState(false);",
            "Remember to buy milk and eggs",
            "Error: connect ECONNREFUSED 127.0.0.1:5432",
        ]
        .map(String::from);
        let vectors = embedder.embed_documents(&docs).expect("embed docs");
        for query in ["docker port error", "postgres connection refused", "recent signups sql", "react hook"] {
            let q = embedder.embed_query(query).expect("embed query");
            println!("\nquery: {query}");
            let mut scored: Vec<(f32, &String)> =
                vectors.iter().zip(&docs).map(|(v, d)| (dot(&q, v), d)).collect();
            scored.sort_by(|a, b| b.0.total_cmp(&a.0));
            for (score, doc) in scored {
                println!("  {score:.3}  {doc}");
            }
        }
    }

    fn dot(a: &[f32], b: &[f32]) -> f32 {
        a.iter().zip(b).map(|(x, y)| x * y).sum()
    }
}
