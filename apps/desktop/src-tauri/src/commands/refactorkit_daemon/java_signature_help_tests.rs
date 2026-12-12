use super::*;

#[test]
fn open_call_is_negotiated_and_requires_the_synthetic_proof_marker() {
    let capabilities = json!({"methods":[{"name":"intelligence.query","features":{"javaImmutableEditorOverlayOpenCallSignatureHelp":true}}]});
    assert!(supports_open_call(&capabilities));
    assert!(!supports_open_call(&json!({"methods":[]})));
    let ready = json!({"status":"ready","openCallResolution":"unique-synthetic-completion"});
    assert!(valid_open_call_marker(&ready, true));
    assert!(!valid_open_call_marker(&ready, false));
    assert!(!valid_open_call_marker(&json!({"status":"ready"}), true));
    assert!(!valid_open_call_marker(
        &json!({"status":"ready","openCallResolution":"other"}),
        true
    ));
    assert!(valid_open_call_marker(&json!({"status":"refused"}), true));
}

#[test]
fn open_call_retry_has_a_distinct_bounded_request_id() {
    let id = open_call_retry_id(&"x".repeat(128));
    assert_ne!(id, "x".repeat(128));
    assert!(id.len() <= 128);
    assert_ne!(open_call_retry_id(&id), id);
}

#[test]
fn accepts_utf16_parameter_spans_and_rejects_split_surrogates() {
    let mut response = json!({
        "signatures": [{
            "label": "void test(😀Input value, int other)",
            "parameters": [{"labelStart":10,"labelEnd":23},{"labelStart":25,"labelEnd":34}]
        }],
        "activeSignature": 0, "activeParameter": 1
    });
    assert!(signature(&response).is_some());
    response["signatures"][0]["parameters"][0]["labelStart"] = json!(11);
    assert!(signature(&response).is_none());
    response["signatures"][0]["parameters"][0]["labelStart"] = json!(10);
    response["activeParameter"] = json!(2);
    assert!(signature(&response).is_none());
}

#[test]
fn zero_arguments_require_explicit_null_active_parameter() {
    let mut response = json!({
        "signatures": [{"label":"int count()","parameters":[]}],
        "activeSignature":0, "activeParameter":null
    });
    assert!(signature(&response).is_some());
    response.as_object_mut().unwrap().remove("activeParameter");
    assert!(signature(&response).is_none());
}
