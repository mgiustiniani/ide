use super::*;
use serde_json::json;
use std::io::Cursor;

#[test]
fn reads_out_of_order_replies_from_one_stream() {
    let responses = RpcResponses::default();
    let first = responses.expect(1).unwrap();
    let second = responses.expect(2).unwrap();
    assert!(matches!(
        responses.expect(3),
        Err(ResponseFailure::UnexpectedId)
    ));
    let reversed = format!(
        "{}\n{}\n",
        json!({"jsonrpc":"2.0","id":2,"result":"second"}),
        json!({"jsonrpc":"2.0","id":1,"result":"first"}),
    );
    let failure = responses.read_replies(Cursor::new(reversed));
    assert_eq!(failure, ResponseFailure::StreamClosed);
    assert_eq!(first.inbox.try_recv().unwrap().unwrap()["result"], "first");
    assert_eq!(
        second.inbox.try_recv().unwrap().unwrap()["result"],
        "second"
    );
}

#[test]
fn an_unmatched_reply_retires_every_pending_request() {
    let responses = RpcResponses::default();
    let first = responses.expect(1).unwrap();
    let second = responses.expect(2).unwrap();
    let failure = responses.read_replies(Cursor::new(
        b"{\"jsonrpc\":\"2.0\",\"id\":99,\"result\":{}}\n",
    ));
    responses.fail(failure);
    assert_eq!(failure, ResponseFailure::UnexpectedId);
    assert_eq!(first.inbox.try_recv().unwrap(), Err(failure));
    assert_eq!(second.inbox.try_recv().unwrap(), Err(failure));
    assert!(matches!(
        responses.expect(3),
        Err(ResponseFailure::UnexpectedId)
    ));
}

#[test]
fn frames_keep_boundaries_and_enforce_the_cap_before_allocating_more() {
    let mut frames = Cursor::new(b"first\nsecond\ntruncated");
    assert_eq!(read_frame(&mut frames).unwrap(), b"first");
    assert_eq!(read_frame(&mut frames).unwrap(), b"second");
    assert_eq!(read_frame(&mut frames), Err(ResponseFailure::StreamClosed));

    let mut at_limit = vec![b'x'; MAX_RESPONSE_BYTES];
    at_limit.push(b'\n');
    assert_eq!(
        read_frame(&mut Cursor::new(&at_limit)).unwrap().len(),
        MAX_RESPONSE_BYTES
    );
    at_limit.insert(MAX_RESPONSE_BYTES, b'x');
    assert_eq!(
        read_frame(&mut Cursor::new(&at_limit)),
        Err(ResponseFailure::ResponseTooLarge)
    );
}
