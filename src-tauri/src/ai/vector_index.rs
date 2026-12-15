//! In-memory index of clip embeddings for brute-force cosine search.
//!
//! History is capped at a few thousand clips, so a linear scan over
//! unit-length vectors (≈7.7 MB for 5 000 × 384 f32) takes well under a
//! millisecond-scale budget and needs no approximate index.

use std::collections::HashMap;
use std::sync::{RwLock, RwLockReadGuard, RwLockWriteGuard};

#[derive(Default)]
pub struct VectorIndex {
    entries: RwLock<HashMap<i64, Vec<f32>>>,
}

impl VectorIndex {
    pub fn replace_all(&self, entries: impl IntoIterator<Item = (i64, Vec<f32>)>) {
        *self.write() = entries.into_iter().collect();
    }

    pub fn upsert(&self, id: i64, vector: Vec<f32>) {
        self.write().insert(id, vector);
    }

    pub fn remove(&self, ids: &[i64]) {
        let mut entries = self.write();
        for id in ids {
            entries.remove(id);
        }
    }

    pub fn len(&self) -> usize {
        self.read().len()
    }

    /// Top `k` clips by cosine similarity (vectors are unit length, so this
    /// is a dot product), keeping only those scoring at least `min_score`.
    pub fn search(&self, query: &[f32], k: usize, min_score: f32) -> Vec<(i64, f32)> {
        let entries = self.read();
        let mut scored: Vec<(i64, f32)> = entries
            .iter()
            .filter(|(_, v)| v.len() == query.len())
            .map(|(&id, v)| (id, dot(query, v)))
            .filter(|&(_, score)| score >= min_score)
            .collect();
        scored.sort_unstable_by(|a, b| b.1.total_cmp(&a.1));
        scored.truncate(k);
        scored
    }

    fn read(&self) -> RwLockReadGuard<'_, HashMap<i64, Vec<f32>>> {
        self.entries.read().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn write(&self) -> RwLockWriteGuard<'_, HashMap<i64, Vec<f32>>> {
        self.entries.write().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranks_by_similarity_with_threshold() {
        let index = VectorIndex::default();
        index.upsert(1, vec![1.0, 0.0]);
        index.upsert(2, vec![0.6, 0.8]);
        index.upsert(3, vec![0.0, 1.0]);
        let hits = index.search(&[1.0, 0.0], 10, 0.5);
        assert_eq!(hits.iter().map(|h| h.0).collect::<Vec<_>>(), [1, 2]);
        index.remove(&[1]);
        assert_eq!(index.search(&[1.0, 0.0], 1, 0.0)[0].0, 2);
        assert_eq!(index.len(), 2);
    }
}
