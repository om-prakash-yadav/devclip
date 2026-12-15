//! Clipboard capture: background watcher, content classifier, secret guard,
//! and the writer used to paste clips back into other apps.

pub mod classifier;
pub mod image;
pub mod platform;
pub mod secrets;
pub mod watcher;
pub mod writer;
