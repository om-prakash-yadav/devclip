//! Background embedding worker.
//!
//! New clips are queued by the clipboard watcher and embedded on this thread,
//! so neither the UI nor capture ever waits on the model. On startup it also
//! back-fills clips that have no (or an outdated) embedding.

use std::panic::{self, AssertUnwindSafe};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use super::embedder::{self, Embedder, MODEL_ID};
use super::vector_index::VectorIndex;
use crate::clipboard::secrets;
use crate::db::queries::{self, PendingEmbedding};
use crate::db::Db;

const BACKFILL_BATCH: u32 = 16;
/// Let the app finish starting before back-filling.
const STARTUP_DELAY: Duration = Duration::from_secs(3);
/// How often the idle worker checks whether the model can be unloaded.
const IDLE_TICK: Duration = Duration::from_secs(60);

enum Job {
    Clip(i64),
    Backfill,
}

/// Handle used to queue work for the indexer thread.
#[derive(Clone)]
pub struct Indexer {
    tx: Sender<Job>,
}

impl Indexer {
    /// Queue a newly captured (or re-copied) clip for embedding.
    pub fn enqueue(&self, id: i64) {
        if self.tx.send(Job::Clip(id)).is_err() {
            log::warn!("indexer thread is not running; clip {id} not embedded");
        }
    }
}

/// Callback fired whenever indexing progress changes (for UI status).
pub type ProgressListener = Arc<dyn Fn() + Send + Sync>;

pub fn spawn(db: Db, embedder: Arc<Embedder>, index: Arc<VectorIndex>, on_progress: ProgressListener) -> Indexer {
    let (tx, rx) = mpsc::channel();
    let worker = Worker { db, embedder, index, on_progress, backfill_incomplete: false };
    let spawned = thread::Builder::new().name("devclip-indexer".into()).spawn(move || worker.run(rx));
    if let Err(err) = spawned {
        log::error!("failed to start indexer thread: {err}");
    }
    let _ = tx.send(Job::Backfill);
    Indexer { tx }
}

struct Worker {
    db: Db,
    embedder: Arc<Embedder>,
    index: Arc<VectorIndex>,
    on_progress: ProgressListener,
    /// Set when a back-fill stopped early (e.g. model download failed) so it
    /// is retried after the next successful embedding.
    backfill_incomplete: bool,
}

impl Worker {
    fn run(mut self, rx: Receiver<Job>) {
        self.load_index();
        thread::sleep(STARTUP_DELAY);
        log::info!("indexer started");

        loop {
            let job = match rx.recv_timeout(IDLE_TICK) {
                Ok(job) => job,
                Err(RecvTimeoutError::Timeout) => {
                    self.embedder.unload_if_idle();
                    continue;
                }
                Err(RecvTimeoutError::Disconnected) => break,
            };
            let outcome = panic::catch_unwind(AssertUnwindSafe(|| self.handle(job)));
            if outcome.is_err() {
                log::error!("indexer recovered from a panic while embedding");
            }
        }
        log::info!("indexer stopped");
    }

    /// Populate the in-memory index from embeddings already stored in SQLite.
    fn load_index(&self) {
        let stored = match queries::embeddings(&self.db.conn(), MODEL_ID) {
            Ok(rows) => rows,
            Err(err) => {
                log::error!("could not load stored embeddings: {err}");
                return;
            }
        };
        let total = stored.len();
        let vectors: Vec<(i64, Vec<f32>)> = stored
            .into_iter()
            .filter_map(|(id, blob)| embedder::from_blob(&blob).map(|v| (id, v)))
            .collect();
        if vectors.len() != total {
            log::warn!("ignored {} malformed stored embeddings", total - vectors.len());
        }
        log::info!("loaded {} embeddings into the vector index", vectors.len());
        self.index.replace_all(vectors);
        (self.on_progress)();
    }

    fn handle(&mut self, job: Job) {
        match job {
            Job::Clip(id) => {
                let pending = match queries::pending_embedding(&self.db.conn(), id, MODEL_ID) {
                    Ok(Some(pending)) => pending,
                    Ok(None) => return, // deleted, or already embedded (a re-copy)
                    Err(err) => {
                        log::warn!("could not load clip {id} for embedding: {err}");
                        return;
                    }
                };
                if self.embed_and_store(vec![pending]) && self.backfill_incomplete {
                    self.backfill();
                }
            }
            Job::Backfill => self.backfill(),
        }
    }

    fn backfill(&mut self) {
        self.backfill_incomplete = false;
        let mut embedded = 0usize;
        loop {
            let batch = match queries::pending_embeddings(&self.db.conn(), MODEL_ID, BACKFILL_BATCH) {
                Ok(batch) => batch,
                Err(err) => {
                    log::warn!("could not list clips to back-fill: {err}");
                    self.backfill_incomplete = true;
                    return;
                }
            };
            if batch.is_empty() {
                break;
            }
            let count = batch.len();
            if !self.embed_and_store(batch) {
                self.backfill_incomplete = true;
                return;
            }
            embedded += count;
        }
        if embedded > 0 {
            log::info!("back-filled embeddings for {embedded} clips");
        }
    }

    /// Embed a batch and persist it. Returns false if embedding failed.
    fn embed_and_store(&self, batch: Vec<PendingEmbedding>) -> bool {
        // Secrets never enter the vector space: sensitive clips are embedded
        // from their masked text.
        let texts: Vec<String> = batch
            .iter()
            .map(|p| if p.is_sensitive { secrets::mask(&p.content) } else { p.content.clone() })
            .collect();

        let vectors = match self.embedder.embed_documents(&texts) {
            Ok(vectors) if vectors.len() == batch.len() => vectors,
            Ok(vectors) => {
                log::error!("embedder returned {} vectors for {} inputs", vectors.len(), batch.len());
                return false;
            }
            Err(err) => {
                log::warn!("embedding skipped: {err}");
                (self.on_progress)();
                return false;
            }
        };

        let mut all_stored = true;
        {
            let conn = self.db.conn();
            for (clip, vector) in batch.iter().zip(&vectors) {
                if let Err(err) = queries::set_embedding(&conn, clip.id, &embedder::to_blob(vector), MODEL_ID) {
                    log::warn!("could not store embedding for clip {}: {err}", clip.id);
                    all_stored = false;
                }
            }
        }
        for (clip, vector) in batch.into_iter().zip(vectors) {
            self.index.upsert(clip.id, vector);
        }
        (self.on_progress)();
        // A storage failure would leave clips pending forever; stop the back-fill.
        all_stored
    }
}
