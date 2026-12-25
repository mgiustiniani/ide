# Workspace Terminal Runtime

Implemented Linux interactions. Behavior, bounds and limitations: [ARC42 section 6.7](../runtime-reference.md).

```mermaid
sequenceDiagram
    actor Person
    participant Agent as Agent Workbench
    participant UI as Terminal panel and raw xterm
    participant Sessions as Harness session port
    participant Controller as Web-core terminal controller
    participant Native as Native PTY session manager
    participant Shell as Shell and owned OS-session jobs
    participant Harness as Installed agent process
    participant History as Native conversation adapter
    participant Codex as Codex App Server
    participant Pi as Separately configured Pi terminal
    participant Models as Local model service
    Person->>UI: Confirm trust and choose New terminal
    UI->>Controller: Start with workspace and renderer identity
    Controller->>Native: Typed start request
    Native->>Native: Validate registered root, directory and shell
    Native->>Shell: Spawn interactive shell in a real PTY
    Native-->>Controller: Actual PID, state and session identity
    opt Find or refresh installed agents
        Person->>Agent: Refresh agents
        Agent->>Controller: Request discovery for the current renderer
        Controller->>Native: Read current harnesses for the attached terminal service
        Native-->>Controller: Choices with discovery identities, existing sessions retained
        Controller-->>Agent: Publish current choices
    end
    opt Send a first message or a read-only follow-up
        Person->>Agent: Submit the entered text
        Agent->>Controller: Submit with current workspace and agent authority
        Controller->>History: Register an owned turn
        alt First message
            History->>Codex: Start a persistent conversation
        else Follow-up
            History->>Codex: Verify workspace history and resume the selected conversation
        end
        Codex-->>History: Conversation identity, workspace and read-only policy
        History->>History: Verify policy and recheck workspace and executable authority
        History->>Codex: Start the turn
        Codex-->>History: Accepted turn and correlated text updates
        History-->>Agent: Publish current progress through the adapter
        opt Stop requested
            Person->>Agent: Stop Codex turn
            Agent->>History: Request interruption of the captured turn
            History->>Codex: Interrupt the exact provider turn
        end
        Codex-->>History: Final turn state
        History->>History: Reap the owned process and recheck authority
        History-->>Agent: Return confirmed conversation and turn outcome
        Agent->>Controller: Request saved messages for the confirmed conversation
    end
    opt Inspect saved agent conversations
        Person->>Agent: Show conversations or open a saved transcript
        Agent->>Controller: Request history for the selected provider
        Controller->>History: Capture workspace and executable authority
        History->>Codex: Start an owned stdio process and read stored history
        Codex-->>History: Workspace-filtered summaries or saved text
        History->>History: Check scope and authority, then retire process
        History-->>Controller: Bounded conversation result or refusal
        Controller-->>Agent: Publish only while the selection is current
    end
    opt Start a discovered agent
        Person->>Agent: Choose an agent
        Agent->>Controller: Start with the captured discovery identity
        Controller->>Native: Request launch for the current terminal authority
        alt Executable matches discovery
            Native->>Harness: Start the selected executable in an owned PTY
        else Executable changed or discovery retired
            Native-->>Controller: Ask the person to refresh before launching
        end
    end
    opt Configure an agent terminal for a local model
        Person->>Agent: Discover models on the selected loopback port
        Agent->>Controller: Request catalog for the current trusted workspace
        Controller->>Native: Capture workspace and terminal authority
        Native->>Models: GET /v1/models
        Native-->>Controller: Return catalog after authority recheck
        Controller-->>Agent: Publish current model choices
        Person->>Agent: Choose a model and start its terminal
        Agent->>Controller: Request launch with captured selection
        Controller->>Native: Start configured harness with discovery identity
        Native->>Models: Confirm the selected model is available
        Native->>Native: Confirm current discovery and executable before starting
        Native->>Pi: Start owned PTY with a private profile
        Pi->>Models: Request inference using the selected model
    end
    loop Current session
        Shell-->>Native: Raw terminal output
        Controller->>Native: Read from checked byte cursor
        Native-->>Controller: Bounded bytes, cursor range and process status
        Controller-->>UI: Accepted raw bytes
    end
    Person->>UI: Keyboard input, paste, Ctrl+C or resize
    UI->>Controller: Raw bytes or latest geometry
    Controller->>Native: Nonblocking write or serialized resize
    Native->>Shell: PTY input or actual dimensions
    Native-->>Controller: Accepted byte count or actual dimensions
    Person->>Agent: Open a retained agent terminal
    Agent->>Sessions: Select the captured harness session
    Sessions->>Sessions: Check current workspace, authorization and session identity
    opt Current session
        Sessions->>Controller: Select the existing terminal
    end
    Sessions-->>Agent: Selection confirmed or refused
    opt Selection confirmed
        Agent->>UI: Show the selected terminal
    end
    alt Stop from the Workbench
        Person->>Agent: Stop the listed agent session
        Agent->>Sessions: Stop with the captured session
        Sessions->>Controller: Stop the exact agent without changing terminal selection
    else Stop from the Terminal panel
        Person->>UI: Stop selected terminal
        UI->>Controller: Stop selected terminal
    end
    Controller->>Native: Stop exact current session
    Native->>Native: Recheck process start times and OS-session membership
    Native->>Shell: Terminate owned jobs and reap shell
    loop During owned process cleanup
        Shell-->>Native: Shutdown output from the PTY
        Native->>Native: Append bytes to the bounded transcript
    end
    Native->>Native: Drain available final bytes before publishing the end cursor
    Native-->>Controller: Stopped with final cursor or visible cleanup failure
    Controller-->>UI: Actual final state
    Controller-->>Sessions: Publish the returned session state and retained output
    Sessions-->>Agent: Show stopped session or cleanup failure
    opt Stop refused and session still running
        UI->>Controller: Submit new input or geometry
        Controller->>Controller: Wait for the corresponding retired operation to settle
        Controller->>Native: Send only the new input or latest new geometry
    end
    opt Close retained session from Workbench
        Person->>Agent: Close the stopped session
        Agent->>Sessions: Close with captured session
        Sessions->>Controller: Close the exact retained session
        Controller->>Native: Release the provider session
        Native-->>Controller: Close accepted or refused
        Sessions-->>Agent: Remove the entry only after close succeeds
    end
```
