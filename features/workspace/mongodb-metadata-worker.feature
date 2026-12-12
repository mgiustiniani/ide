@REQ-IDE-DATABASE-MONGODB-001 @partial @desktop @functional-requirement
Feature: Bound local MongoDB metadata requests
  The internal metadata worker reads only explicitly requested local database names.
  The workbench integration remains planned. Internal process supervision is
  verified separately from these worker boundary scenarios.

  @mongodb-worker-input
  Scenario: Reject remote, credential and mutation requests before connecting
    Given the MongoDB metadata worker has a monitored local endpoint
    When the worker receives unsupported connection and mutation requests
    Then it refuses them without contacting the endpoint
    And a valid local request reaches the endpoint

  @mongodb-worker-stalled
  Scenario: Terminate an isolated worker after a server stops responding
    Given the MongoDB metadata worker is available for a stalled-response test
    When the local test server receives a metadata request and stops responding
    Then the worker has bounded address space and termination closes its connection and reaps it

  @mongodb-worker-stalled
  Scenario: Reject an oversized response without returning partial results
    Given the MongoDB metadata worker is available for a stalled-response test
    When the local test server advertises and sends an oversized response header
    Then the bounded worker exits without returning a partial result

  @mongodb-worker-stalled
  Scenario: Preserve a stricter inherited address-space limit
    Given the MongoDB metadata worker is available for a stalled-response test
    When the worker inherits a stricter address-space limit before a request stalls
    Then the inherited limit is preserved and the worker is reaped
