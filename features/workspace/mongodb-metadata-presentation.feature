@REQ-IDE-DATABASE-MONGODB-002 @partial @desktop @functional-requirement
Feature: Browse a trusted local MongoDB server
  The presentation must not show results from a retired workspace or treat
  cancellation as proof that a worker has stopped.

  @mongodb-presentation
  Scenario: A late result cannot return to a retired workspace
    Given a MongoDB metadata presentation with a controlled provider
    When the person trusts and requests local database names
    And the workspace changes before the provider responds
    And the provider finishes the retired request
    Then no database names are presented and the request is cancelled

  @local-mongo-browser @native-gui @e2e
  Scenario: Browse local databases, collections and documents with scoped consent
    Given the native MongoDB browser has an isolated workspace and server
    When the person lists names from the local MongoDB server
    Then the workbench shows the local database name
    When the person selects and authorizes listing collections in the local database
    Then the workbench shows collection names from the selected database
    When the person selects and authorizes a sample from the startup log collection
    Then the workbench shows the sample in canonical Extended JSON
    When the person requests a missing ID and then the exact ID of the sampled document
    Then the workbench shows only the matching document after fresh consent for each ID
    When the person chooses index inspection and grants fresh consent for the collection
    Then the workbench shows the index name, ordered keys and options for that collection
    When the person reloads and opens the MongoDB browser again
    Then the previous names and sample are hidden and fresh consent is required
    When the person lists names from the local MongoDB server
    Then the workbench shows the local database name
    And the native provider refuses the previous page identity
    And the database IDE closes cleanly
