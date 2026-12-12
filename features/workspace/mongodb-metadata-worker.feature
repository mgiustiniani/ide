@REQ-IDE-DATABASE-MONGODB-001 @partial @desktop @functional-requirement
Feature: Bound local MongoDB metadata requests
  The internal metadata worker reads only explicitly requested local database names.
  The workbench integration and process supervision remain planned.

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
    Then terminating the worker closes its connection and reaps the process
