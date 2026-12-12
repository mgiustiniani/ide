use super::*;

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
