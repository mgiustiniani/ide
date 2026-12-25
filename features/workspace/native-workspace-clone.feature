@REQ-IDE-WORKSPACE-CLONE-001 @desktop @native-gui @functional-requirement @resilience @partial
Business Need: Clone a Git repository and open its workspace explicitly
  The desktop creates a checkout in the folder selected by the person.
  Cancellation and a competing destination preserve the original workspace.

  Scenario: Open a completed local clone from Welcome
    Given the native IDE has a real Git repository nearby and an empty editor
    When the person cancels the destination chooser and then clones the local repository
    Then the checkout keeps the original commit and opens only when the person asks

  Scenario: Cancel a live transfer and preserve a draft on opening refusal
    Given the native IDE has a real Git repository nearby and an empty editor
    When the person cancels a held Git transfer and retries from the command palette with a draft open
    Then the retry clones from the server and opening it preserves the draft
