import { useLayoutEffect, useRef, useState } from "react";
import type { ChangeEventHandler, FormEvent, MouseEventHandler } from "react";

import desktopArt from "../assets/platform/dizzyland-armoury-desktop.webp";
import mobileArt from "../assets/platform/dizzyland-armoury-mobile.webp";
import { AuthApiError, register } from "./authApi";
import type { Credentials } from "./authApi";
import "./armoury.scss";

type Field = "username" | "password" | "confirmation";
type FieldErrors = Partial<Record<Field, string>>;
type Mode = "login" | "register";

interface AuthPageProps {
  readonly mode: Mode;
  readonly alternateHref: string;
  readonly signInPrompt?: string;
  readonly createdUsername?: string;
  readonly locked: boolean;
  readonly onNavigate: MouseEventHandler<HTMLAnchorElement>;
  readonly signIn: (credentials: Credentials, signal: AbortSignal) => Promise<void>;
  readonly onSignedIn: () => void;
  readonly onRegistered: (username: string) => void;
}

const fieldOrder = ["username", "password", "confirmation"] as const;
const fieldLabels = { username: "Username", password: "Password", confirmation: "Confirm password" };
const usernameUnavailable = "Username unavailable. Choose another.";
const minPasswordLength = 10;
const maxPasswordLength = 128;
const passwordLetter = /\p{L}/u;
const passwordDigit = /\p{Nd}/u;

function passwordRequirements(password: string) {
  return [
    { label: `At least ${minPasswordLength} characters`, met: Array.from(password).length >= minPasswordLength },
    { label: "Contains a letter", met: passwordLetter.test(password) },
    { label: "Contains a number", met: passwordDigit.test(password) },
  ];
}

function FieldInput({ name, autocomplete, error, hint, requirements, pending, initial, onBlur, onChange }: {
  readonly name: Field;
  readonly autocomplete: string;
  readonly error?: string;
  readonly hint?: string;
  readonly requirements?: ReturnType<typeof passwordRequirements>;
  readonly pending: boolean;
  readonly initial?: string;
  readonly onBlur: () => void;
  readonly onChange: ChangeEventHandler<HTMLInputElement>;
}) {
  const [visible, setVisible] = useState(false);
  const password = name !== "username";
  const label = fieldLabels[name];
  const id = `auth-${name}`;
  const description = [error ? `${id}-error` : hint ? `${id}-hint` : "", requirements ? `${id}-requirements` : ""]
    .filter(Boolean).join(" ");
  return (
    <div className="auth-field">
      <label htmlFor={id}>{label}</label>
      <div className={password ? "auth-field__password" : "auth-field__input"}>
        <input id={id} name={name} type={password && !visible ? "password" : "text"}
          autoComplete={autocomplete} autoCapitalize="none" spellCheck={false} required readOnly={pending}
          defaultValue={initial} onBlur={onBlur} onChange={onChange}
          aria-invalid={error ? true : undefined}
          aria-describedby={description || undefined} />
        {password && (
          <button type="button" className="auth-field__visibility"
            aria-label={`${visible ? "Hide" : "Show"} ${label.toLowerCase()}`} aria-controls={id}
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true });
              setVisible((previous) => !previous);
            }}>{visible ? "Hide" : "Show"}</button>
        )}
      </div>
      {hint && !error && <p className="auth-field__hint" id={`${id}-hint`}>{hint}</p>}
      {error && <p className="auth-field__error" id={`${id}-error`}>{error}</p>}
      {requirements && (
        <ul className="auth-field__requirements" id={`${id}-requirements`} role="list" aria-live="polite" aria-atomic="true">
          {requirements.map(({ label, met }) => (
            <li key={label} className={met ? "auth-field__requirement--met" : undefined}>
              <span aria-hidden="true">{met ? "✓" : "○"}</span>
              {label}<span className="visually-hidden">{met ? " (met)" : " (not met)"}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function valuesFrom(form: HTMLFormElement) {
  const data = new FormData(form);
  return {
    username: String(data.get("username") ?? "").trim(),
    password: String(data.get("password") ?? ""),
    confirmation: String(data.get("confirmation") ?? ""),
  };
}

function validate(values: ReturnType<typeof valuesFrom>, creating: boolean): FieldErrors {
  const errors: FieldErrors = {};
  if (!/^[a-zA-Z0-9_]{3,24}$/.test(values.username)) {
    errors.username = "Use 3–24 letters (A–Z), digits or underscores.";
  }
  const length = Array.from(values.password).length;
  if (length < minPasswordLength || length > maxPasswordLength || /[\uD800-\uDFFF]/u.test(values.password)) {
    errors.password = `Use ${minPasswordLength}–${maxPasswordLength} characters.`;
  } else if (creating && (!passwordLetter.test(values.password) || !passwordDigit.test(values.password))) {
    errors.password = "Include at least one letter and one decimal digit.";
  }
  if (creating && values.password !== values.confirmation) {
    errors.confirmation = "Passwords do not match. Try again.";
  }
  return errors;
}

function formError(error: unknown, creating: boolean): string {
  if (error instanceof AuthApiError) {
    if (error.status === 401 && !creating) {
      return "Username or password is incorrect. Check both and try again.";
    }
    if (error.status === 429) {
      const seconds = error.retryAfter;
      return seconds === undefined ? "Too many attempts. Try again later."
        : seconds === 0 ? "Too many attempts. Try again now."
        : `Too many attempts. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
    }
    if (error.status === 400) {
      return "Check the username and password requirements and try again.";
    }
  }
  return creating ? "Couldn’t create the account. Check your connection and try again."
    : "Couldn’t sign in. Check your connection and try again.";
}

export function AuthPage({
  mode, alternateHref, signInPrompt = "Sign in to play the dungeon.", createdUsername, locked,
  onNavigate, signIn, onSignedIn, onRegistered,
}: AuthPageProps) {
  const creating = mode === "register";
  const heading = creating ? "Create account" : "Sign in";
  const pendingText = creating ? "Creating account…" : "Signing in…";
  const formRef = useRef<HTMLFormElement>(null);
  const request = useRef<AbortController | null>(null);
  const focusField = useRef<Field | null>(null);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [announcement, setAnnouncement] = useState("");
  const [serverError, setServerError] = useState("");
  const [requirements, setRequirements] = useState(() => passwordRequirements(""));

  useLayoutEffect(() => {
    if (focusField.current) {
      const field = formRef.current?.elements.namedItem(focusField.current);
      focusField.current = null;
      if (field instanceof HTMLInputElement) {
        field.focus();
      }
    }
  }, [errors]);

  useLayoutEffect(() => () => request.current?.abort(), []);

  function checkField(field: Field, announce: boolean): void {
    if (request.current || !formRef.current) {
      return;
    }
    const error = field === "username" && announce && errors.username === usernameUnavailable
      ? usernameUnavailable : validate(valuesFrom(formRef.current), creating)[field];
    setErrors((previous) => ({ ...previous, [field]: error }));
    setAnnouncement(announce && error ? `${fieldLabels[field]}. ${error}` : "");
  }

  function editField(field: Field): void {
    if (serverError) {
      setServerError("");
    }
    if (field === "password" && errors.confirmation && formRef.current) {
      const next = validate(valuesFrom(formRef.current), creating);
      setErrors((previous) => ({ ...previous, confirmation: next.confirmation }));
    }
    if (errors[field]) {
      checkField(field, false);
    } else {
      setAnnouncement("");
    }
  }

  function showFieldErrors(next: FieldErrors): boolean {
    const first = fieldOrder.find((field) => next[field]);
    if (!first) {
      return false;
    }
    focusField.current = first;
    const alreadyFocused = document.activeElement?.id === `auth-${first}`;
    setAnnouncement(alreadyFocused ? `${fieldLabels[first]}. ${next[first]}` : "");
    setErrors(next);
    return true;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || locked) {
      return;
    }
    setServerError("");
    setAnnouncement("");
    const form = event.currentTarget;
    const values = valuesFrom(form);
    if (showFieldErrors(validate(values, creating))) {
      return;
    }
    setErrors({});
    const credentials = { username: values.username.toLowerCase(), password: values.password };
    const submission = new AbortController();
    request.current = submission;
    setPending(true);
    try {
      if (creating) {
        await register(credentials, submission.signal);
      } else {
        await signIn(credentials, submission.signal);
      }
      if (!submission.signal.aborted) {
        form.reset();
        if (creating) {
          onRegistered(credentials.username);
        } else {
          onSignedIn();
        }
      }
    } catch (error) {
      if (!submission.signal.aborted) {
        if (creating && error instanceof AuthApiError && error.status === 409) {
          showFieldErrors({ username: usernameUnavailable });
        } else {
          setServerError(formError(error, creating));
        }
      }
    } finally {
      if (request.current === submission) {
        request.current = null;
        if (!submission.signal.aborted) {
          setPending(false);
        }
      }
    }
  }

  return (
    <main id="main-content" tabIndex={-1} className={`armoury armoury--${mode}`}>
      <picture className="armoury__art">
        <source media="(width < 600px)" srcSet={mobileArt} width={854} height={941} />
        <img src={desktopArt} width={1672} height={941} alt="" fetchPriority="high" />
      </picture>

      <section className="armoury__panel" aria-labelledby="auth-heading">
        <div className="armoury__ornament" aria-hidden="true">
          <span /><span /><span /><span />
        </div>
        <h1 id="auth-heading" tabIndex={-1}>{heading}</h1>
        {!creating && <p className="armoury__intro">{signInPrompt}</p>}
        {createdUsername && (
          <p className="auth-status__created"><strong>Account created.</strong> Sign in with your new username and password.</p>
        )}
        <p className="visually-hidden" role="status">{pending ? pendingText : ""}</p>

        <form ref={formRef} className="auth-form" onSubmit={(event) => void submit(event)} noValidate>
          <div className={serverError ? "auth-form__error" : "visually-hidden"} role="alert">
            {serverError || announcement}
          </div>
          <FieldInput name="username" autocomplete="username" error={errors.username} initial={createdUsername}
            hint={creating ? "3–24 letters (A–Z), digits or underscores." : undefined} pending={pending}
            onBlur={() => checkField("username", true)} onChange={() => editField("username")} />
          <FieldInput name="password" autocomplete={creating ? "new-password" : "current-password"} error={errors.password}
            hint={creating ? `Up to ${maxPasswordLength} characters. Spaces and special characters are allowed.` : undefined}
            requirements={creating ? requirements : undefined} pending={pending}
            onBlur={() => checkField("password", true)} onChange={(event) => {
              if (creating) {
                setRequirements(passwordRequirements(event.currentTarget.value));
              }
              editField("password");
            }} />
          {creating && (
            <FieldInput name="confirmation" autocomplete="new-password" error={errors.confirmation} pending={pending}
              onBlur={() => checkField("confirmation", true)} onChange={() => editField("confirmation")} />
          )}
          <button type="submit" className="auth-action" aria-disabled={pending || locked}>
            {pending ? pendingText : heading}
          </button>
        </form>

        <p className="armoury__switch">
          {creating ? "Already registered?" : "New to DizzyLand?"}{" "}
          <a href={alternateHref} onClick={onNavigate}>{creating ? "Sign in" : "Create account"}</a>
        </p>
      </section>
    </main>
  );
}
