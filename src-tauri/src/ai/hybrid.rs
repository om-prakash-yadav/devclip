//! Hybrid ranking: Reciprocal Rank Fusion of keyword (FTS5/BM25) and
//! semantic (cosine) result lists.
//!
//! RRF only uses each list's rank order, so the two incomparable score
//! scales (BM25 vs cosine) never need calibrating against each other. A clip
//! found by both retrievers naturally outranks one found by only one.

use std::collections::HashMap;

use serde::Serialize;

/// Standard RRF damping constant (Cormack et al., 2009).
const RRF_K: f32 = 60.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MatchKind {
    Keyword,
    Semantic,
    Both,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Fused {
    pub id: i64,
    pub score: f32,
    pub kind: MatchKind,
}

/// Merge ranked keyword ids with ranked `(id, similarity)` semantic hits.
pub fn fuse(keyword: &[i64], semantic: &[(i64, f32)], limit: usize) -> Vec<Fused> {
    let mut merged: HashMap<i64, Fused> = HashMap::new();

    for (rank, &id) in keyword.iter().enumerate() {
        let entry = merged.entry(id).or_insert(Fused { id, score: 0.0, kind: MatchKind::Keyword });
        entry.score += rrf(rank);
    }
    for (rank, &(id, _similarity)) in semantic.iter().enumerate() {
        let entry = merged.entry(id).or_insert(Fused { id, score: 0.0, kind: MatchKind::Semantic });
        if entry.kind == MatchKind::Keyword {
            entry.kind = MatchKind::Both;
        }
        entry.score += rrf(rank);
    }

    let mut results: Vec<Fused> = merged.into_values().collect();
    // Ties (e.g. rank 1 in each list) go to the newer clip (higher id).
    results.sort_by(|a, b| b.score.total_cmp(&a.score).then(b.id.cmp(&a.id)));
    results.truncate(limit);
    results
}

fn rrf(rank: usize) -> f32 {
    1.0 / (RRF_K + rank as f32 + 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clips_found_by_both_rank_first() {
        let fused = fuse(&[1, 2, 3], &[(4, 0.9), (2, 0.8)], 10);
        assert_eq!(fused[0].id, 2);
        assert_eq!(fused[0].kind, MatchKind::Both);
        let kinds: HashMap<i64, MatchKind> = fused.iter().map(|f| (f.id, f.kind)).collect();
        assert_eq!(kinds[&1], MatchKind::Keyword);
        assert_eq!(kinds[&4], MatchKind::Semantic);
        assert_eq!(fused.len(), 4);
    }

    #[test]
    fn semantic_only_results_still_surface() {
        let fused = fuse(&[], &[(7, 0.5), (3, 0.4)], 10);
        assert_eq!(fused.iter().map(|f| f.id).collect::<Vec<_>>(), [7, 3]);
        assert!(fused.iter().all(|f| f.kind == MatchKind::Semantic));
    }

    #[test]
    fn respects_limit_and_breaks_ties_by_recency() {
        let fused = fuse(&[5], &[(9, 0.7)], 1);
        assert_eq!(fused.len(), 1);
        assert_eq!(fused[0].id, 9);
    }
}
