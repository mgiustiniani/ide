//! Hashes a closed editor capture using the RefactorKit overlay protocol.
use super::java_navigation::Document;
use sha2::{Digest, Sha256};

pub(super) fn hash(documents: &[Document]) -> String {
    let mut ordered: Vec<_> = documents.iter().collect();
    ordered.sort_unstable_by(|a, b| a.path.encode_utf16().cmp(b.path.encode_utf16()));
    let mut hasher = Sha256::new();
    for document in ordered {
        for field in [
            &document.path,
            &document.version.to_string(),
            &document.text,
        ] {
            hasher.update(field.as_bytes());
            hasher.update([0]);
        }
    }
    format!("{:x}", hasher.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hashes_utf16_path_order_versions_and_exact_utf8_contents() {
        let documents = vec![
            Document {
                path: "a/\u{e000}.java".into(),
                version: 2,
                text: "class A {}\n".into(),
            },
            Document {
                path: "a/😀.java".into(),
                version: 12,
                text: "// 😀\r\n".into(),
            },
        ];
        assert_eq!(
            hash(&documents),
            "a2b51cecb9b48d9064ae30405012d6f7173c2257b1eed358f45792de0dfcaa97"
        );
    }

    #[test]
    #[ignore = "manual release-mode overlay hashing measurement"]
    fn measure_maximum_capture_hash() {
        let text = "a".repeat(64 * 1024);
        let documents: Vec<_> = (0..128)
            .map(|index| Document {
                path: format!("src/File{index:03}.java"),
                version: 1,
                text: text.clone(),
            })
            .collect();
        for _ in 0..3 {
            std::hint::black_box(hash(&documents));
        }
        let mut samples = Vec::new();
        for _ in 0..20 {
            let started = std::time::Instant::now();
            std::hint::black_box(hash(&documents));
            samples.push(started.elapsed().as_micros());
        }
        samples.sort_unstable();
        eprintln!(
            "8 MiB overlay hash: median {} µs, range {}–{} µs",
            samples[10], samples[0], samples[19]
        );
    }
}
