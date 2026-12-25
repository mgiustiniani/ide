@REQ-IDE-C-MANAGED-RENAME-001 @desktop @native-gui @native-c-rename @functional-requirement @partial
Business Need: Review and manage compiler-backed C renames in the desktop editor
  A C developer can inspect an exact rename plan and authorize only a provider-qualified transformation. An outdated plan or a changed rollback target must preserve the workspace.

  @native-c-rename-legacy
  Scenario: Review an exact C rename with a preview-only daemon
    Given the saved C rename workspace uses a daemon with legacy preview
    When the developer presses F2 and previews a rename of the first file-local function
    Then the preview changes only the first translation unit and Apply is disabled
    When the developer closes the C rename review and workspace
    Then the C rename workspace exits without changing its inputs

  @native-c-rename-authorized
  Scenario: Apply and undo a saved C static function rename with a managed daemon
    Given the saved C rename workspace uses a daemon with managed static function rename
    When the developer presses F2 and previews a rename of the first file-local function
    Then RefactorKit qualifies the exact review for Apply
    When the developer explicitly applies the C rename
    Then only the selected definition and call change and the C sources still compile
    When an external writer changes the renamed C source and the developer invokes Undo from Commands
    Then Undo refuses and preserves the external change
    When the developer restores the reviewed post-image and retries Undo
    Then Undo restores the original C source and the visible editor buffer
    When the developer previews again and the compilation database changes before Apply
    Then the old C rename review cannot change the saved sources
    When the developer closes the C rename review and workspace
    Then the C rename workspace exits with the restored sources and the changed compilation database
