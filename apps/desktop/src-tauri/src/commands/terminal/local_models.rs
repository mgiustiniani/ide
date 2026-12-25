use reqwest::redirect::Policy;
use serde::Deserialize;
use std::{collections::HashSet, time::Duration};

const CATALOG_BYTES: usize = 64 * 1024;
const MAX_MODELS: usize = 128;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct LocalModelProfile {
    pub port: u16,
    pub model_id: String,
    pub context_window: u32,
    pub max_tokens: u32,
}

impl LocalModelProfile {
    pub(super) fn validate(&self) -> Result<(), String> {
        if self.port == 0 || !valid_model_id(&self.model_id) {
            return Err("Select a model from a valid local endpoint.".into());
        }
        if !(128..=1_048_576).contains(&self.context_window)
            || !(1..=4_096).contains(&self.max_tokens)
            || self.max_tokens >= self.context_window
        {
            return Err("Enter a valid context size and a smaller output token budget.".into());
        }
        Ok(())
    }

    pub(super) fn endpoint(&self) -> String {
        base_url(self.port)
    }
}

fn base_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}/v1")
}

fn valid_model_id(id: &str) -> bool {
    id.len() <= 256
        && id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && id.bytes().all(|byte| {
            byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'/' | b'.' | b':')
        })
}

#[derive(Deserialize)]
struct Catalog {
    data: Vec<ModelEntry>,
}

#[derive(Deserialize)]
struct ModelEntry {
    id: String,
}

pub(super) async fn discover(port: u16) -> Result<Vec<String>, String> {
    if port == 0 {
        return Err("Enter a valid local server port.".into());
    }
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(2))
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|_| "The local model client is unavailable.")?;
    let mut response = client
        .get(format!("{}/models", base_url(port)))
        .send()
        .await
        .map_err(|_| "The local model endpoint did not respond.")?;
    if !response.status().is_success() {
        return Err(format!("The local model endpoint returned HTTP {}.", response.status().as_u16()));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "The model catalog was interrupted.")? {
        if chunk.len() > CATALOG_BYTES - body.len() {
            return Err("The local model catalog exceeds 64 KiB.".into());
        }
        body.extend_from_slice(&chunk);
    }
    decode_catalog(&body)
}

fn decode_catalog(body: &[u8]) -> Result<Vec<String>, String> {
    let catalog: Catalog = serde_json::from_slice(body).map_err(|_| "The local model catalog is invalid.")?;
    if catalog.data.len() > MAX_MODELS {
        return Err("The local endpoint returned too many models.".into());
    }
    let mut seen = HashSet::new();
    let mut models = Vec::with_capacity(catalog.data.len());
    for ModelEntry { id } in catalog.data {
        if !valid_model_id(&id) || !seen.insert(id.clone()) {
            return Err("The local endpoint returned an invalid or duplicate model ID.".into());
        }
        models.push(id);
    }
    Ok(models)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_catalog_is_read_only_metadata_and_rejects_ambiguous_ids() {
        assert_eq!(
            decode_catalog(br#"{"object":"list","data":[{"id":"local/qwen","object":"model"}]}"#)
                .unwrap(),
            vec!["local/qwen"]
        );
        assert!(decode_catalog(br#"{"data":[]}"#).unwrap().is_empty());
        assert!(decode_catalog(br#"{"data":[{"id":"a"},{"id":"a"}]}"#).is_err());
        assert!(decode_catalog(br#"{"data":[{"id":"--model"}]}"#).is_err());
        assert!(decode_catalog(br#"{"data":[{"id":"draft\rmodel"}]}"#).is_err());
        assert!(decode_catalog(br#"{"models":[{"id":"a"}]}"#).is_err());
    }
}
