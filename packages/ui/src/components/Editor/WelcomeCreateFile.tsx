import { useId, useState, type FormEvent } from "react";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";

const MAX_FILE_NAME_LENGTH = 255;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

function validateFileName(value: string): string | null {
  if (value.length === 0) return "Enter a file name.";
  if (value.length > MAX_FILE_NAME_LENGTH)
    return `File name must be ${MAX_FILE_NAME_LENGTH} characters or fewer.`;
  if (value === "." || value === "..") return "File name cannot be “.” or “..”.";
  if (value.includes("/") || value.includes("\\")) return "Enter a file name without folders.";
  if (CONTROL_CHARACTER_PATTERN.test(value))
    return "File name contains an unsupported control character.";
  return null;
}

interface WelcomeCreateFileProps {
  create: (name: string) => void | Promise<void>;
  targetLabel?: string;
}

export function WelcomeCreateFile({ create, targetLabel }: WelcomeCreateFileProps): JSX.Element {
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const targetId = `${inputId}-target`;
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const description = [error ? errorId : null, targetLabel ? targetId : null].filter(Boolean).join(" ");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isCreating) return;
    const name = fileName.trim();
    const validationError = validateFileName(name);
    setError(validationError);
    if (validationError) return;
    setIsCreating(true);
    try {
      await create(name);
    } catch (reason) {
      setError(reason instanceof Error && reason.message.trim()
        ? reason.message
        : "The file could not be created.");
    } finally {
      setIsCreating(false);
    }
  }

  return (
    <form className="welcome-create-form" onSubmit={(event) => void submit(event)} noValidate>
      <label htmlFor={inputId}>Create a new file</label>
      <div className="welcome-create-row">
        <Input
          id={inputId}
          type="text"
          value={fileName}
          maxLength={MAX_FILE_NAME_LENGTH + 1}
          onChange={(event) => {
            setFileName(event.currentTarget.value);
            setError(null);
          }}
          hasError={Boolean(error)}
          aria-invalid={Boolean(error)}
          aria-describedby={description || undefined}
          placeholder="File name"
          autoComplete="off"
          disabled={isCreating}
        />
        <Button type="submit" variant="secondary" isLoading={isCreating}>Create File</Button>
      </div>
      {targetLabel && <p id={targetId}>Location: {targetLabel}</p>}
      {error && <p id={errorId} role="alert">{error}</p>}
    </form>
  );
}
