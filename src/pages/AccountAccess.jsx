import { useState } from "react";
import { LoaderCircle } from "lucide-react";
import { api } from "../services/api.js";
import "./AccountAccess.css";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const validate = {
  name: (value) => value.trim().length >= 2 ? "" : "Name must be at least 2 characters.",
  email: (value) => emailPattern.test(value.trim()) ? "" : "Enter a valid email address.",
  loginPassword: (value) => value.length >= 1 ? "" : "Enter your password.",
  password: (value) => {
    if (value.length < 8) return "Password must be at least 8 characters.";
    if (!/(?=.*[A-Za-z])(?=.*\d)/.test(value)) return "Include at least one letter and one number.";
    return "";
  },
  resetCode: (value) => value.trim().length >= 4 ? "" : "Enter the reset code.",
};

export default function AccountAccess({ onLogin, onRegister, notify, dark, onThemeToggle, connectionError = "", initialMode = "login" }) {
  const [mode, setMode] = useState(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [devResetHint, setDevResetHint] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const changeMode = (nextMode) => {
    setMode(nextMode);
    setErrors({});
    setSubmitError("");
    setStatusMessage("");
    if (nextMode !== "reset") setDevResetHint("");
  };

  const touchField = (field, value) => {
    const validatorKey = field === "password" && mode === "login" ? "loginPassword" : field;
    setErrors((current) => ({ ...current, [field]: validate[validatorKey](value) }));
  };

  const submit = async (event) => {
    event.preventDefault();
    const nextErrors = { email: validate.email(email) };
    if (mode === "register") {
      nextErrors.name = validate.name(name);
      nextErrors.password = validate.password(password);
    } else if (mode === "login") {
      nextErrors.password = validate.loginPassword(password);
    } else if (mode === "reset") {
      nextErrors.resetCode = validate.resetCode(resetCode);
      nextErrors.password = validate.password(password);
    }
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) return;

    setSubmitError("");
    setStatusMessage("");
    setBusy(true);
    try {
      if (mode === "register") {
        await onRegister({ name: name.trim(), email: email.trim().toLowerCase(), password });
        notify(`Account created. Welcome, ${name.trim()}!`);
      } else if (mode === "login") {
        await onLogin({ email: email.trim().toLowerCase(), password });
        notify("Signed in successfully.");
      } else if (mode === "forgot") {
        const res = await api("/auth/forgot-password", {
          method: "POST",
          body: { email: email.trim().toLowerCase() },
        });
        setStatusMessage(res.message || "Reset code generated.");
        if (res.devResetCode) {
          setDevResetHint(`Local dev reset code: ${res.devResetCode} (valid for ${res.expiresInMinutes || 15} mins)`);
          setResetCode(res.devResetCode);
        }
        setPassword("");
        setMode("reset");
      } else if (mode === "reset") {
        await api("/auth/reset-password", {
          method: "POST",
          body: { email: email.trim().toLowerCase(), token: resetCode.trim(), newPassword: password },
        });
        setResetCode("");
        setPassword("");
        setDevResetHint("");
        setMode("login");
        setStatusMessage("Password reset successfully. Sign in with your new password.");
        notify("Password reset successfully.");
      }
    } catch (error) {
      setSubmitError(error.message || "We couldn't complete that request. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const nameError = errors.name;
  const emailError = errors.email;
  const passwordError = errors.password;
  const resetCodeError = errors.resetCode;
  const strength = password.length === 0 ? null
    : password.length < 8 ? "Weak"
      : password.length >= 12 && /[A-Z]/.test(password) && /\d/.test(password) && /[^A-Za-z0-9]/.test(password) ? "Strong" : "Fair";

  const heading = mode === "login"
    ? "Sign in"
    : mode === "register"
      ? "Create an account"
      : mode === "forgot"
        ? "Reset password"
        : "Set a new password";

  const intro = mode === "login"
    ? "Access your career plans and applications."
    : mode === "register"
      ? "Set up an account to save your progress."
      : mode === "forgot"
        ? "Enter your account email to request a password reset code."
        : "Enter the reset code and choose a new password.";

  return (
    <main className="account-page">
      <section className="account-brand-panel">
        <a className="account-brand" href="/">CareerPath</a>
        <div className="account-pitch">
          <h1>Career planning, in one place.</h1>
          <p>Explore career options, keep track of applications and plan the skills you want to build.</p>
        </div>
        <p className="account-brand-footer">CareerPath · Career guidance and job search</p>
      </section>
      <section className="account-form-side">
        <div className="account-form-card">
          <div className="account-mobile-brand">CareerPath</div>
          <h2>{heading}</h2>
          <p className="account-form-intro">{intro}</p>
          {(mode === "login" || mode === "register") ? (
            <div className="account-mode-tabs" role="tablist" aria-label="Choose an account action">
              <button type="button" role="tab" aria-selected={mode === "login"} className={mode === "login" ? "active" : ""} onClick={() => changeMode("login")}>Sign in</button>
              <button type="button" role="tab" aria-selected={mode === "register"} className={mode === "register" ? "active" : ""} onClick={() => changeMode("register")}>Create account</button>
            </div>
          ) : (
            <div className="account-mode-tabs">
              <button type="button" className="active" onClick={() => changeMode("login")}>← Back to sign in</button>
            </div>
          )}
          <form className="account-form" onSubmit={submit} noValidate>
            {mode === "register" && <label className="account-field">
              <span>Your name</span>
              <span className={`account-input-wrap ${nameError ? "has-error" : ""}`}><input id="account-name" autoComplete="name" value={name} onChange={(event) => { setName(event.target.value); setSubmitError(""); }} onBlur={() => touchField("name", name)} placeholder="e.g. Alex Morgan" required aria-invalid={Boolean(nameError)} aria-describedby={nameError ? "name-error" : undefined} /></span>
              {nameError && <small className="field-error" id="name-error" aria-live="polite">{nameError}</small>}
            </label>}
            <label className="account-field">
              <span>Email address</span>
              <span className={`account-input-wrap ${emailError ? "has-error" : ""}`}><input id="account-email" type="email" autoComplete="email" value={email} onChange={(event) => { setEmail(event.target.value); setSubmitError(""); }} onBlur={() => touchField("email", email)} placeholder="you@example.com" required aria-invalid={Boolean(emailError)} aria-describedby={emailError ? "email-error" : undefined} /></span>
              {emailError && <small className="field-error" id="email-error" aria-live="polite">{emailError}</small>}
            </label>
            {mode === "reset" && <label className="account-field">
              <span>Reset code</span>
              <span className={`account-input-wrap ${resetCodeError ? "has-error" : ""}`}><input id="account-reset-code" value={resetCode} onChange={(event) => { setResetCode(event.target.value); setSubmitError(""); }} onBlur={() => touchField("resetCode", resetCode)} placeholder="Enter 8-character code" required aria-invalid={Boolean(resetCodeError)} /></span>
              {resetCodeError && <small className="field-error" aria-live="polite">{resetCodeError}</small>}
            </label>}
            {mode !== "forgot" && <label className="account-field">
              <span className="account-label-row">
                <span>{mode === "reset" ? "New password" : "Password"}</span>
                {mode === "login" && <button type="button" className="forgot-password-link" onClick={() => changeMode("forgot")}>Forgot password?</button>}
              </span>
              <span className={`account-input-wrap ${passwordError ? "has-error" : ""}`}><input id="account-password" type={showPassword ? "text" : "password"} autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(event) => { setPassword(event.target.value); setSubmitError(""); }} onBlur={() => touchField("password", password)} placeholder={mode === "login" ? "Enter your password" : "8+ chars with letters & numbers"} required minLength="8" aria-invalid={Boolean(passwordError)} aria-describedby={[passwordError && "password-error", strength && "password-strength"].filter(Boolean).join(" ") || undefined} /><button type="button" className="password-visibility" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword}>{showPassword ? "Hide" : "Show"}</button></span>
              {passwordError && <small className="field-error" id="password-error" aria-live="polite">{passwordError}</small>}
              {(mode === "register" || mode === "reset") && strength && <span className={`password-strength strength-${strength.toLowerCase()}`} id="password-strength"><span className="strength-meter"><i /><i /><i /></span><span>Password strength: <b>{strength}</b></span></span>}
            </label>}
            <div className="auth-live-message" aria-live="polite" aria-atomic="true">
              {statusMessage && <p className="account-success-message" role="status">{statusMessage}</p>}
              {devResetHint && <p className="account-success-message" role="status">{devResetHint}</p>}
              {submitError && <p className="account-error" role="alert">{submitError}</p>}
              {connectionError && <p className="account-error" role="alert">{connectionError}</p>}
            </div>
            <button className="button button-primary account-submit" type="submit" disabled={busy}>
              {busy
                ? <><LoaderCircle className="spin" size={16} /> Please wait…</>
                : mode === "login"
                  ? "Sign in"
                  : mode === "register"
                    ? "Create account"
                    : mode === "forgot"
                      ? "Send reset code"
                      : "Update password"}
            </button>
          </form>
        </div>
        <div className="account-form-footer"><button type="button" className="auth-theme-toggle" onClick={onThemeToggle}>{dark ? "Use light appearance" : "Use dark appearance"}</button><p>CareerPath · Career guidance and job search</p></div>
      </section>
    </main>
  );
}
