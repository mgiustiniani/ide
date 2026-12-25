# Java Document Diagnostics

Supplemental runtime view for the [Java language service](../runtime-reference.md).

```mermaid
sequenceDiagram
    actor Developer
    participant Editor as Desktop editor and Problems
    participant Java as Java language controller
    participant Native as Native JDT LS service
    participant JDT as Eclipse JDT LS

    Developer->>Editor: Open a Java file
    Editor->>Java: Current editor buffer is ready
    Java->>Native: Synchronize the current document version
    Native->>JDT: textDocument/didOpen
    Java->>Native: Request validation for that open version
    alt Compiler support refused
        Native-->>Java: Report the refusal through the language adapter
        Java-->>Editor: Show the reason diagnostics are unavailable
    else Validation admitted
        Native->>JDT: java/validateDocument
        Java-->>Editor: Show checking and keep any results already reported
        alt Current report arrives
            JDT-->>Native: textDocument/publishDiagnostics
            Native-->>Java: Deliver the current report through the language adapter
            Java-->>Editor: Show the report
        else No report after the first wait
            opt The same buffer, open document, version and session are current
                Java->>Native: Request one further validation
                Native->>JDT: java/validateDocument for that version
                alt Current report arrives
                    JDT-->>Native: textDocument/publishDiagnostics
                    Native-->>Java: Deliver the report through the language adapter
                    Java-->>Editor: Show the report
                else The second wait expires
                    Java-->>Editor: Mark the available results as incomplete
                end
            end
        end
    end
```
