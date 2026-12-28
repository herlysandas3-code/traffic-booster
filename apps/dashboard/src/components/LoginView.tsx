"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import BrandMark from "@/components/BrandMark";
import { api, ApiError } from "@/lib/api";
import type { User } from "@/lib/types";

const GROWTH_STEPS = [
  {
    number: "01",
    title: "Research",
    text: "Find topics with real demand in your target countries."
  },
  {
    number: "02",
    title: "Create",
    text: "Build original, sourced articles that answer a clear need."
  },
  {
    number: "03",
    title: "Distribute",
    text: "Publish and share through approved channels only."
  },
  {
    number: "04",
    title: "Learn",
    text: "Measure genuine visitors and improve the next cycle."
  }
];

export default function LoginView() {
  const router = useRouter();
  const [checkingSession, setCheckingSession] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;

    api<{ user: User }>("/api/auth/me")
      .then(() => {
        if (active) {
          router.replace("/dashboard/");
        }
      })
      .catch(() => {
        if (active) {
          setCheckingSession(false);
        }
      });

    return () => {
      active = false;
    };
  }, [router]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    setError("");
    setSubmitting(true);

    try {
      await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password })
      });
      router.replace("/dashboard/");
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Could not sign in. Please try again."
      );
      setSubmitting(false);
    }
  }

  if (checkingSession) {
    return (
      <div className="splash-screen">
        <BrandMark size={46} />
        <p>Checking your session...</p>
      </div>
    );
  }

  return (
    <main className="login-page">
      <section className="login-story" aria-label="How Traffic Booster works">
        <div className="story-orbit story-orbit-one" aria-hidden="true" />
        <div className="story-orbit story-orbit-two" aria-hidden="true" />

        <div className="story-top">
          <div className="brand-lockup brand-lockup-light">
            <BrandMark />
            <div>
              <strong>Traffic Booster</strong>
              <span>Organic growth engine</span>
            </div>
          </div>
          <span className="phase-pill phase-pill-dark">Phase 1 &middot; Foundation</span>
        </div>

        <div className="story-copy">
          <p className="eyebrow">Built for genuine visitors</p>
          <h1>
            Organic growth,
            <br />
            <em>running while you sleep.</em>
          </h1>
          <p className="story-lead">
            One control room for research, content, publishing and revenue
            learning. Start with a safe foundation, then let the engine do the
            daily work.
          </p>
        </div>

        <ol className="growth-steps">
          {GROWTH_STEPS.map((step) => (
            <li key={step.number}>
              <span className="step-number">{step.number}</span>
              <div>
                <strong>{step.title}</strong>
                <p>{step.text}</p>
              </div>
            </li>
          ))}
        </ol>

        <p className="story-foot">
          No fake visits. No bought clicks. No artificial ad impressions.
        </p>
      </section>

      <section className="login-panel">
        <div className="login-card">
          <div className="login-card-head">
            <span className="status-chip status-chip-lock">
              <span className="lock-dot" aria-hidden="true" />
              Publishing locked in Phase 1
            </span>
            <h2>Welcome back</h2>
            <p>Sign in to manage your growth engine.</p>
          </div>

          <form className="form-stack" onSubmit={handleSubmit}>
            <label className="field">
              <span>Email address</span>
              <input
                type="email"
                name="email"
                autoComplete="username"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                disabled={submitting}
              />
            </label>

            <label className="field">
              <span>Password</span>
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                disabled={submitting}
              />
            </label>

            {error ? (
              <div className="alert alert-error" role="alert">
                {error}
              </div>
            ) : null}

            <button className="button button-primary button-wide" type="submit" disabled={submitting}>
              {submitting ? "Signing in..." : "Sign in to dashboard"}
              {!submitting ? <span aria-hidden="true">&rarr;</span> : null}
            </button>
          </form>

          <div className="login-note">
            <strong>First time here?</strong>
            <p>
              Create the admin account on your server with{" "}
              <code>npm run admin:create</code>. Setup steps are in{" "}
              <code>docs/INSTALLATION.md</code>.
            </p>
          </div>
        </div>

        <p className="login-copyright">
          Traffic Booster &middot; Organic acquisition only &middot; US &middot; UK &middot; CA &middot; AU
        </p>
      </section>
    </main>
  );
}
